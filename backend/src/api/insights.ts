import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  airDays,
  dailySymptomSummaries,
  symptomLogs,
  users,
} from "../db/schema.js";
import { getCurrentConfig } from "../services/runtime-config.js";
import { localDate } from "../services/airDays.js";
import type { AirDay, AirEventKind } from "../utils/airDays.js";
import type { AqiCause } from "../utils/aqiSource.js";
import {
  analyzeAirSymptoms,
  type SymptomDay,
} from "../utils/airSymptomAnalysis.js";

/**
 * One row per date from both symptom sources: the worst severity wins, and the
 * day is a crash day if any source says so. Stormglass's own logs have no crash
 * flag, so they only add severity.
 */
export function mergeSymptomDays(
  summaries: { date: string; worstSeverity: number | null; crash: boolean }[],
  logs: { date: string; severity: number }[],
): SymptomDay[] {
  const byDate = new Map<string, SymptomDay>();
  const get = (date: string) => {
    let day = byDate.get(date);
    if (!day) {
      day = { date, worstSeverity: null, crash: false };
      byDate.set(date, day);
    }
    return day;
  };
  for (const s of summaries) {
    const day = get(s.date);
    if (s.worstSeverity !== null) {
      day.worstSeverity = Math.max(day.worstSeverity ?? 0, s.worstSeverity);
    }
    day.crash = day.crash || s.crash;
  }
  for (const l of logs) {
    const day = get(l.date);
    day.worstSeverity = Math.max(day.worstSeverity ?? 0, l.severity);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function insightsRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/insights/air-symptoms — how often bad days and crash days follow each
  // kind of air event, against other logged days. Needs the API token: it reads
  // symptom data.
  app.get("/api/insights/air-symptoms", async (request, reply) => {
    const config = getCurrentConfig();
    if (!config) {
      return reply.status(503).send({ error: "Server not initialized" });
    }

    const [user] = await db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, config.userId))
      .limit(1);
    const timeZone = user?.timezone ?? "UTC";

    const [airRows, summaryRows, logRows] = await Promise.all([
      db
        .select()
        .from(airDays)
        .where(
          and(
            eq(airDays.userId, config.userId),
            eq(airDays.location, `${config.latitude},${config.longitude}`),
          ),
        )
        .orderBy(airDays.date),
      db
        .select({
          date: dailySymptomSummaries.date,
          worstSeverity: dailySymptomSummaries.worstSeverity,
          crash: dailySymptomSummaries.crash,
        })
        .from(dailySymptomSummaries)
        .where(eq(dailySymptomSummaries.userId, config.userId)),
      db
        .select({
          timestamp: symptomLogs.timestamp,
          severity: symptomLogs.severity,
        })
        .from(symptomLogs)
        .where(eq(symptomLogs.userId, config.userId)),
    ]);

    const air: AirDay[] = airRows.map((r) => ({
      date: r.date,
      peakAqi: parseFloat(r.peakAqi),
      peakMainPollutant: r.peakMainPollutant,
      peakCause: r.peakCause as AqiCause | null,
      hoursModeratePlus: r.hoursModeratePlus,
      kindHours: r.kindHours as Record<AirEventKind, number>,
    }));
    const symptomDays = mergeSymptomDays(
      summaryRows,
      logRows.map((l) => ({
        date: localDate(l.timestamp, timeZone),
        severity: l.severity,
      })),
    );

    const result = analyzeAirSymptoms(air, symptomDays);
    if (!result) {
      return reply
        .status(404)
        .send({ error: "No daily air records yet for this location" });
    }
    return result;
  });
}
