import {
  describeAqiSource,
  pickMainPollutant,
  type AqiCause,
} from "./aqiSource.js";

// A cause, or particle-driven air the rules couldn't attribute (most moderate
// city air: PM2.5 leads but the gas mix rules out smoke).
export type AirEventKind = AqiCause | "particles_unattributed";

export const AIR_EVENT_KINDS: AirEventKind[] = [
  "wildfire_smoke",
  "dust",
  "smog",
  "traffic_industry",
  "particles_unattributed",
];

export interface AirDay {
  date: string; // YYYY-MM-DD, local to the location
  peakAqi: number;
  peakMainPollutant: string | null;
  peakCause: AqiCause | null;
  hoursModeratePlus: number;
  // Hours at AQI 51+ attributed to each kind.
  kindHours: Record<AirEventKind, number>;
}

/** Open-Meteo hourly air-quality arrays, requested with a named timezone. */
export interface HourlyAirArrays {
  time: string[];
  us_aqi: (number | null)[];
  us_aqi_pm2_5: (number | null)[];
  us_aqi_pm10: (number | null)[];
  us_aqi_ozone: (number | null)[];
  us_aqi_nitrogen_dioxide: (number | null)[];
  us_aqi_sulphur_dioxide: (number | null)[];
  us_aqi_carbon_monoxide: (number | null)[];
  pm2_5: (number | null)[];
  pm10: (number | null)[];
  nitrogen_dioxide: (number | null)[];
  sulphur_dioxide: (number | null)[];
  dust: (number | null)[];
}

const MODERATE_MIN_AQI = 51;

/**
 * Buckets hours by the local date in the time string itself ("2026-07-01T23:00"),
 * never through `new Date()`, so day boundaries follow the location's timezone
 * whatever timezone the server runs in.
 */
export function buildAirDays(h: HourlyAirArrays): AirDay[] {
  const days = new Map<string, AirDay>();
  for (let i = 0; i < h.time.length; i++) {
    const usAqi = h.us_aqi[i];
    if (usAqi === null) continue;
    const date = h.time[i].slice(0, 10);
    const main = pickMainPollutant({
      pm25: h.us_aqi_pm2_5[i],
      pm10: h.us_aqi_pm10[i],
      ozone: h.us_aqi_ozone[i],
      no2: h.us_aqi_nitrogen_dioxide[i],
      so2: h.us_aqi_sulphur_dioxide[i],
      co: h.us_aqi_carbon_monoxide[i],
    });
    const source = describeAqiSource({
      usAqi,
      mainPollutant: main,
      pm25: h.pm2_5[i] ?? 0,
      pm10: h.pm10[i] ?? 0,
      no2: h.nitrogen_dioxide[i] ?? 0,
      so2: h.sulphur_dioxide[i] ?? 0,
      dust: h.dust[i],
    });

    let day = days.get(date);
    if (!day) {
      day = {
        date,
        peakAqi: -1,
        peakMainPollutant: null,
        peakCause: null,
        hoursModeratePlus: 0,
        kindHours: Object.fromEntries(
          AIR_EVENT_KINDS.map((k) => [k, 0]),
        ) as Record<AirEventKind, number>,
      };
      days.set(date, day);
    }

    if (usAqi > day.peakAqi) {
      day.peakAqi = usAqi;
      day.peakMainPollutant = main;
      day.peakCause = source?.cause ?? null;
    }
    if (usAqi >= MODERATE_MIN_AQI) {
      day.hoursModeratePlus++;
      const kind: AirEventKind | null =
        source?.cause ??
        (main === "pm25" || main === "pm10" ? "particles_unattributed" : null);
      if (kind) day.kindHours[kind]++;
    }
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
