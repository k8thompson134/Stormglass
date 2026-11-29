import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";

const USER_ID = "11111111-1111-1111-1111-111111111111";

// Records what each insert received; `.values().onConflictDoUpdate()` and
// `.values().returning()` both resolve to the inserted rows.
const inserted: unknown[][] = [];
function insertChain() {
  const chain: Record<string, unknown> = {
    values: (rows: unknown) => {
      inserted.push(Array.isArray(rows) ? rows : [rows]);
      return chain;
    },
    onConflictDoUpdate: () => chain,
    returning: () => chain,
    then: (resolve: (v: unknown) => void) =>
      Promise.resolve(inserted[inserted.length - 1]).then(resolve),
  };
  return chain;
}

vi.mock("../db/index.js", () => ({
  db: { insert: vi.fn(() => insertChain()) },
}));
vi.mock("../services/runtime-config.js", () => ({
  getCurrentConfig: vi.fn(() => ({
    userId: USER_ID,
    latitude: "40",
    longitude: "-74",
  })),
}));
vi.mock("../services/snapshot.js", () => ({
  assembleCurrentSnapshot: vi.fn(async () => ({ pressure: 1013 })),
}));

import { assembleCurrentSnapshot } from "../services/snapshot.js";
import { symptomRoutes } from "./symptoms.js";
import { mergeSymptomDays } from "./insights.js";

async function buildApp() {
  const app = Fastify();
  await app.register(symptomRoutes);
  return app;
}

beforeEach(() => {
  inserted.length = 0;
  vi.clearAllMocks();
});

describe("POST /api/symptoms backdating", () => {
  it("takes a current snapshot when no timestamp is given", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/symptoms",
      payload: { severity: 5, tags: ["pots"] },
    });
    expect(res.statusCode).toBe(201);
    expect(assembleCurrentSnapshot).toHaveBeenCalled();
    await app.close();
  });

  it("stores an earlier day's timestamp without today's snapshot", async () => {
    const app = await buildApp();
    const earlier = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
    const res = await app.inject({
      method: "POST",
      url: "/api/symptoms",
      payload: { severity: 8, tags: ["pots"], timestamp: earlier },
    });
    expect(res.statusCode).toBe(201);
    expect(assembleCurrentSnapshot).not.toHaveBeenCalled();
    const row = inserted[0][0] as {
      timestamp: Date;
      environmentalSnapshot: unknown;
    };
    expect(row.timestamp.toISOString()).toBe(earlier);
    expect(row.environmentalSnapshot).toBeNull();
    await app.close();
  });

  it("rejects future and too-old timestamps", async () => {
    const app = await buildApp();
    for (const timestamp of [
      new Date(Date.now() + 24 * 3600_000).toISOString(),
      new Date(Date.now() - 400 * 24 * 3600_000).toISOString(),
      "not a date",
    ]) {
      const res = await app.inject({
        method: "POST",
        url: "/api/symptoms",
        payload: { severity: 5, tags: ["pots"], timestamp },
      });
      expect(res.statusCode).toBe(400);
    }
    await app.close();
  });
});

describe("POST /api/symptoms/daily-summaries", () => {
  it("upserts valid days", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/symptoms/daily-summaries",
      payload: {
        source: "lair",
        days: [
          { date: "2026-07-01", worstSeverity: 8, crash: true },
          { date: "2026-07-02", worstSeverity: null, crash: false },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ upserted: 2 });
    expect(inserted[0]).toHaveLength(2);
    await app.close();
  });

  it("rejects malformed days without writing anything", async () => {
    const app = await buildApp();
    for (const days of [
      [{ date: "07/01/2026", worstSeverity: 5, crash: false }],
      [{ date: "2026-07-01", worstSeverity: 11, crash: false }],
      [{ date: "2026-07-01", worstSeverity: 5 }],
      [],
    ]) {
      const res = await app.inject({
        method: "POST",
        url: "/api/symptoms/daily-summaries",
        payload: { source: "lair", days },
      });
      expect(res.statusCode).toBe(400);
    }
    expect(inserted).toHaveLength(0);
    await app.close();
  });
});

describe("mergeSymptomDays", () => {
  it("keeps the worst severity per date and ORs crash across sources", () => {
    expect(
      mergeSymptomDays(
        [
          { date: "2026-07-01", worstSeverity: 6, crash: false },
          { date: "2026-07-02", worstSeverity: null, crash: true },
        ],
        [
          { date: "2026-07-01", severity: 8 },
          { date: "2026-07-03", severity: 3 },
        ],
      ),
    ).toEqual([
      { date: "2026-07-01", worstSeverity: 8, crash: false },
      { date: "2026-07-02", worstSeverity: null, crash: true },
      { date: "2026-07-03", worstSeverity: 3, crash: false },
    ]);
  });
});
