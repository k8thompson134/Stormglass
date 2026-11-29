import { eq, and, gte, desc, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { dailySymptomSummaries, symptomLogs } from "../db/schema.js";
import { getCurrentConfig } from "../services/runtime-config.js";
import { assembleCurrentSnapshot } from "../services/snapshot.js";

interface CreateSymptomBody {
  severity: number;
  tags: string[];
  notes?: string;
  // Set when logging an earlier day; omitted means "now".
  timestamp?: string;
}

interface DailySummariesBody {
  source: string;
  days: { date: string; worstSeverity: number | null; crash: boolean }[];
}

const MAX_BACKDATE_DAYS = 365;
// Within this window a log counts as "now" and gets the current conditions.
const CURRENT_SNAPSHOT_WINDOW_MS = 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_RE = /^[a-z0-9_-]{1,32}$/;

interface ListSymptomsQuery {
  days?: string;
}

export async function symptomRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/symptoms — log a symptom with environmental snapshot
  app.post<{ Body: CreateSymptomBody }>(
    "/api/symptoms",
    async (request, reply) => {
      const config = getCurrentConfig();
      if (!config) {
        return reply.status(503).send({ error: "Server not initialized" });
      }

      const { severity, tags, notes } = request.body;

      const now = Date.now();
      const timestamp =
        request.body.timestamp === undefined
          ? new Date(now)
          : new Date(request.body.timestamp);
      if (
        Number.isNaN(timestamp.getTime()) ||
        timestamp.getTime() > now + 5 * 60 * 1000 ||
        timestamp.getTime() < now - MAX_BACKDATE_DAYS * 24 * 60 * 60 * 1000
      ) {
        return reply.status(400).send({
          error: `timestamp must be a valid time within the last ${MAX_BACKDATE_DAYS} days`,
        });
      }

      if (
        typeof severity !== "number" ||
        severity < 1 ||
        severity > 10 ||
        !Number.isInteger(severity)
      ) {
        return reply
          .status(400)
          .send({ error: "severity must be an integer from 1 to 10" });
      }

      if (!Array.isArray(tags)) {
        return reply.status(400).send({ error: "tags must be an array" });
      }

      // A backdated log would otherwise get today's conditions; analysis matches
      // it to that day's air record by date instead.
      const isCurrent = now - timestamp.getTime() <= CURRENT_SNAPSHOT_WINDOW_MS;
      const snapshot = isCurrent
        ? await assembleCurrentSnapshot(config.userId)
        : null;

      const [entry] = await db
        .insert(symptomLogs)
        .values({
          userId: config.userId,
          timestamp,
          severity,
          tags,
          notes: notes || null,
          environmentalSnapshot: snapshot,
        })
        .returning();

      return reply.status(201).send(entry);
    },
  );

  // POST /api/symptoms/daily-summaries — per-day summaries from another tracker
  // (Lair). Upserts by (source, date), so re-sending a range is safe.
  app.post<{ Body: DailySummariesBody }>(
    "/api/symptoms/daily-summaries",
    async (request, reply) => {
      const config = getCurrentConfig();
      if (!config) {
        return reply.status(503).send({ error: "Server not initialized" });
      }

      const { source, days } = request.body ?? {};
      if (typeof source !== "string" || !SOURCE_RE.test(source)) {
        return reply.status(400).send({ error: "source must be a short slug" });
      }
      if (!Array.isArray(days) || days.length === 0 || days.length > 1000) {
        return reply
          .status(400)
          .send({ error: "days must be an array of 1 to 1000 entries" });
      }
      for (const d of days) {
        const severityOk =
          d.worstSeverity === null ||
          (Number.isInteger(d.worstSeverity) &&
            d.worstSeverity >= 1 &&
            d.worstSeverity <= 10);
        if (
          typeof d.date !== "string" ||
          !DATE_RE.test(d.date) ||
          !severityOk ||
          typeof d.crash !== "boolean"
        ) {
          return reply.status(400).send({
            error:
              "each day needs date (YYYY-MM-DD), worstSeverity (1-10 or null) and crash (boolean)",
          });
        }
      }

      await db
        .insert(dailySymptomSummaries)
        .values(
          days.map((d) => ({
            userId: config.userId,
            source,
            date: d.date,
            worstSeverity: d.worstSeverity,
            crash: d.crash,
          })),
        )
        .onConflictDoUpdate({
          target: [
            dailySymptomSummaries.userId,
            dailySymptomSummaries.source,
            dailySymptomSummaries.date,
          ],
          set: {
            worstSeverity: sql`excluded.worst_severity`,
            crash: sql`excluded.crash`,
            updatedAt: sql`now()`,
          },
        });

      return { upserted: days.length };
    },
  );

  // GET /api/symptoms?days=30 — list symptom logs with snapshots
  app.get<{ Querystring: ListSymptomsQuery }>(
    "/api/symptoms",
    async (request) => {
      const config = getCurrentConfig();
      if (!config) return { logs: [] };

      const days = Math.min(
        Math.max(parseInt(request.query.days || "30", 10), 1),
        365,
      );
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const logs = await db
        .select()
        .from(symptomLogs)
        .where(
          and(
            eq(symptomLogs.userId, config.userId),
            gte(symptomLogs.timestamp, since),
          ),
        )
        .orderBy(desc(symptomLogs.timestamp))
        .limit(500);

      return { logs };
    },
  );

  // DELETE /api/symptoms/:id — delete a symptom log
  app.delete<{ Params: { id: string } }>(
    "/api/symptoms/:id",
    async (request, reply) => {
      const config = getCurrentConfig();
      if (!config) {
        return reply.status(503).send({ error: "Server not initialized" });
      }

      const { id } = request.params;

      const deleted = await db
        .delete(symptomLogs)
        .where(
          and(eq(symptomLogs.id, id), eq(symptomLogs.userId, config.userId)),
        )
        .returning({ id: symptomLogs.id });

      if (deleted.length === 0) {
        return reply.status(404).send({ error: "Symptom log not found" });
      }

      return reply.status(204).send();
    },
  );
}
