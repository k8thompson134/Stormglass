import { AIR_EVENT_KINDS, type AirDay, type AirEventKind } from "./airDays.js";

/**
 * One logged day. Days with no log are left out entirely: people log unevenly
 * (often backfilling their worst days), so a missing day means "unknown", not
 * "fine".
 */
export interface SymptomDay {
  date: string; // YYYY-MM-DD
  worstSeverity: number | null; // 1-10; null when nothing that day had a severity
  crash: boolean;
}

export type AirEventFilter = AirEventKind | "aqi_75_plus";
export type SymptomOutcome = "bad_day" | "crash_day";

export interface AirSymptomRow {
  event: AirEventFilter;
  lag: number; // outcome day = event day + lag
  outcome: SymptomOutcome;
  eventDays: number; // calendar days with this event
  afterEvent: { hits: number; days: number }; // logged outcome days `lag` after an event
  otherwise: { hits: number; days: number }; // logged outcome days not `lag` after one
  shiftP: number | null; // share of shifted timelines with a gap this big or bigger
  enoughData: boolean;
}

export interface AirSymptomResult {
  from: string;
  to: string;
  loggedDays: number;
  badDayCutoff: number | null; // worst severity at or above this is a "bad day"
  badDayShare: number | null; // real share of logged days that clear the cutoff
  rows: AirSymptomRow[];
}

// Fixed before looking at anyone's results.
export const EVENT_MIN_HOURS = 3;
export const AQI_75_PLUS = 75; // same cutoff as Lair's "poorer air" trigger
export const LAGS = [0, 1, 2];
export const MIN_EVENT_OUTCOME_DAYS = 5;
// Shifts shorter than this would overlap the lag window and partly re-test the
// real alignment.
export const MIN_SHIFT_DAYS = 7;

function isEvent(day: AirDay, event: AirEventFilter): boolean {
  return event === "aqi_75_plus"
    ? day.peakAqi >= AQI_75_PLUS
    : day.kindHours[event] >= EVENT_MIN_HOURS;
}

/** 75th percentile of logged worst severities (nearest-rank). */
function badDayCutoff(days: SymptomDay[]): number | null {
  const sev = days
    .map((d) => d.worstSeverity)
    .filter((s): s is number => s !== null)
    .sort((a, b) => a - b);
  if (sev.length === 0) return null;
  return sev[Math.ceil(0.75 * sev.length) - 1];
}

/**
 * For each air event, lag and outcome: how often the outcome follows an event
 * day, against other logged days. The shift test slides the air timeline against
 * the fixed symptom timeline; it keeps both series' own clustering (multi-day
 * crashes, smoke weeks) intact, which a simple shuffle would not.
 */
export function analyzeAirSymptoms(
  airDays: AirDay[],
  symptomDays: SymptomDay[],
): AirSymptomResult | null {
  if (airDays.length === 0) return null;
  const calendar = airDays.map((d) => d.date);
  const indexOf = new Map(calendar.map((d, i) => [d, i]));
  const n = calendar.length;

  const cutoff = badDayCutoff(symptomDays);
  const logged = symptomDays.filter((d) => indexOf.has(d.date));
  const outcomeValue = (
    day: SymptomDay,
    outcome: SymptomOutcome,
  ): boolean | null => {
    if (outcome === "crash_day") return day.crash;
    if (day.worstSeverity === null || cutoff === null) return null;
    return day.worstSeverity >= cutoff;
  };

  const rows: AirSymptomRow[] = [];
  const events: AirEventFilter[] = [...AIR_EVENT_KINDS, "aqi_75_plus"];
  for (const event of events) {
    const flags = airDays.map((d) => isEvent(d, event));
    const eventDays = flags.filter(Boolean).length;

    for (const outcome of ["bad_day", "crash_day"] as SymptomOutcome[]) {
      const points = logged
        .map((d) => ({
          idx: indexOf.get(d.date)!,
          value: outcomeValue(d, outcome),
        }))
        .filter((p): p is { idx: number; value: boolean } => p.value !== null);

      for (const lag of LAGS) {
        // shift = 0 is the real alignment.
        const gapAt = (shift: number) => {
          const after = { hits: 0, days: 0 };
          const other = { hits: 0, days: 0 };
          for (const p of points) {
            const src = p.idx - lag;
            if (src < 0) continue; // no air data for the day before the range
            const bucket = flags[(src - shift + n) % n] ? after : other;
            bucket.days++;
            if (p.value) bucket.hits++;
          }
          return { after, other };
        };

        const real = gapAt(0);
        const rate = (b: { hits: number; days: number }) =>
          b.days ? b.hits / b.days : 0;
        const realGap = rate(real.after) - rate(real.other);
        const enoughData = real.after.days >= MIN_EVENT_OUTCOME_DAYS;

        let shiftP: number | null = null;
        if (enoughData && n > 2 * MIN_SHIFT_DAYS) {
          let asBig = 0;
          let total = 0;
          for (let s = MIN_SHIFT_DAYS; s <= n - MIN_SHIFT_DAYS; s++) {
            const g = gapAt(s);
            if (rate(g.after) - rate(g.other) >= realGap) asBig++;
            total++;
          }
          shiftP = (asBig + 1) / (total + 1);
        }

        rows.push({
          event,
          lag,
          outcome,
          eventDays,
          afterEvent: real.after,
          otherwise: real.other,
          shiftP,
          enoughData,
        });
      }
    }
  }

  const withSeverity = logged.filter((d) => d.worstSeverity !== null);
  return {
    from: calendar[0],
    to: calendar[n - 1],
    loggedDays: logged.length,
    badDayCutoff: cutoff,
    badDayShare:
      cutoff === null || withSeverity.length === 0
        ? null
        : withSeverity.filter((d) => d.worstSeverity! >= cutoff).length /
          withSeverity.length,
    rows,
  };
}
