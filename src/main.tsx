// MUST stay the first import: it rewrites gotrue's nested-fragment auth
// callbacks before App's module graph constructs the Supabase client
// (import statements execute in order; statements below run last).
import "./lib/authCallbackNormalizer";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import App from "./App.tsx";
import "./index.css";
import { preloadAllCustomerChunks } from "./lib/prefetchers";
import { scrubSentryEvent } from "./lib/sentry-scrub";
import { installAuthLockNoiseFilter } from "./lib/auth-lock-noise";

// Installed BEFORE Sentry.init so the filtered event never reaches the
// error-tracking vendor — it is expected tab contention, not a fault.
installAuthLockNoiseFilter();

// TEMP DEBUG (2026-09-30): capture the cold-load crash on /for-cafes/auth.
// Remove after the stack is captured.
try {
  const __rec = (e: ErrorEvent | PromiseRejectionEvent) => {
    try {
      const r = (e as ErrorEvent).error ?? (e as PromiseRejectionEvent).reason;
      localStorage.setItem("__colderr", (r && (r.stack || r.message)) || String(r));
    } catch { /* ignore */ }
  };
  window.addEventListener("error", __rec);
  window.addEventListener("unhandledrejection", __rec);
} catch { /* ignore */ }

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
