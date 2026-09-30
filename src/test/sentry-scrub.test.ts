import { describe, expect, it } from "vitest";
import {
  maskPiiString,
  scrubSentryEvent,
  type SentryEvent,
} from "@/lib/sentry-scrub";

// Sentry's Event marks `type` required, so a truly blank literal is not
// typeable — the scrubber only reads optional fields, which is the point
// under test (defensive against sparsely populated events).
const blankEvent = (): SentryEvent => ({}) as unknown as SentryEvent;

describe("maskPiiString", () => {
  it("masks email addresses", () => {
    expect(maskPiiString("login failed for ravi@gmail.com ok")).toBe(
      "login failed for [pii] ok",
    );
  });

  it("masks Indian phone numbers with and without +91", () => {
    expect(maskPiiString("contact 9876543210 now")).toBe("contact [pii] now");
    expect(maskPiiString("contact +91 98765 43210 now")).toBe("contact [pii] now");
    expect(maskPiiString("contact +919876543210 now")).toBe("contact [pii] now");
  });

  it("leaves normal error text alone", () => {
    const msg = "TypeError: Cannot read properties of undefined (reading 'id')";
    expect(maskPiiString(msg)).toBe(msg);
  });
});

describe("scrubSentryEvent", () => {
  it("strips user email, username and ip but keeps the id", () => {
    const event = scrubSentryEvent({
      ...blankEvent(),
      user: {
        id: "u-123",
        email: "ravi@gmail.com",
        username: "ravi",
        ip_address: "10.0.0.1",
      },
    });
    expect(event.user?.id).toBe("u-123");
    expect(event.user?.email).toBeUndefined();
    expect(event.user?.username).toBeUndefined();
    expect(event.user?.ip_address).toBeUndefined();
  });

  it("redacts sensitive keys in extra and masks plain strings", () => {
    const event = scrubSentryEvent({
      ...blankEvent(),
      extra: {
        password: "hunter2",
        note: "customer 9876543210 could not pay",
        count: 3,
      },
    });
    expect(event.extra?.password).toBe("[redacted]");
    expect(event.extra?.note).toBe("customer [pii] could not pay");
    expect(event.extra?.count).toBe(3);
  });

  it("scrubs exception messages and breadcrumbs", () => {
    const event = scrubSentryEvent({
      ...blankEvent(),
      exception: {
        values: [{ type: "Error", value: "order failed for ravi@gmail.com" }],
      },
      breadcrumbs: [
        { message: "POST /rest/v1/orders 9876543210", timestamp: 0, category: "fetch" },
      ],
    });
    expect(event.exception?.values?.[0]?.value).toBe("order failed for [pii]");
    expect(event.breadcrumbs?.[0]?.message).toBe("POST /rest/v1/orders [pii]");
  });

  it("masks query strings and redacts auth headers on requests", () => {
    const event = scrubSentryEvent({
      ...blankEvent(),
      request: {
        headers: { Authorization: "Bearer abc", "Content-Type": "application/json" },
        query_string: "email=ravi@gmail.com",
      },
    });
    const headers = event.request?.headers as Record<string, unknown>;
    expect(headers.Authorization).toBe("[redacted]");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(event.request?.query_string).toBe("email=[pii]");
  });

  it("passes through events without any PII untouched", () => {
    const event: SentryEvent = {
      ...blankEvent(),
      message: "something broke",
      tags: { environment: "production" },
    };
    const out = scrubSentryEvent(event);
    expect(out.message).toBe("something broke");
    expect(out.tags?.environment).toBe("production");
  });
});

/**
 * 2026-09-28: `request.url` is the full url INCLUDING the query string, so
 * scrubbing only `request.query_string` leaked the exact customer values the
 * scrubber exists to remove. PostgREST puts customer filters in query params
 * (`?customer_phone=eq.9876543210`), so this was a live DPDP leak path into
 * the error-tracking vendor.
 */
describe('scrubSentryEvent — request.url', () => {
  it('masks a customer phone number embedded in the PostgREST query string', () => {
    const event = scrubSentryEvent({
      request: {
        url: 'https://x.supabase.co/rest/v1/orders?customer_phone=eq.9876543210&select=id',
      },
      // minimal shape cast — the scrubber only reads what it knows
    } as never);
    const url = (event as unknown as { request: { url: string } }).request.url;
    expect(url).not.toContain('9876543210');
    expect(url).toContain('[pii]');
    // The path must survive so triage can still identify the endpoint.
    expect(url).toContain('/rest/v1/orders');
  });

  it('masks an email address in the query string', () => {
    const event = scrubSentryEvent({
      request: { url: 'https://x.supabase.co/rest/v1/profiles?email=eq.ram%40gmail.com' },
    } as never);
    const url = (event as unknown as { request: { url: string } }).request.url;
    expect(url).not.toContain('gmail.com');
    expect(url).toContain('[pii]');
  });

  it('leaves a query-free url intact', () => {
    const event = scrubSentryEvent({
      request: { url: 'https://cafeboost.golepu.in/app/menu' },
    } as never);
    const url = (event as unknown as { request: { url: string } }).request.url;
    expect(url).toBe('https://cafeboost.golepu.in/app/menu');
  });
});
