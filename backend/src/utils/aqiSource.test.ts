import { describe, it, expect } from "vitest";
import {
  describeAqiSource,
  pickMainPollutant,
  type AqiSourceRow,
} from "./aqiSource.js";

function row(overrides: Partial<AqiSourceRow> = {}): AqiSourceRow {
  return {
    usAqi: 120,
    mainPollutant: "pm25",
    pm25: 10,
    pm10: 12,
    no2: 20,
    so2: 8,
    dust: 0,
    ...overrides,
  };
}

describe("pickMainPollutant", () => {
  it("picks the highest sub-index", () => {
    expect(
      pickMainPollutant({
        pm25: 51,
        pm10: 9,
        ozone: 60,
        no2: 12,
        so2: 0,
        co: 2,
      }),
    ).toBe("ozone");
  });

  it("ignores nulls and returns null when all are null", () => {
    expect(
      pickMainPollutant({
        pm25: null,
        pm10: 9,
        ozone: null,
        no2: null,
        so2: null,
        co: null,
      }),
    ).toBe("pm10");
    expect(
      pickMainPollutant({
        pm25: null,
        pm10: null,
        ozone: null,
        no2: null,
        so2: null,
        co: null,
      }),
    ).toBeNull();
  });
});

describe("describeAqiSource", () => {
  it("returns null for rows fetched before main pollutant was stored", () => {
    expect(describeAqiSource(row({ mainPollutant: null }))).toBeNull();
  });

  it("labels a smoke-profile PM2.5 reading as likely wildfire smoke", () => {
    const result = describeAqiSource(
      row({ pm25: 60, pm10: 70, no2: 5, so2: 1 }),
    );
    expect(result?.cause).toBe("wildfire_smoke");
    expect(result?.summary).toBe(
      "Likely wildfire smoke, mostly fine particles (PM2.5)",
    );
  });

  it("gives no cause for PM2.5 with a traffic-like gas mix", () => {
    const result = describeAqiSource(
      row({ pm25: 60, pm10: 70, no2: 40, so2: 1 }),
    );
    expect(result?.cause).toBeNull();
    expect(result?.summary).toBe("Mostly fine particles (PM2.5)");
  });

  it("labels coarse-dominant PM10 as likely dust", () => {
    const result = describeAqiSource(
      row({ mainPollutant: "pm10", pm25: 20, pm10: 120 }),
    );
    expect(result?.cause).toBe("dust");
  });

  it("labels PM10 as dust when the dust model is high", () => {
    const result = describeAqiSource(
      row({ mainPollutant: "pm10", pm25: 50, pm10: 80, dust: 40 }),
    );
    expect(result?.cause).toBe("dust");
  });

  it("labels PM2.5-driven air as dust when the dust model is high", () => {
    // Live Niamey reading: PM2.5 sets the AQI, but the dust model shows 26 µg/m³.
    const result = describeAqiSource(
      row({ usAqi: 92, pm25: 25, pm10: 38.9, no2: 1.9, so2: 0.4, dust: 26 }),
    );
    expect(result?.summary).toBe("Likely dust, mostly fine particles (PM2.5)");
  });

  it("prefers dust over smoke when a smoke-like mix also has high dust", () => {
    const result = describeAqiSource(
      row({ pm25: 60, pm10: 70, no2: 5, so2: 1, dust: 30 }),
    );
    expect(result?.cause).toBe("dust");
  });

  it("labels ozone as likely smog", () => {
    expect(describeAqiSource(row({ mainPollutant: "ozone" }))?.summary).toBe(
      "Likely smog, mostly ozone",
    );
  });

  it("labels gas pollutants as traffic or industrial", () => {
    expect(describeAqiSource(row({ mainPollutant: "no2" }))?.cause).toBe(
      "traffic_industry",
    );
    expect(describeAqiSource(row({ mainPollutant: "so2" }))?.cause).toBe(
      "traffic_industry",
    );
  });

  it("names the pollutant but gives no cause when air is good", () => {
    const result = describeAqiSource(
      row({ usAqi: 40, mainPollutant: "ozone" }),
    );
    expect(result?.cause).toBeNull();
    expect(result?.summary).toBe("Mostly ozone");
  });

  it("switches to PM2.5 when the ground sensors read higher than the model", () => {
    const result = describeAqiSource(row({ mainPollutant: "ozone" }), 150);
    expect(result?.mainPollutant).toBe("pm25");
  });

  it("keeps the model's pollutant when ground sensors read lower", () => {
    const result = describeAqiSource(row({ mainPollutant: "ozone" }), 80);
    expect(result?.mainPollutant).toBe("ozone");
  });
});
