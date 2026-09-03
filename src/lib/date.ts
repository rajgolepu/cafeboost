/**
 * Local-calendar-date helpers.
 *
 * bookings.booking_date / booking_time are stored as the cafe's LOCAL
 * calendar date (what the customer picked in their browser), NOT a UTC
 * instant. Never build "today" from toISOString() — that returns UTC and
 * in IST diverges from local between 00:00 and 05:30 (owner Bookings used
 * to hide bookings made after midnight because of this — LAUNCH_READINESS B2).
 */
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
