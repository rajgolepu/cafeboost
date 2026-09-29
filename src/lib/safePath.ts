/**
 * safeInternalPath - the single validator for any `?returnTo=` / `?next=`
 * style destination that comes from a URL or sessionStorage.
 *
 * The naive `startsWith("/") && !startsWith("//")` check is bypassable:
 * browsers normalise backslashes to forward slashes, so `/\evil.com` passes
 * that test and then resolves as a protocol-relative URL - the open redirect
 * tracked as CVE-2025-68470 (React Router <Link> / useNavigate). A `?returnTo`
 * that leaves the origin is exactly the phishing primitive a customer sign-in
 * page should not offer.
 *
 * Rules, all of which must hold:
 *   - starts with a single `/`
 *   - contains no backslash and no control characters
 *   - carries no scheme (`http:`, `javascript:`, ...)
 *
 * Returns `fallback` when the input is not a safe in-app path.
 */

// backslash, C0 controls, and DEL. The control-character class is the whole
// point of this check, so the lint rule is suppressed deliberately here.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\\\u0000-\u001f\u007f]/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function safeInternalPath(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  if (UNSAFE_CHARS.test(raw)) return fallback;
  if (HAS_SCHEME.test(raw)) return fallback;
  if (!raw.startsWith("/")) return fallback;
  if (raw.startsWith("//")) return fallback;
  return raw;
}
