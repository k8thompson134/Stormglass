import type { AqiCause, CurrentWeather, Pollutant } from "../services/api";
import {
  AQI_CATEGORY_THEME,
  classifyAqiCategory,
  effectiveAqi as computeEffectiveAqi,
} from "../utils/aqiCategory";

const POLLUTANT_ORDER: { key: Pollutant; label: string; name: string }[] = [
  { key: "pm25", label: "PM2.5", name: "Fine particles" },
  { key: "pm10", label: "PM10", name: "Coarse particles" },
  { key: "ozone", label: "Ozone", name: "Ozone" },
  { key: "no2", label: "NO₂", name: "Nitrogen dioxide" },
  { key: "so2", label: "SO₂", name: "Sulfur dioxide" },
  { key: "co", label: "CO", name: "Carbon monoxide" },
];

const CAUSE_ACTION: Record<AqiCause, string> = {
  wildfire_smoke:
    "Smoke particles reach deep into the lungs. Keep windows closed, run a HEPA filter if you have one, and wear a well-fitting N95 outdoors.",
  dust: "Keep windows closed while it's dusty. An N95 or well-fitting mask filters dust well if you need to go out.",
  smog: "Ozone builds through the afternoon and eases after sunset. Plan time outside for the morning if you can.",
  traffic_industry:
    "Pollution is highest near busy roads and industrial areas. Avoid them for walks or outdoor exertion today.",
};

function CauseIcon({ cause }: { cause: AqiCause | null }) {
  const common = {
    width: 22,
    height: 22,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (cause) {
    case "wildfire_smoke":
      return (
        <svg {...common}>
          <path d="M12 21c-3.5 0-6-2.4-6-5.6 0-3.4 3-5.4 3.6-8.9 2.7 1.6 3.4 4 3.1 6 1-.6 1.8-1.8 2-3.2 1.7 1.6 3.3 3.7 3.3 6.1 0 3.2-2.5 5.6-6 5.6z" />
        </svg>
      );
    case "dust":
      return (
        <svg {...common}>
          <path d="M3 8h10M3 12h14M3 16h8" />
          <circle cx="17" cy="8" r="0.6" fill="currentColor" />
          <circle cx="20" cy="12" r="0.6" fill="currentColor" />
          <circle cx="14" cy="16" r="0.6" fill="currentColor" />
          <circle cx="18" cy="17" r="0.6" fill="currentColor" />
        </svg>
      );
    case "smog":
      return (
        <svg {...common}>
          <circle cx="12" cy="9" r="3.5" />
          <path d="M12 2.5v1.5M5.5 9H4M20 9h-1.5M7.4 4.4l1 1M16.6 4.4l-1 1" />
          <path d="M4 15.5h16M6 19h12" />
        </svg>
      );
    case "traffic_industry":
      return (
        <svg {...common}>
          <path d="M3 20V11l5 3v-3l5 3V6h4v14z" />
          <path d="M3 20h18" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h7" />
        </svg>
      );
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const isToday = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric" });
  return isToday
    ? time
    : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

export default function AirSourceCard({
  aqi,
}: {
  aqi: CurrentWeather["aqi"] | undefined;
}) {
  // Rows saved before pollutant data was stored have no source -- render nothing
  // rather than an empty card.
  if (!aqi?.source) return null;

  const { source, subIndices, hyperlocal, smokeTrend } = aqi;
  const currentAqi = computeEffectiveAqi(aqi.usAqi, hyperlocal?.usAqi);
  const theme = AQI_CATEGORY_THEME[classifyAqiCategory(currentAqi)];
  // PurpleAir only measures particles, so when it reads higher than the model it
  // is the PM2.5 number that sets the AQI.
  const sensorsWin = hyperlocal != null && hyperlocal.usAqi > aqi.usAqi;

  const readings = subIndices
    ? POLLUTANT_ORDER.flatMap(({ key, label, name }) => {
        const model = subIndices[key];
        if (model === null) return [];
        const value =
          key === "pm25" && sensorsWin
            ? Math.max(model, hyperlocal.usAqi)
            : model;
        return [{ key, label, name, value: Math.round(value) }];
      })
    : [];

  // smokeTrend only tracks PM2.5, so it can only explain particle-driven air.
  const particleDriven =
    source.mainPollutant === "pm25" || source.mainPollutant === "pm10";
  let trendLine: string | null = null;
  if (particleDriven && smokeTrend?.direction === "worsening") {
    trendLine = smokeTrend.next24hPeakAt
      ? `Particle levels have been climbing for the last 6 hours and should peak near AQI ${smokeTrend.next24hPeakUsAqi} around ${formatTime(smokeTrend.next24hPeakAt)}.`
      : "Particle levels have been climbing for the last 6 hours.";
  } else if (particleDriven && smokeTrend?.direction === "improving") {
    trendLine = "Particle levels have been easing for the last 6 hours.";
  }

  const headline = source.causeLabel ?? `Mostly ${source.pollutantLabel}`;
  // With a cause, the headline names it and this line names the pollutant; without
  // one the headline already names the pollutant, so this line says why no cause.
  const label = source.pollutantLabel;
  const verb = label.includes("particles") ? "are" : "is";
  const basis = sensorsWin ? ", based on nearby sensors" : "";
  const pollutantSentence = source.cause
    ? `${label.charAt(0).toUpperCase()}${label.slice(1)} ${verb} driving the AQI right now${basis}.`
    : currentAqi <= 50
      ? `Air quality is good right now${basis}.`
      : `No clear smoke, dust or smog pattern right now${basis}.`;

  return (
    <div className="bg-[#131d2e] rounded-2xl p-4 sm:p-5 border border-[#1e2d45] shadow-xl">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-gray-300 text-xs font-bold uppercase tracking-wider">
          What's in the Air
        </h2>
        <span
          className={`font-bold uppercase px-2 py-0.5 rounded-lg text-[10px] border ${theme.bg} ${theme.text} ${theme.border}`}
        >
          AQI {Math.round(currentAqi)} · {theme.shortLabel}
        </span>
      </div>

      {/* One column on phones; on wide screens the readings move to a right column
          beside the summary instead of stretching across the full width. */}
      <div className="grid lg:grid-cols-2 lg:gap-x-8">
        <div>
          <div className="flex items-start gap-3">
            <div
              className={`shrink-0 rounded-lg border p-1.5 ${theme.bg} ${theme.border} ${theme.text}`}
            >
              <CauseIcon cause={source.cause} />
            </div>
            <div className="min-w-0">
              <p className={`text-[15px] font-semibold ${theme.text}`}>
                {headline}
              </p>
              <p className="text-[12px] text-gray-400 mt-0.5">
                {pollutantSentence}
              </p>
            </div>
          </div>

          {trendLine && (
            <p className="text-[12px] text-gray-300 mt-3">{trendLine}</p>
          )}
        </div>

        {readings.length > 0 && (
          <div className="mt-4 lg:mt-0 lg:col-start-2 lg:row-start-1 lg:row-span-2">
            <div className="grid grid-cols-3 gap-2">
              {readings.map((r) => {
                const isMain = r.key === source.mainPollutant;
                const readingTheme =
                  AQI_CATEGORY_THEME[classifyAqiCategory(r.value)];
                return (
                  <div
                    key={r.key}
                    title={`${r.name}: AQI ${r.value}`}
                    aria-label={`${r.name}: AQI ${r.value}${isMain ? ", driving the overall AQI" : ""}`}
                    className={`rounded-lg p-2.5 border ${isMain ? `${readingTheme.bg} ${readingTheme.border}` : "bg-gray-900/40 border-gray-700/30"}`}
                  >
                    <p className="text-[10px] text-gray-400 font-mono uppercase tracking-widest">
                      {r.label}
                    </p>
                    <p
                      className={`text-base font-bold mt-0.5 ${readingTheme.text}`}
                    >
                      {r.value}
                    </p>
                    {r.key === "pm25" && sensorsWin && (
                      <p className="text-[10px] text-sky-300/80 font-mono uppercase tracking-widest">
                        Live sensor
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-gray-500 mt-2">
              Each pollutant's own AQI. The highest one sets the overall number.
            </p>
          </div>
        )}

        {source.cause && (
          <p className="text-[12px] text-gray-300 mt-3 border-t border-gray-700/30 pt-3 lg:col-start-1 lg:row-start-2 lg:self-start">
            {CAUSE_ACTION[source.cause]}
          </p>
        )}
      </div>
    </div>
  );
}
