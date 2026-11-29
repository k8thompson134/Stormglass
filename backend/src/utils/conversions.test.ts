import { describe, it, expect } from "vitest";
import { parseOpenMeteoUtc } from "./conversions.js";

describe("parseOpenMeteoUtc", () => {
  it("reads an offset-less Open-Meteo hour as UTC in any server timezone", () => {
    expect(parseOpenMeteoUtc("2026-11-29T07:00").toISOString()).toBe(
      "2026-11-29T07:00:00.000Z",
    );
  });
});
