/**
 * Unit tests for the local-calendar-date helper (LAUNCH_READINESS B2).
 *
 * Regression contract: localDateStr() returns the Date's LOCAL calendar
 * date — the same value the customer picked and bookings.booking_date
 * stores — never the UTC date. The old `.toISOString().slice(0, 10)`
 * pattern diverges from local between 00:00 and 05:30 IST, which hid
 * fresh bookings in owner Bookings' "Today" tab.
 *
 * TZ-independent on purpose: expectations are derived from the same
 * instant's local getters (the definition of "local date"), so the suite
 * passes in any CI timezone while still pinning the local-not-UTC
 * contract via explicit IST/UTC-crossing instants.
 */
import { describe, it, expect } from 'vitest';
import { localDateStr } from '@/lib/date';

/** The manual local y-m-d computation every call site used to duplicate. */
function manualLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

describe('localDateStr', () => {
  it('returns the local calendar date for now', () => {
    expect(localDateStr()).toBe(manualLocalYmd(new Date()));
  });

  it('zero-pads month and day', () => {
    expect(localDateStr(new Date(2026, 8, 2))).toBe('2026-09-02');
    expect(localDateStr(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('round-trips the format used by bookings.booking_date', () => {
    const d = new Date(2026, 11, 31, 23, 59);
    expect(localDateStr(d)).toBe('2026-12-31');
    expect(new Date(`${localDateStr(d)}T00:00:00`).getFullYear()).toBe(2026);
  });

  // Instants within ±5:30 of UTC midnight, where the UTC and local dates
  // disagree for IST (and other off-UTC zones). Whatever this runtime's
  // timezone, the helper must agree with local getters — i.e. with what
  // the user sees on their calendar — and never blindly with toISOString.
  const utcMidnightCrossings = [
    Date.UTC(2026, 8, 1, 20, 30), // Sep 1 20:30 UTC == Sep 2 02:00 IST
    Date.UTC(2026, 8, 2, 18, 29), // Sep 2 18:29 UTC == Sep 3 00:00 IST (boundary)
    Date.UTC(2026, 8, 2, 0, 30),  // Sep 2 00:30 UTC == Sep 1 19:00 IST (previous day)
  ];

  for (const ts of utcMidnightCrossings) {
    it(`agrees with the local calendar at instant ${new Date(ts).toISOString()}`, () => {
      const d = new Date(ts);
      expect(localDateStr(d)).toBe(manualLocalYmd(d));
    });
  }

  it('differs from the UTC date exactly where the local calendar does', () => {
    for (const ts of utcMidnightCrossings) {
      const d = new Date(ts);
      const utcDate = d.toISOString().slice(0, 10);
      if (manualLocalYmd(d) !== utcDate) {
        // The old buggy pattern would return utcDate here.
        expect(localDateStr(d)).not.toBe(utcDate);
      }
    }
  });
});
