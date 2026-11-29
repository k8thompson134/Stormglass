import { looksLikeWildfireSmoke } from "./smoke.js";

export type Pollutant = "pm25" | "pm10" | "ozone" | "no2" | "so2" | "co";
export type AqiCause = "wildfire_smoke" | "dust" | "smog" | "traffic_industry";

export interface AqiSource {
  mainPollutant: Pollutant;
  cause: AqiCause | null;
  pollutantLabel: string;
  causeLabel: string | null;
  summary: string;
}

export interface AqiSourceRow {
  usAqi: number;
  mainPollutant: string | null;
  pm25: number;
  pm10: number;
  no2: number;
  so2: number;
  dust: number | null;
}

const POLLUTANT_LABELS: Record<Pollutant, string> = {
  pm25: "fine particles (PM2.5)",
  pm10: "coarse particles (PM10)",
  ozone: "ozone",
  no2: "nitrogen dioxide",
  so2: "sulfur dioxide",
  co: "carbon monoxide",
};

const CAUSE_LABELS: Record<AqiCause, string> = {
  wildfire_smoke: "Likely wildfire smoke",
  dust: "Likely dust",
  smog: "Likely smog",
  traffic_industry: "Likely traffic or industrial pollution",
};

// "Good" air doesn't need an explanation, and at low levels the mix is mostly
// background noise that would produce misleading causes.
const CAUSE_MIN_US_AQI = 51;

// Open-Meteo's dust field is in µg/m³ (CAMS model). Coarse-dominant particulate with
// little fine fraction is the classic dust profile even when the dust model is quiet.
const DUST_MIN_UGM3 = 20;
const DUST_PM_RATIO_MAX = 0.5;

/**
 * US AQI is the max of the per-pollutant sub-indices, so the pollutant with the
 * highest sub-index is the one setting the headline number.
 */
export function pickMainPollutant(
  subIndices: Record<Pollutant, number | null>,
): Pollutant | null {
  let best: Pollutant | null = null;
  let bestValue = -1;
  for (const key of Object.keys(subIndices) as Pollutant[]) {
    const value = subIndices[key];
    if (value !== null && value > bestValue) {
      best = key;
      bestValue = value;
    }
  }
  return best;
}

function isPollutant(value: string | null): value is Pollutant {
  return value !== null && value in POLLUTANT_LABELS;
}

function inferCause(row: AqiSourceRow, main: Pollutant): AqiCause | null {
  if (row.usAqi < CAUSE_MIN_US_AQI) return null;
  switch (main) {
    // Dust is checked before smoke: both are low-gas particulate, but only dust
    // shows up in the dust model. PM2.5's sub-index is far steeper than PM10's, so
    // PM2.5 usually sets the AQI even during dust events.
    case "pm25":
      if ((row.dust ?? 0) >= DUST_MIN_UGM3) return "dust";
      return looksLikeWildfireSmoke(row) ? "wildfire_smoke" : null;
    case "pm10": {
      const ratio = row.pm10 > 0 ? row.pm25 / row.pm10 : 1;
      return (row.dust ?? 0) >= DUST_MIN_UGM3 || ratio < DUST_PM_RATIO_MAX
        ? "dust"
        : null;
    }
    case "ozone":
      return "smog";
    case "no2":
    case "so2":
    case "co":
      return "traffic_industry";
  }
}

/**
 * Main pollutant comes from the stored per-pollutant AQI (same averaging as the
 * headline number); the cause rules run on hourly concentrations. When PurpleAir
 * reads higher than the model it sets the effective AQI, and it only measures
 * particulate, so the main pollutant is PM2.5 by definition.
 */
export function describeAqiSource(
  row: AqiSourceRow,
  hyperlocalUsAqi?: number | null,
): AqiSource | null {
  const hyperlocalWins =
    hyperlocalUsAqi !== null &&
    hyperlocalUsAqi !== undefined &&
    hyperlocalUsAqi > row.usAqi;
  const main: Pollutant | null = hyperlocalWins
    ? "pm25"
    : isPollutant(row.mainPollutant)
      ? row.mainPollutant
      : null;
  if (!main) return null;

  const effectiveRow = hyperlocalWins
    ? { ...row, usAqi: hyperlocalUsAqi }
    : row;
  const cause = inferCause(effectiveRow, main);
  const pollutantLabel = POLLUTANT_LABELS[main];
  const summary = cause
    ? `${CAUSE_LABELS[cause]}, mostly ${pollutantLabel}`
    : `Mostly ${pollutantLabel}`;
  return {
    mainPollutant: main,
    cause,
    pollutantLabel,
    causeLabel: cause ? CAUSE_LABELS[cause] : null,
    summary,
  };
}
