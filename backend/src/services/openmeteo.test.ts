import { describe, it, expect, vi, beforeEach } from "vitest";

const USER_ID = "11111111-1111-1111-1111-111111111111";

function mockFetchOnce(response: { ok: boolean; status?: number; statusText?: string; jsonBody?: unknown }) {
  const { jsonBody, ...rest } = response;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce({
      status: 200,
      statusText: "OK",
      json: async () => jsonBody,
      ...rest,
    } as Response),
  );
}

// db.insert().values().onConflictDoNothing().returning() -- resolves to
// `returning` (simulates the DB silently skipping rows that already exist,
// per the (user_id, location, timestamp) unique constraint). db.transaction()
// just invokes the callback with a stand-in tx whose delete/insert chains
// resolve to undefined -- fetchWeatherData never reads their return values.
function mockDb({ returning = [] as unknown[] } = {}) {
  const tx = {
    delete: () => ({ where: () => Promise.resolve(undefined) }),
    insert: () => ({ values: () => Promise.resolve(undefined) }),
  };
  type Tx = typeof tx;
  return {
    insert: vi.fn(() => ({
      values: () => ({
        onConflictDoNothing: () => ({
          returning: () => Promise.resolve(returning),
        }),
      }),
    })),
    transaction: vi.fn(async (fn: (t: Tx) => Promise<void>) => fn(tx)),
  };
}

vi.mock("../db/index.js", () => ({
  db: { insert: vi.fn(), transaction: vi.fn() },
}));
vi.mock("../logger.js", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { db } from "../db/index.js";
import { fetchWeatherData } from "./openmeteo.js";

function hourlyResponse(overrides: {
  time: string[];
  pressure: (number | null)[];
}) {
  const n = overrides.time.length;
  const fill = (v: number) => Array(n).fill(v);
  return {
    latitude: 40,
    longitude: -74,
    timezone: "auto",
    hourly: {
      time: overrides.time,
      surface_pressure: overrides.pressure,
      temperature_2m: fill(20),
      relative_humidity_2m: fill(50),
      dew_point_2m: fill(10),
      wind_speed_10m: fill(2),
      wind_direction_10m: fill(180),
      uv_index: fill(3),
      cloud_cover: fill(40),
      precipitation: fill(0),
    },
  };
}

describe("fetchWeatherData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("throws and logs when the Open-Meteo API responds with a non-ok status", async () => {
    mockFetchOnce({ ok: false, status: 503, statusText: "Service Unavailable" });
    const mockedDb = mockDb();
    (db.insert as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.insert);
    (db.transaction as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.transaction);

    await expect(fetchWeatherData(USER_ID, "40", "-74")).rejects.toThrow(
      "Open-Meteo API error: 503",
    );
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("skips hours with a null pressure reading entirely", async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 60 * 60 * 1000).toISOString().slice(0, 16);
    mockFetchOnce({
      ok: true,
      jsonBody: hourlyResponse({ time: [past, past], pressure: [1013, null] }),
    });
    const mockedDb = mockDb({ returning: [{ id: "a" }] });
    (db.insert as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.insert);
    (db.transaction as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.transaction);

    const inserted = await fetchWeatherData(USER_ID, "40", "-74");
    // Only the non-null-pressure hour becomes a row, and it inserts as "past".
    expect(inserted).toBe(1);
  });

  it("returns 0 and never touches the DB when every hour has a null pressure reading", async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 60 * 60 * 1000).toISOString().slice(0, 16);
    mockFetchOnce({
      ok: true,
      jsonBody: hourlyResponse({ time: [past], pressure: [null] }),
    });
    const mockedDb = mockDb();
    (db.insert as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.insert);
    (db.transaction as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.transaction);

    const inserted = await fetchWeatherData(USER_ID, "40", "-74");
    expect(inserted).toBe(0);
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("splits rows into past (plain insert) vs future (transactional delete+reinsert), counting both", async () => {
    const now = new Date();
    const pastTime = new Date(now.getTime() - 60 * 60 * 1000).toISOString().slice(0, 16);
    const futureTime = new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 16);
    mockFetchOnce({
      ok: true,
      jsonBody: hourlyResponse({
        time: [pastTime, futureTime],
        pressure: [1013, 1012],
      }),
    });
    // Simulate the past row already existing (onConflictDoNothing skips it --
    // returning() comes back empty even though 1 past row was in the batch).
    const mockedDb = mockDb({ returning: [] });
    (db.insert as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.insert);
    (db.transaction as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.transaction);

    const inserted = await fetchWeatherData(USER_ID, "40", "-74");

    expect(db.insert).toHaveBeenCalledTimes(1); // the past-rows insert
    expect(db.transaction).toHaveBeenCalledTimes(1); // the future-rows delete+reinsert
    // Past contributed 0 (deduped), future contributes its full row count
    // regardless of what actually landed -- this mirrors fetchWeatherData's
    // real counting behavior (the transaction's insert return value is never
    // read), not something this test is asserting should change.
    expect(inserted).toBe(1);
  });

  it("does not call db.insert for past rows when there are none, and does not call db.transaction when there are no future rows", async () => {
    const now = new Date();
    const pastTime = new Date(now.getTime() - 60 * 60 * 1000).toISOString().slice(0, 16);
    mockFetchOnce({
      ok: true,
      jsonBody: hourlyResponse({ time: [pastTime], pressure: [1013] }),
    });
    const mockedDb = mockDb({ returning: [{ id: "a" }] });
    (db.insert as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.insert);
    (db.transaction as ReturnType<typeof vi.fn>).mockImplementation(mockedDb.transaction);

    await fetchWeatherData(USER_ID, "40", "-74");

    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.transaction).not.toHaveBeenCalled();
  });
});
