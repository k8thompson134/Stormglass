import { describe, it, expect } from "vitest";
import { buildAirDays, type AirDay, type HourlyAirArrays } from "./airDays.js";
import { analyzeAirSymptoms, type SymptomDay } from "./airSymptomAnalysis.js";

function hourly(
  hours: {
    time: string;
    aqi: number;
    main: "pm25" | "ozone";
    pm25?: number;
    pm10?: number;
    no2?: number;
    dust?: number;
  }[],
): HourlyAirArrays {
  const sub = (h: (typeof hours)[number], key: "pm25" | "ozone") =>
    h.main === key ? h.aqi : 5;
  return {
    time: hours.map((h) => h.time),
    us_aqi: hours.map((h) => h.aqi),
    us_aqi_pm2_5: hours.map((h) => sub(h, "pm25")),
    us_aqi_pm10: hours.map(() => 5),
    us_aqi_ozone: hours.map((h) => sub(h, "ozone")),
    us_aqi_nitrogen_dioxide: hours.map(() => 5),
    us_aqi_sulphur_dioxide: hours.map(() => 1),
    us_aqi_carbon_monoxide: hours.map(() => 1),
    pm2_5: hours.map((h) => h.pm25 ?? 10),
    pm10: hours.map((h) => h.pm10 ?? 12),
    nitrogen_dioxide: hours.map((h) => h.no2 ?? 20),
    sulphur_dioxide: hours.map(() => 1),
    dust: hours.map((h) => h.dust ?? 0),
  };
}

describe("buildAirDays", () => {
  it("buckets by the local date in the time string, including 23:00", () => {
    const days = buildAirDays(
      hourly([
        { time: "2026-07-01T23:00", aqi: 120, main: "ozone" },
        { time: "2026-07-02T00:00", aqi: 30, main: "ozone" },
      ]),
    );
    expect(days.map((d) => [d.date, d.peakAqi])).toEqual([
      ["2026-07-01", 120],
      ["2026-07-02", 30],
    ]);
  });

  it("counts moderate-plus hours per cause", () => {
    const smoke = { pm25: 60, pm10: 70, no2: 5 };
    const days = buildAirDays(
      hourly([
        { time: "2026-07-01T10:00", aqi: 150, main: "pm25", ...smoke },
        { time: "2026-07-01T11:00", aqi: 155, main: "pm25", ...smoke },
        { time: "2026-07-01T15:00", aqi: 90, main: "ozone" },
        { time: "2026-07-01T16:00", aqi: 60, main: "pm25", no2: 40 },
        { time: "2026-07-01T20:00", aqi: 40, main: "ozone" },
      ]),
    );
    expect(days[0].hoursModeratePlus).toBe(4);
    expect(days[0].kindHours).toMatchObject({
      wildfire_smoke: 2,
      smog: 1,
      particles_unattributed: 1,
    });
    expect(days[0].peakCause).toBe("wildfire_smoke");
  });
});

function airDay(date: string, overrides: Partial<AirDay> = {}): AirDay {
  return {
    date,
    peakAqi: 40,
    peakMainPollutant: "ozone",
    peakCause: null,
    hoursModeratePlus: 0,
    kindHours: {
      wildfire_smoke: 0,
      dust: 0,
      smog: 0,
      traffic_industry: 0,
      particles_unattributed: 0,
    },
    ...overrides,
  };
}

const dateAt = (i: number) =>
  new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10);

describe("analyzeAirSymptoms", () => {
  // 120 days; smog on irregular days (evenly spaced days would line up again
  // under shifts of the spacing); a crash always the next day.
  const smogDays = new Set([3, 11, 14, 27, 35, 48, 52, 66, 79, 83, 97, 108]);
  const air = Array.from({ length: 120 }, (_, i) =>
    airDay(
      dateAt(i),
      smogDays.has(i)
        ? {
            peakAqi: 110,
            kindHours: { ...airDay("x").kindHours, smog: 6 },
          }
        : {},
    ),
  );
  const symptoms: SymptomDay[] = Array.from({ length: 120 }, (_, i) => ({
    date: dateAt(i),
    worstSeverity: smogDays.has(i - 1) ? 9 : 4,
    crash: smogDays.has(i - 1),
  }));

  const result = analyzeAirSymptoms(air, symptoms)!;
  const row = (event: string, lag: number, outcome: string) =>
    result.rows.find(
      (r) => r.event === event && r.lag === lag && r.outcome === outcome,
    )!;

  it("finds a next-day pattern and the shift test calls it unlikely by chance", () => {
    const r = row("smog", 1, "crash_day");
    expect(r.afterEvent).toEqual({ hits: 12, days: 12 });
    expect(r.otherwise.hits).toBe(0);
    expect(r.shiftP).not.toBeNull();
    expect(r.shiftP!).toBeLessThan(0.05);
  });

  it("does not find it on the same day", () => {
    const r = row("smog", 0, "crash_day");
    expect(r.afterEvent.hits).toBe(0);
    expect(r.shiftP!).toBeGreaterThan(0.5);
  });

  it("marks events with too few days as not enough data", () => {
    const r = row("wildfire_smoke", 1, "crash_day");
    expect(r.eventDays).toBe(0);
    expect(r.enoughData).toBe(false);
    expect(r.shiftP).toBeNull();
  });

  it("uses the 75th-percentile severity as the bad-day cutoff and reports the real share", () => {
    expect(result.badDayCutoff).toBe(4);
    // Ties at the cutoff: every logged day clears it, not 25%.
    expect(result.badDayShare).toBe(1);
  });

  it("leaves unlogged days out instead of counting them as fine", () => {
    const sparse = analyzeAirSymptoms(
      air,
      symptoms.filter((_, i) => i % 2 === 0),
    )!;
    const r = sparse.rows.find(
      (x) =>
        x.event === "aqi_75_plus" && x.lag === 0 && x.outcome === "crash_day",
    )!;
    expect(r.afterEvent.days + r.otherwise.days).toBe(60);
  });
});
