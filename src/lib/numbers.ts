/**
 * lib/numbers — shared number formatting (2026-09-30 redesign-prep round).
 *
 * The problem this exists for: stat counters and dashboards rendered raw
 * `toLocaleString()`, which (a) is device-locale-dependent (an en-IN browser
 * renders Indian-style 1,28,47,000 grouping while the owner's laptop shows
 * 12,847,000), (b) breaks layouts past 5-6 digits, and (c) reads terribly on
 * marketing surfaces ("12,84,731 orders completed").
 *
 * Contract for the NEXT design system: user-facing numbers go through ONE
 * of these helpers (or lib/currency for money) — never raw toLocaleString.
 *
 *  - fmtCompact(n)   — 1.2K / 84.5K / 1.2M for stats islands, counters,
 *                      badges; en-IN digits, stable across devices.
 *  - fmtInt(n)       — full grouped form for detail surfaces where every
 *                      digit matters (invoices, exports), locale-pinned to
 *                      en-IN so it renders identically everywhere.
 */

const UNITS: Array<{ limit: number; suffix: string; divisor: number }> = [
  { limit: 1_000_000_000, suffix: "B", divisor: 1_000_000_000 },
  { limit: 1_000_000, suffix: "M", divisor: 1_000_000 },
  { limit: 1_000, suffix: "K", divisor: 1_000 },
];

/**
 * Compact human rendering: 0 / 999 / 1K / 1.2K / 84.5K / 999K / 1.2M / 3.4M.
 * Below 1,000 the number is rendered exactly (integers as integers).
 */
export function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);

  for (const { limit, suffix, divisor } of UNITS) {
    if (abs >= limit) {
      // One decimal below 100 of a unit, none from 100 up: 1.2K, 84.5K, 999K,
      // 1.2M, 999M — keeps 4-5 significant characters at any magnitude.
      const value = abs / divisor;
      const rendered = value >= 100 ? Math.floor(value).toString() : (Math.floor(value * 10) / 10).toString();
      return `${sign}${rendered}${suffix}`;
    }
  }
  return `${sign}${Number.isInteger(abs) ? abs.toString() : abs.toFixed(1)}`;
}

/**
 * Locale-PINNED grouped integer (en-IN): 12,847 / 12,84,731 — identical on
 * every device, unlike a bare toLocaleString() which follows the browser.
 */
export function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  try {
    return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n));
  } catch {
    return Math.round(n).toString();
  }
}

/**
 * Compact-or-full chooser for animated counters: compact once the value
 * crosses 4 digits (the point where raw numbers stop fitting stat tiles).
 */
export function fmtStat(n: number): string {
  return Math.abs(n) >= 10_000 ? fmtCompact(n) : fmtInt(n);
}
