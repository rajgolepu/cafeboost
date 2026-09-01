import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import App from "./App.tsx";
import "./index.css";
import { preloadAllCustomerChunks } from "./lib/prefetchers";
import { scrubSentryEvent } from "./lib/sentry-scrub";

if (import.meta.env.VITE_SENTRY_DSN) {
  const isProd = import.meta.env.VITE_ENVIRONMENT === "production";
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_ENVIRONMENT || (import.meta.env.DEV ? "development" : "production"),
    // We scrub aggressively in beforeSend; never opt into default PII either.
    sendDefaultPii: false,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        // Session replays must never record what customers type
        // (emails, phone numbers, addresses). Inputs are masked; text
        // nodes can be selectively masked with the `sentry-mask` class.
        maskAllInputs: true,
        maskTextClass: "sentry-mask",
      }),
    ],
    // Performance Monitoring — 100% in dev, 10% in production
    tracesSampleRate: isProd ? 0.1 : 1.0,
    // Propagate traces to Supabase API calls
    tracePropagationTargets: ["localhost", /\.supabase\.co\/rest\//, /\.supabase\.co\/functions\//],
    // Session Replay — 10% of sessions, 100% of error sessions
    replaysSessionSampleRate: isProd ? 0.1 : 1.0,
    replaysOnErrorSampleRate: 1.0,
    // DPDP/GDPR: strip emails, phone numbers, tokens and free-text bodies
    // from every outgoing event before it leaves the browser.
    beforeSend: scrubSentryEvent,
  });
}

createRoot(document.getElementById("root")!).render(<App />);

// Idle-preload customer chunks so the first tab tap feels instant
if (typeof window !== "undefined") {
  window.addEventListener("load", () => preloadAllCustomerChunks());
}
