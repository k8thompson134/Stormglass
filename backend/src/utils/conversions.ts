export function toF(c: number): number {
  return Math.round((c * 9) / 5 + 32);
}

/**
 * Open-Meteo hour strings ("2026-11-29T07:00") carry no offset. Requested with
 * timezone=GMT they are UTC, so read them as UTC explicitly; `new Date()` alone
 * would read them in the server's own timezone.
 */
export function parseOpenMeteoUtc(time: string): Date {
  return new Date(`${time}Z`);
}
