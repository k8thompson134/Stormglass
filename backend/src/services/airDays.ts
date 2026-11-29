import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { airDays, users } from "../db/schema.js";
import { logger } from "../logger.js";
import { buildAirDays, type HourlyAirArrays } from "../utils/airDays.js";
import type { PollConfig } from "./runtime-config.js";

const BASE_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const FETCH_TIMEOUT_MS = 60_000;

// First sync for a location reaches back this far; later syncs redo the last few
// days, since Open-Meteo revises recent hours.
const INITIAL_BACKFILL_DAYS = 365;
const RESYNC_DAYS = 3;

const HOURLY_VARS = [
  "us_aqi",
  "us_aqi_pm2_5",
  "us_aqi_pm10",
  "us_aqi_ozone",
  "us_aqi_nitrogen_dioxide",
  "us_aqi_sulphur_dioxide",
  "us_aqi_carbon_monoxide",
  "pm2_5",
  "pm10",
  "nitrogen_dioxide",
  "sulphur_dioxide",
  "dust",
].join(",");

export function localDate(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Fetches hourly history for [startDate, endDate] and upserts one row per day. */
export async function upsertAirDays(
  config: PollConfig,
  timeZone: string,
  startDate: string,
  endDate: string,
): Promise<number> {
  const url = new URL(BASE_URL);
  url.searchParams.set("latitude", config.latitude);
  url.searchParams.set("longitude", config.longitude);
  url.searchParams.set("hourly", HOURLY_VARS);
  // A named zone (not "auto") so the hour strings, and so the day buckets, are
  // in the user's local time.
  url.searchParams.set("timezone", timeZone);
  url.searchParams.set("start_date", startDate);
  url.searchParams.set("end_date", endDate);

  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Open-Meteo AQ history error: ${response.status}`);
  }
  const data: { hourly: HourlyAirArrays } = await response.json();
  const days = buildAirDays(data.hourly);
  if (days.length === 0) return 0;

  const location = `${config.latitude},${config.longitude}`;
  await db
    .insert(airDays)
    .values(
      days.map((d) => ({
        userId: config.userId,
        location,
        date: d.date,
        peakAqi: String(d.peakAqi),
        peakMainPollutant: d.peakMainPollutant,
        peakCause: d.peakCause,
        hoursModeratePlus: d.hoursModeratePlus,
        kindHours: d.kindHours,
      })),
    )
    .onConflictDoUpdate({
      target: [airDays.userId, airDays.location, airDays.date],
      set: {
        peakAqi: sql`excluded.peak_aqi`,
        peakMainPollutant: sql`excluded.peak_main_pollutant`,
        peakCause: sql`excluded.peak_cause`,
        hoursModeratePlus: sql`excluded.hours_moderate_plus`,
        kindHours: sql`excluded.kind_hours`,
        updatedAt: sql`now()`,
      },
    });
  return days.length;
}

/**
 * Brings air_days up to today for the current location: a year of history the
 * first time, then the last few days on each later run.
 */
export async function syncAirDays(config: PollConfig): Promise<void> {
  try {
    const [user] = await db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, config.userId))
      .limit(1);
    const timeZone = user?.timezone ?? "UTC";
    const today = localDate(new Date(), timeZone);

    const [latest] = await db
      .select({ date: airDays.date })
      .from(airDays)
      .where(
        and(
          eq(airDays.userId, config.userId),
          eq(airDays.location, `${config.latitude},${config.longitude}`),
        ),
      )
      .orderBy(desc(airDays.date))
      .limit(1);
    const start = latest
      ? shiftDate(latest.date, -RESYNC_DAYS)
      : shiftDate(today, -INITIAL_BACKFILL_DAYS);

    const count = await upsertAirDays(config, timeZone, start, today);
    logger.info(
      { service: "air-days", start, end: today, count },
      "Synced daily air records",
    );
  } catch (err) {
    logger.error({ service: "air-days", err }, "Daily air record sync failed");
  }
}
