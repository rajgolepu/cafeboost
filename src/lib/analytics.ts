/**
 * lib/analytics — privacy-light product analytics (migration 20260930000008).
 *
 * No third-party SDK, no PII: events land in `analytics_events` via the
 * rate-capped `track_events` RPC keyed on an install-scoped anonymous UUID.
 * The funnel this feeds (see docs/RUNBOOK.md):
 *   cafe_view → menu_view → add_to_cart → checkout_started → order_placed
 *   plus booking_created / reward_redeemed / qr_scan campaigns.
 *
 * Everything is fire-and-forget: analytics must never delay or break a
 * user gesture, and a failed ingest is silently retried never (best-effort).
 */
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

const ANON_KEY = "cb_analytics_anon_id";
const ATTRIBUTION_KEY = "cb_analytics_attribution";

function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Stable per-install anonymous id (NOT a user identifier). */
function anonId(): string {
  try {
    let id = localStorage.getItem(ANON_KEY);
    if (!id) {
      id = randomUuid();
      localStorage.setItem(ANON_KEY, id);
    }
    return id;
  } catch {
    return randomUuid();
  }
}

/** Per-tab session id (funnel stitching within one visit). */
function sessionId(): string {
  try {
    let id = sessionStorage.getItem("cb_analytics_session");
    if (!id) {
      id = randomUuid();
      sessionStorage.setItem("cb_analytics_session", id);
    }
    return id;
  } catch {
    return randomUuid();
  }
}

export interface Attribution {
  /** utm_source / document.referrer hostname, e.g. "instagram" */
  source?: string;
  medium?: string;
  campaign?: string;
  /** QR campaign slug from /#/cafe/slug?c=… */
  qr_campaign?: string;
  first_seen: string;
  referrer?: string;
}

/**
 * Capture acquisition attribution once per install: UTM params live BEFORE
 * the hash (HashRouter owns everything after #), so this reads
 * location.search on first load. Stored for stamping on signup and events.
 */
export function captureAttribution(): void {
  try {
    if (localStorage.getItem(ATTRIBUTION_KEY)) return;
    const params = new URLSearchParams(window.location.search);
    const hasUtm = params.has("utm_source") || params.has("utm_campaign");
    const hashQuery = window.location.hash.split("?")[1] ?? "";
    const hashParams = new URLSearchParams(hashQuery);
    const campaign = hashParams.get("c") ?? undefined;
    if (!hasUtm && !campaign && !document.referrer) return;

    const attribution: Attribution = {
      first_seen: new Date().toISOString(),
      source: params.get("utm_source") ?? undefined,
      medium: params.get("utm_medium") ?? undefined,
      campaign: params.get("utm_campaign") ?? campaign,
      qr_campaign: campaign,
      referrer: document.referrer ? new URL(document.referrer).hostname : undefined,
    };
    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(attribution));
    track("attribution_captured", { props: { ...attribution } });
  } catch {
    /* private mode / URL parsing — analytics never blocks startup */
  }
}

/** The stored acquisition attribution, or undefined. */
export function getAttribution(): Attribution | undefined {
  try {
    const raw = localStorage.getItem(ATTRIBUTION_KEY);
    return raw ? (JSON.parse(raw) as Attribution) : undefined;
  } catch {
    return undefined;
  }
}

export interface TrackOptions {
  cafeId?: string | null;
  props?: Record<string, unknown>;
}

/** Fire-and-forget batched event send. Never throws, never awaits. */
export function track(name: string, opts: TrackOptions = {}): void {
  const event = {
    name,
    anon_id: anonId(),
    session_id: sessionId(),
    user_id: null as string | null,
    cafe_id: opts.cafeId ?? null,
    props: {
      ...(getAttribution() ?? {}),
      ...(opts.props ?? {}),
    },
  };
  // Promise.resolve() is REQUIRED: supabase.rpc() returns a thenable
  // PostgrestBuilder with no .catch member (repo law — see razorpay-refund).
  send(event);
}

/** Same as track() but with the signed-in user id attached. */
export function trackAsUser(userId: string, name: string, opts: TrackOptions = {}): void {
  const event = {
    name,
    anon_id: anonId(),
    session_id: sessionId(),
    user_id: userId,
    cafe_id: opts.cafeId ?? null,
    props: {
      ...(getAttribution() ?? {}),
      ...(opts.props ?? {}),
    },
  };
  send(event);
}

/**
 * The actual ingest. EVERYTHING is guarded — a missing supabase mock in a
 * test, a storage failure in private mode, or a network error must never
 * break the user gesture that triggered the event.
 */
function send(event: Record<string, unknown>): void {
  try {
    void Promise.resolve(supabase.rpc("track_events", { p_events: [event] as unknown as Json }))
      .then(({ error }) => {
        if (error && import.meta.env.DEV) console.debug("[analytics]", error.message);
      })
      .catch(() => undefined);
  } catch {
    /* analytics must never break the gesture that triggered it */
  }
}
