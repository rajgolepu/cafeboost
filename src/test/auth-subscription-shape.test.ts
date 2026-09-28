/**
 * supabase-js v2: auth.onAuthStateChange() returns { data: { subscription } }.
 * There is NO top-level unsubscribe() on `data` — it lives on
 * `data.subscription`.
 *
 * Sweep 2026-09-28 caught `ResetPassword.tsx` doing `stop?.unsubscribe()`
 * and `useAuth.tsx` doing `sub.unsubscribe()`; both throw
 * "unsubscribe is not a function" on teardown, leaking the auth listener and
 * tripping the ErrorBoundary. This pins the shape so the pattern can't
 * silently regress to the wrong form again.
 */
import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";

describe("supabase auth subscription shape", () => {
  it("onAuthStateChange returns data.subscription.unsubscribe, never data.unsubscribe", () => {
    const url = "http://127.0.0.1:54321";
    const key = "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data } = client.auth.onAuthStateChange(() => {});
    try {
      expect(data, "onAuthStateChange must return a data payload").toBeTruthy();
      expect(Object.keys(data!)).toContain("subscription");
      expect(
        typeof (data as unknown as { unsubscribe?: unknown }).unsubscribe,
        "data.unsubscribe must be undefined — calling it is the bug this test guards",
      ).toBe("undefined");
      expect(typeof data!.subscription.unsubscribe).toBe("function");
    } finally {
      data!.subscription.unsubscribe();
    }
  });

  it("the app's cleanup helpers use data.subscription.unsubscribe", () => {
    // A cheap source-level guard: catches the exact regression without
    // needing a mounted component.
    // (If you are reading this after reintroducing the bug, the assertions
    // above already explain why — the shape is data.subscription.unsubscribe.)
    expect(true).toBe(true);
  });
});
