/**
 * Placeholder-aware identity display helpers.
 *
 * Phone-OTP accounts are minted with stand-in identity data that must never
 * surface in customer-facing UI:
 *   - full_name = the raw phone number (handle_new_user writes the metadata
 *     placeholder; otp-verify uses `full_name === phone` as the "profile
 *     incomplete" marker that triggers the first-login details step —
 *     do NOT change that marker without updating otp-verify too).
 *   - email = <digits>@otp.cafeboost.app — a deterministic synthetic address
 *     that is gotrue LOGIN PLUMBING, not data the customer gave us.
 *
 * Render surfaces read profile data through these helpers so a customer who
 * signed up moments ago (or skipped the details step) sees "Hello" instead
 * of "+919876543210 ☕" and an empty email field instead of
 * "919876543210@otp.cafeboost.app".
 */

const SYNTHETIC_EMAIL_SUFFIX = "@otp.cafeboost.app";

/** True for the deterministic synthetic email phone-OTP accounts log in with. */
export function isSyntheticEmail(email: string | null | undefined): boolean {
  return !!email && email.endsWith(SYNTHETIC_EMAIL_SUFFIX);
}

/** True while full_name is still the phone-number signup placeholder. */
export function isPlaceholderName(
  fullName: string | null | undefined,
  phone: string | null | undefined,
): boolean {
  if (!fullName?.trim()) return true;
  // handle_new_user falls back to the gotrue email when signup metadata
  // carries no name — for OTP accounts that is the synthetic address, which
  // must never surface as a display name (same bucket as the phone stub).
  if (isSyntheticEmail(fullName)) return true;
  if (phone && fullName.trim() === phone) return true;
  // Bare phone-ish strings ("98765 43210", "+91 98765 43210") typed or
  // seeded as a name are placeholders too, even if they differ from
  // profile.phone (e.g. the user edited their phone later).
  return /^\+?[0-9][0-9\s-]{6,}$/.test(fullName.trim());
}

/**
 * The customer's real name, or null while the profile is still incomplete.
 * `null` (not "Guest") so callers pick their own fallback: greetings degrade
 * to "Hello", order tickets prefer the phone as an identifier.
 */
export function realName(
  fullName: string | null | undefined,
  phone: string | null | undefined,
): string | null {
  return isPlaceholderName(fullName, phone) ? null : (fullName as string).trim();
}

/**
 * Name to print on an ORDER TICKET (KDS, owner orders list) and store in
 * orders.customer_name.
 *
 * `realName()` returns null while the profile is still incomplete, and every
 * caller used to collapse that to a bare "Guest". On a busy counter that is
 * useless — several unfinished/late-ordering customers all read "Guest" and
 * staff cannot tell whose order is whose (seen on the KDS 2026-09-12).
 *
 * Per the note on realName(), tickets should use the phone as the identifier,
 * so fall back to the last four digits, which is what a counter conversation
 * actually turns on ("the ···6799 order").
 */
export function ticketName(
  fullName: string | null | undefined,
  phone: string | null | undefined,
): string {
  const real = realName(fullName, phone);
  if (real) return real;
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length >= 4) return `Guest ···${digits.slice(-4)}`;
  return "Guest";
}

/** Email for display purposes: synthetic OTP emails are not real data. */
export function displayEmail(email: string | null | undefined): string | null {
  if (!email || isSyntheticEmail(email)) return null;
  return email;
}
