/**
 * Date/time formatting for the Indian market.
 *
 * Every user-facing date in the product must go through here. Bare
 * `toLocaleString()` / `toLocaleDateString()` use the DEVICE locale, which on
 * most Indian Android/desktop setups resolves to US order — "9/13/2026,
 * 1:22:46 PM" — while the invoice already rendered "13 Sep 2026, 1:22 pm"
 * (found by walking the app 2026-09-12: the same order showed two different
 * date styles on two screens).
 *
 * en-IN with an explicit day/month/year + 12-hour clock matches how Indian
 * receipts and food apps present timestamps.
 */
const DATE_TIME: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
};

const DATE_ONLY: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "short",
  year: "numeric",
};

/** "13 Sep 2026, 1:22 pm" — for timestamps (orders, payments, activity). */
export function fmtDateTime(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", DATE_TIME);
}

/** "13 Sep 2026" — for dates without a meaningful time (joined, last visit). */
export function fmtDate(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", DATE_ONLY);
}

const TIME_ONLY: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
};

/** "1:22 pm" — for clock-style times (shift in/out). */
export function fmtTime(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", TIME_ONLY);
}
