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

/** Email for display purposes: synthetic OTP emails are not real data. */
export function displayEmail(email: string | null | undefined): string | null {
  if (!email || isSyntheticEmail(email)) return null;
  return email;
}
