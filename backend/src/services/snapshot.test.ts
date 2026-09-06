import { describe, it, expect, vi, beforeEach } from "vitest";

const USER_ID = "11111111-1111-1111-1111-111111111111";

// Same minimal thenable-chain mock as api/weather.test.ts's makeChain/queueSelects
// (no shared test-utils module in this repo yet, so duplicated per file to match
// the existing convention rather than introducing one unprompted).
function makeChain(result: unknown[]) {
  const chain: Record<string, unknown> = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

// db.select() is called 5 times per assembleCurrentSnapshot call, in a fixed
// order: [0] latest weather row, [1] derivative, [2] aqi, [3] geomagnetic, [4] pollen.
function queueSelects(results: unknown[][]) {
  let i = 0;
  return vi.fn(() => makeChain(results[i++] ?? []));
}

vi.mock("../db/index.js", () => ({
  db: { select: vi.fn() },
}));

import { db } from "../db/index.js";
import { assembleCurrentSnapshot } from "./snapshot.js";

const weatherRow = {
  userId: USER_ID,
  location: "40,-74",
  timestamp: new Date("2026-07-20T12:00:00Z"),
  pressure: "1013.2",
  temperature: "22.0",
  humidity: "55",
  windSpeed: "3.0",
  windDirection: "180",
  uvIndex: "5",
  cloudCover: "20",
  precipitation: "0",
  dewPoint: "12",
};

const derivativeRow = {
  delta1h: "-0.5",
  delta3h: "-1.2",
  delta6h: "-2.1",
  trend: "falling" as const,
};

const aqiRow = {
  usAqi: "42",
  pm25: "12.3",
  pm10: "15.1",
  ozone: "20.4",
  no2: "5.6",
  so2: "1.1",
  co: "0.3",
};

const geoRow = {
  kpIndex: "3.7",
  solarWindSpeed: "410.2",
  solarWindDensity: "6.1",
};

const pollenRow = {
  treeIndex: 2,
  grassIndex: 1,
  weedIndex: 0,
  moldIndex: 3,
};

describe("assembleCurrentSnapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when there is no weather data yet", async () => {
    (db.select as ReturnType<typeof vi.fn>).mockImplementation(
      queueSelects([[]]),
    );
    const result = await assembleCurrentSnapshot(USER_ID);
    expect(result).toBeNull();
  });

  it("returns a full snapshot with all sub-readings populated and coerced to numbers", async () => {
    (db.select as ReturnType<typeof vi.fn>).mockImplementation(
      queueSelects([[weatherRow], [derivativeRow], [aqiRow], [geoRow], [pollenRow]]),
    );
    const result = await assembleCurrentSnapshot(USER_ID);

    expect(result).not.toBeNull();
    expect(result!.pressure).toBe(1013.2);
    expect(result!.temperature).toBe(22.0);
    expect(result!.derivative).toEqual({
      delta1h: -0.5,
      delta3h: -1.2,
      delta6h: -2.1,
      trend: "falling",
    });
    expect(result!.aqi).toEqual({
      usAqi: 42,
      pm25: 12.3,
      pm10: 15.1,
      ozone: 20.4,
      no2: 5.6,
      so2: 1.1,
      co: 0.3,
    });
    expect(result!.geomagnetic).toEqual({
      kpIndex: 3.7,
      solarWindSpeed: 410.2,
      solarWindDensity: 6.1,
    });
    // pollen indices are stored as plain integers already, not numeric strings --
    // no parseFloat coercion in the source, so passed through as-is.
    expect(result!.pollen).toEqual(pollenRow);
  });

  it("returns null sub-readings (not an error) when derivative/aqi/geomagnetic/pollen have no matching row yet", async () => {
    (db.select as ReturnType<typeof vi.fn>).mockImplementation(
      queueSelects([[weatherRow], [], [], [], []]),
    );
    const result = await assembleCurrentSnapshot(USER_ID);

    expect(result).not.toBeNull();
    expect(result!.pressure).toBe(1013.2);
    expect(result!.derivative).toBeNull();
    expect(result!.aqi).toBeNull();
    expect(result!.geomagnetic).toBeNull();
    expect(result!.pollen).toBeNull();
  });
});
