import {
  classifyAqiCategory,
  CATEGORY_ORDER,
  type AqiCategory,
} from "./aqiWindows.js";
import type { AqiCause } from "./aqiSource.js";

export interface AqiBurdenPoint {
  timestamp: Date;
  usAqi: number;
  // undefined/null when the row predates stored pollutant data.
  source?: { cause: AqiCause | null } | null;
}

const AQI_CAUSES: AqiCause[] = [
  "wildfire_smoke",
  "dust",
  "smog",
  "traffic_industry",
];

export interface DailyMax {
  date: string; // YYYY-MM-DD, in the caller's timeZone
  maxAqi: number;
}

export interface AqiBurdenSummary {
  totalDaysTracked: number;
  daysAtOrAboveThreshold: number;
  byCategory: Record<AqiCategory, number>;
  // Each day counts toward the cause at its peak hour. Only days whose peak row has
  // source data count, so the UI can say "of N days" instead of implying zero.
  daysWithSource: number;
  byCause: Record<AqiCause, number>;
  dailyMax: DailyMax[];
}

// en-CA formats as YYYY-MM-DD, conveniently matching the ISO date shape we want
// without hand-rolling zero-padding. Falls back to UTC on an invalid/unrecognized
// IANA zone name rather than throwing -- a malformed users.timezone value shouldn't
// break the whole summary.
function localDateKey(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Groups readings by calendar day in `timeZone` (the user's saved timezone; defaults
 * to UTC if not provided/invalid) and counts how many days had a peak AQI at or above
 * `threshold` -- "how much of this stretch has actually been bad, cumulatively"
 * rather than requiring you to remember day to day. Also breaks the same days down
 * by EPA category (`byCategory`), since a single above/below-threshold count can't
 * distinguish a season of borderline Moderate days from one with real Hazardous
 * spikes -- both would count identically against a single numeric threshold.
 */
export function summarizeAqiBurden(
  rows: AqiBurdenPoint[],
  threshold: number,
  timeZone: string = "UTC",
): AqiBurdenSummary {
  const peakByDay = new Map<string, AqiBurdenPoint>();
  for (const row of rows) {
    const day = localDateKey(row.timestamp, timeZone);
    const peak = peakByDay.get(day);
    if (!peak || row.usAqi > peak.usAqi) peakByDay.set(day, row);
  }

  const dailyMax = [...peakByDay.entries()]
    .map(([date, peak]) => ({ date, maxAqi: Math.round(peak.usAqi) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const byCause = Object.fromEntries(AQI_CAUSES.map((c) => [c, 0])) as Record<
    AqiCause,
    number
  >;
  let daysWithSource = 0;
  for (const peak of peakByDay.values()) {
    if (!peak.source) continue;
    daysWithSource++;
    if (peak.source.cause) byCause[peak.source.cause]++;
  }

  const byCategory = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, 0]),
  ) as Record<AqiCategory, number>;
  for (const d of dailyMax) byCategory[classifyAqiCategory(d.maxAqi)]++;

  return {
    totalDaysTracked: dailyMax.length,
    daysAtOrAboveThreshold: dailyMax.filter((d) => d.maxAqi >= threshold)
      .length,
    byCategory,
    daysWithSource,
    byCause,
    dailyMax,
  };
}
