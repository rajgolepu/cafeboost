import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import App from "./App.tsx";
import "./index.css";
import { preloadAllCustomerChunks } from "./lib/prefetchers";
import { scrubSentryEvent } from "./lib/sentry-scrub";

// ─── Auth callback normalizer (hash-router conflict, 2026-09-26) ──────────
// Gotrue appends auth tokens as a SECOND '#'-fragment when the email
// redirect target is a hash route: …/#/reset-password#access_token=… —
// supabase-js can't parse the nested fragment (its URL parser sees
// '/reset-password#access_token' as one key), so recovery/sign-in sessions
// from email links never establish and the reset page waits forever.
// Runs FIRST, before anything reads the URL: lift the auth params into
// sessionStorage and restore the clean route so the router renders the
// right page; the target page establishes the session from the params.
(function normalizeNestedAuthHash() {
  try {
    const raw = window.location.hash;
    if (!raw || raw.indexOf("#", 1) === -1) return;
    const splitAt = raw.indexOf("#", 1);
    const route = raw.slice(0, splitAt);
    const authParams = raw.slice(splitAt + 1);
    if (!/[&=]/.test(authParams)) return;
    if (!/access_token=|error_code=|error_description=/.test(authParams)) return;
    sessionStorage.setItem("cb:auth-callback-params", authParams);
    sessionStorage.setItem("cb:auth-callback-route", route.replace(/^#/, ""));
    sessionStorage.setItem("cb:auth-callback-at", String(Date.now()));
    window.location.replace(
      window.location.pathname + window.location.search + route,
    );
  } catch { /* never block app boot on the normalizer */ }
})();

if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_ENVIRONMENT || (import.meta.env.DEV ? "development" : "production"),
    // COLD-LOAD PERF (2026-09-10): browser tracing + session-replay
    // integrations cost ~90KB of SDK machinery on the critical path plus
    // constant instrumentation/replay overhead — paid by every first-time
    // visitor, useful in a small fraction of sessions. Error capture (with
    // full DPDP scrubbing) keeps 100% coverage; traces/replay were 10%
    // sampled anyway. Re-enable replay later behind a lazy loader if
    // diagnosis needs it.
    //
    // We scrub aggressively in beforeSend; never opt into default PII either.
    sendDefaultPii: false,
    tracesSampleRate: 0,
    // DPDP/GDPR: strip emails, phone numbers, tokens and free-text bodies
    // from every outgoing event before it leaves the browser.
    beforeSend: scrubSentryEvent,
  });
}

// Kick off the ENTRY-route chunks ("/", "/for-cafes", "/auth") immediately —
// not on idle — so a first-time visitor's landing/auth content downloads in
// parallel with React bootstrap instead of after the shell paints (the
// routes themselves stay lazy chunks; see App.tsx). Deep routes preload on
// idle below.
void import("./pages/CustomerLanding");
void import("./pages/Landing");
void import("./pages/Auth");

// ─── SW update freshness (2026-09-10 prod fix) ──────────────────────────
// autoUpdate SWs check for a new build only on page load; a tab left open
// across a deploy serves mixed old/new code indefinitely (a source of
// "works locally, weird on prod" drift). Poll for updates hourly; the
// workbox SW already skipWaiting+clientsClaim, so the new build takes over
// as soon as it's downloaded.
if ("serviceWorker" in navigator && window.location.protocol === "https:") {
  setInterval(
    () => { void navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.update())); },
    60 * 60 * 1000,
  );
}

createRoot(document.getElementById("root")!).render(<App />);

// Idle-preload customer chunks so the first tab tap feels instant
if (typeof window !== "undefined") {
  window.addEventListener("load", () => preloadAllCustomerChunks());
}
