import type * as Sentry from "@sentry/react";

/**
 * PII scrubbing for Sentry events (DPDP Act 2023 / GDPR).
 *
 * Sentry is configured with `beforeSend: scrubSentryEvent` in main.tsx so
 * customer emails, phone numbers, tokens, and free-text bodies never reach
 * the error-tracking vendor. The scrubber is intentionally defensive:
 * anything that *might* be PII gets masked, at the cost of some noise in
 * the resulting messages.
 */

export type SentryEvent = Parameters<
  NonNullable<Parameters<typeof Sentry.init>[0]["beforeSend"]>
>[0];

// 2026-09-28: also match the PERCENT-ENCODED "@" (%40). Supabase/PostgREST
// URL-encodes filter values, so a customer email arrives as
// `?email=eq.ram%40gmail.com` and the plain "@" pattern never matched it —
// the address reached the error-tracking vendor unmasked.
const EMAIL_RE = /[A-Za-z0-9._%+-]+(?:%40|@)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi;
// Indian mobile numbers, optionally with +91 / 0 prefix, tolerating
// separators. Avoids masking arbitrary 10-digit ids by requiring a
// mobile-leading digit (6-9) and rejecting digits glued to the left side.
//
// 2026-09-28: the lookbehind used to include "." to avoid matching inside
// version numbers and domain names. That made it skip EVERY PostgREST phone
// filter, because Supabase filters are written `?customer_phone=eq.9876543210`
// and the "." in "eq." counted as a word char. Customer phone numbers were
// therefore never masked in the one place app reads actually put them.
// "." is now excluded from the lookbehind: over-masking a stray 10-digit
// number is harmless, under-masking a customer's phone number is not.
const PHONE_RE = /(?<![\w@-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

const SENSITIVE_KEY_RE =
  /^(password|pass|pwd|token|access_?token|refresh_?token|authorization|auth|secret|api_?key|apikey|phone|mobile|email|e-?mail|birthday|dob|aadhaar|aadhar|pan|gst_?no|gstin|card|cvv|otp|pin)$/i;

const REDACTED = "[redacted]";
const MASKED = "[pii]";

export function maskPiiString(value: string): string {
  return value.replace(EMAIL_RE, MASKED).replace(PHONE_RE, MASKED);
}

/**
 * Mask PII in a full request URL.
 *
 * Sentry's `request.url` is the complete url INCLUDING the query string, so
 * masking only `request.query_string` left the very values the scrubber
 * exists to remove sitting in `url`. PostgREST puts customer filters in
 * query params (`?customer_phone=eq.9876543210`), so this is the path by
 * which customer contact details reached the error-tracking vendor.
 *
 * Only the query portion is rewritten — the path is left intact so error
 * triage can still tell which endpoint failed. Hash and fragment are
 * preserved so the URL stays unique for grouping.
 */
export function maskUrl(value: string): string {
  if (!value) return value;
  const hashIndex = value.indexOf("#");
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const qIndex = withoutHash.indexOf("?");
  if (qIndex < 0) return maskPiiString(value);
  const base = withoutHash.slice(0, qIndex);
  const query = withoutHash.slice(qIndex + 1);
  return `${base}?${maskPiiString(query)}${hash}`;
}

function keyIsSensitive(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key);
}

function scrubUnknown(value: unknown, depth: number): unknown {
  if (depth > 6) return "[truncated]";
  if (typeof value === "string") return maskPiiString(value);
  if (typeof value !== "object" || value === null) return value;

  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknown(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue;
    if (keyIsSensitive(key) && (typeof val === "string" || typeof val === "number")) {
      out[key] = REDACTED;
    } else {
      out[key] = scrubUnknown(val, depth + 1);
    }
  }
  return out;
}

function scrubStringMap(
  map: Record<string, unknown> | undefined,
  allowKeys: string[] = [],
): Record<string, unknown> | undefined {
  if (!map) return map;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(map)) {
    if (allowKeys.includes(key)) {
      out[key] = val;
    } else if (keyIsSensitive(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = scrubUnknown(val, 0);
    }
  }
  return out;
}

export function scrubSentryEvent(event: SentryEvent): SentryEvent {
  // Identity: keep the internal user id (useful for debugging), drop everything else.
  if (event.user) {
    delete event.user.email;
    delete event.user.username;
    delete event.user.ip_address;
    delete (event.user as { [key: string]: unknown }).phone_number;
    if (event.user.other) {
      event.user.other = scrubStringMap(event.user.other) as typeof event.user.other;
    }
  }

  // Network request data attached to the event.
  if (event.request) {
    delete event.request.cookies;
    if (event.request.headers) {
      event.request.headers = scrubStringMap(event.request.headers) as typeof event.request.headers;
    }
    if (event.request.data) {
      event.request.data = scrubUnknown(event.request.data, 0);
    }
    if (event.request.query_string) {
      event.request.query_string = maskPiiString(String(event.request.query_string));
    }
    // `request.url` is the FULL url and therefore also carries the query
    // string — scrubbing only `query_string` leaked the exact values the line
    // above exists to hide. Every app read goes through PostgREST, where
    // customer filters are query params, e.g.
    //   /rest/v1/orders?customer_phone=eq.9876543210
    // so the masked query string must be spliced back into the url.
    if (event.request.url) {
      event.request.url = maskUrl(event.request.url);
    }
  }

  // Exception messages / stack frames can embed emails and phone numbers.
  if (event.exception?.values) {
    for (const ex of event.exception.values) {
      if (ex.value) ex.value = maskPiiString(ex.value);
      if (ex.stacktrace?.frames) {
        for (const frame of ex.stacktrace.frames) {
          if (frame.vars) {
            frame.vars = scrubStringMap(frame.vars) as typeof frame.vars;
          }
        }
      }
    }
  }

  // Breadcrumbs (console output, fetch URLs, UI clicks).
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) crumb.message = maskPiiString(crumb.message);
      if (crumb.data) {
        crumb.data = scrubUnknown(crumb.data, 0) as typeof crumb.data;
      }
    }
  }

  // Extra payloads and tags (tags are indexed/searchable — extra important).
  if (event.extra) {
    event.extra = scrubStringMap(event.extra) as typeof event.extra;
  }
  if (event.tags) {
    for (const [key, val] of Object.entries(event.tags)) {
      if (keyIsSensitive(key) || typeof val !== "string") {
        if (keyIsSensitive(key)) event.tags[key] = REDACTED;
      } else {
        event.tags[key] = maskPiiString(val);
      }
    }
  }

  return event;
}
