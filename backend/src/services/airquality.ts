import { eq, and, gt } from "drizzle-orm";
import { db } from "../db/index.js";
import { airQualityData } from "../db/schema.js";
import { logger } from "../logger.js";
import { parseOpenMeteoUtc } from "../utils/conversions.js";
import { pickMainPollutant } from "../utils/aqiSource.js";

const BASE_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const FETCH_TIMEOUT_MS = 15_000;

const HOURLY_VARS = [
  "us_aqi",
  "european_aqi",
  "pm2_5",
  "pm10",
  "carbon_monoxide",
  "nitrogen_dioxide",
  "sulphur_dioxide",
  "ozone",
  "dust",
  "us_aqi_pm2_5",
  "us_aqi_pm10",
  "us_aqi_ozone",
  "us_aqi_nitrogen_dioxide",
  "us_aqi_sulphur_dioxide",
  "us_aqi_carbon_monoxide",
].join(",");

interface AQHourly {
  time: string[];
  us_aqi: (number | null)[];
  european_aqi: (number | null)[];
  pm2_5: (number | null)[];
  pm10: (number | null)[];
  carbon_monoxide: (number | null)[];
  nitrogen_dioxide: (number | null)[];
  sulphur_dioxide: (number | null)[];
  ozone: (number | null)[];
  dust: (number | null)[];
  us_aqi_pm2_5: (number | null)[];
  us_aqi_pm10: (number | null)[];
  us_aqi_ozone: (number | null)[];
  us_aqi_nitrogen_dioxide: (number | null)[];
  us_aqi_sulphur_dioxide: (number | null)[];
  us_aqi_carbon_monoxide: (number | null)[];
}

interface AQResponse {
  latitude: number;
  longitude: number;
  timezone: string;
  hourly: AQHourly;
}

// Unlike the concentrations above (?? 0), a missing sub-index stays null so the UI
// hides its bar instead of drawing a zero.
function nullableString(value: number | null): string | null {
  return value === null ? null : String(value);
}

export async function fetchAirQualityData(
  userId: string,
  latitude: string,
  longitude: string,
): Promise<number> {
  const url = new URL(BASE_URL);
  url.searchParams.set("latitude", latitude);
  url.searchParams.set("longitude", longitude);
  url.searchParams.set("hourly", HOURLY_VARS);
  // UTC hour strings, parsed as UTC below. With "auto" they were local times that
  // the server read as its own (UTC) time, storing every reading hours early.
  url.searchParams.set("timezone", "GMT");
  url.searchParams.set("past_days", "2");
  // 3-day lookahead gives smoke-trend analysis a 72h forecast window
  url.searchParams.set("forecast_days", "3");

  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    logger.error(
      { service: "airquality", status: response.status },
      "Open-Meteo AQ API error",
    );
    throw new Error(
      `Open-Meteo AQ API error: ${response.status} ${response.statusText}`,
    );
  }

  const data: AQResponse = await response.json();
  const location = `${latitude},${longitude}`;
  const hourly = data.hourly;

  // Build rows, skipping any with null AQI
  const rows = [];
  for (let i = 0; i < hourly.time.length; i++) {
    const usAqi = hourly.us_aqi[i];
    if (usAqi === null) continue;

    rows.push({
      userId,
      location,
      timestamp: parseOpenMeteoUtc(hourly.time[i]),
      pm25: String(hourly.pm2_5[i] ?? 0),
      pm10: String(hourly.pm10[i] ?? 0),
      ozone: String(hourly.ozone[i] ?? 0),
      no2: String(hourly.nitrogen_dioxide[i] ?? 0),
      so2: String(hourly.sulphur_dioxide[i] ?? 0),
      co: String(hourly.carbon_monoxide[i] ?? 0),
      usAqi: String(usAqi),
      europeanAqi: String(hourly.european_aqi[i] ?? 0),
      mainPollutant: pickMainPollutant({
        pm25: hourly.us_aqi_pm2_5[i],
        pm10: hourly.us_aqi_pm10[i],
        ozone: hourly.us_aqi_ozone[i],
        no2: hourly.us_aqi_nitrogen_dioxide[i],
        so2: hourly.us_aqi_sulphur_dioxide[i],
        co: hourly.us_aqi_carbon_monoxide[i],
      }),
      dust: nullableString(hourly.dust[i]),
      aqiPm25: nullableString(hourly.us_aqi_pm2_5[i]),
      aqiPm10: nullableString(hourly.us_aqi_pm10[i]),
      aqiOzone: nullableString(hourly.us_aqi_ozone[i]),
      aqiNo2: nullableString(hourly.us_aqi_nitrogen_dioxide[i]),
      aqiSo2: nullableString(hourly.us_aqi_sulphur_dioxide[i]),
      aqiCo: nullableString(hourly.us_aqi_carbon_monoxide[i]),
    });
  }

  if (rows.length === 0) return 0;

  const now = new Date();
  // Forecast rows (timestamp in the future) are model predictions that Open-Meteo
  // revises on every run. Refetching them as "already exists, skip" would leave
  // smoke-trend analysis reading a stale forecast from up to 72h ago, so we
  // replace them wholesale each poll instead of dedup-by-timestamp.
  const pastRows = rows.filter((r) => r.timestamp <= now);
  const futureRows = rows.filter((r) => r.timestamp > now);

  let inserted = 0;

  if (pastRows.length > 0) {
    // Relies on the (user_id, location, timestamp) unique constraint rather than
    // a read-then-filter dedup query -- the DB rejects (silently, per row) any
    // row already present instead of the app having to check first.
    const newPastRows = await db
      .insert(airQualityData)
      .values(pastRows)
      .onConflictDoNothing()
      .returning({ id: airQualityData.id });
    inserted += newPastRows.length;
  }

  if (futureRows.length > 0) {
    // Wrapped in a transaction so a concurrent read (e.g. a smoke-trend query from
    // /api/weather/current landing mid-poll) can never observe the forecast rows
    // deleted but not yet reinserted -- postgres's default read-committed isolation
    // means other transactions won't see the delete until this one commits.
    await db.transaction(async (tx) => {
      await tx
        .delete(airQualityData)
        .where(
          and(
            eq(airQualityData.userId, userId),
            eq(airQualityData.location, location),
            gt(airQualityData.timestamp, now),
          ),
        );
      await tx.insert(airQualityData).values(futureRows);
    });
    inserted += futureRows.length;
  }

  return inserted;
}
