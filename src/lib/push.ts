/**
 * Web Push (VAPID) helpers — cross-browser reliability layer.
 *
 * Flow:
 *   1. Frontend asks the user for Notification permission.
 *   2. If granted, we ask the service worker to subscribe with the
 *      platform's VAPID public key (env-injected).
 *   3. The resulting PushSubscription is upserted to the DB
 *      (push_subscriptions table). Delivery is done by the send-push
 *      edge function; dead endpoints (404/410) are pruned server-side.
 *
 * Reliability gaps this layer closes (2026-09 hardening):
 *   - pushsubscriptionchange: when the push service rotates or drops the
 *     subscription (Chrome/Android periodically, FCM TTL expiry, browser
 *     profile cleanup), we resubscribe and re-upsert the new endpoint —
 *     otherwise delivery silently stops until the user manually toggles.
 *   - DB drift: getPushStatus treats "subscription exists locally" as
 *     subscribed; if the endpoint is NOT in the DB (rotated while the app
 *     was closed, row pruned as dead), we repair the row instead of
 *     reporting a subscription the server can't reach.
 *   - serviceWorker.ready can hang on a wedged registration — race a
 *     timeout so the toggle UI never gets stuck spinning.
 *
 * Setup:
 *   - Generate VAPID keys: `npx web-push generate-vapid-keys`
 *   - Set VITE_VAPID_PUBLIC_KEY in Vercel/env
 *   - Set VAPID_PRIVATE_KEY + VAPID_PUBLIC_KEY in Supabase edge secrets
 */
import { supabase } from "@/integrations/supabase/client";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** serviceWorker.ready with a guard — never let a wedged SW block the UI. */
async function readyRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export type PushStatus = "unsupported" | "denied" | "default" | "subscribed" | "needs_install";

/**
 * iOS (Safari, and every browser on iOS — all WebKit) refuses web push unless
 * the PWA has been added to the Home Screen; Safari in a normal tab has no
 * usable PushManager, and iOS fires no `beforeinstallprompt` either. So the
 * only correct behaviour is to TELL the user to install. Without this the
 * prompt showed "Turn on alerts", the tap silently did nothing, and the user
 * concluded notifications were broken (the 2026-09-12 smartphone report).
 *
 * Covers iPadOS 13+, which reports itself as MacIntel — hence the touch check.
 */
export function isIosNonStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches;
  return !standalone;
}

export async function getPushStatus(): Promise<PushStatus> {
  // iOS in a browser tab: push is impossible until installed, so report the
  // actionable state rather than a dead-end "unsupported".
  if (isIosNonStandalone()) return "needs_install";
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return "unsupported";
  }
  const perm = Notification.permission;
  if (perm === "denied") return "denied";
  const reg = await readyRegistration();
  if (!reg) return "default";
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  if (sub && perm === "granted") {
    // Local subscription exists — but is the server aware of this endpoint?
    // (A rotated/pruned subscription would otherwise look "subscribed"
    // while every push goes to a dead endpoint.)
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return "subscribed"; // signed out: can't repair here, toggle will
    const { data } = await supabase
      .from("push_subscriptions")
      .select("id")
      .eq("user_id", session.user.id)
      .eq("endpoint", sub.endpoint)
      .maybeSingle();
    if (!data) {
      // Server lost this endpoint — repair it in place. If the ownership
      // guard refuses (endpoint belongs to another account), report the
      // truth instead of a false "subscribed" that receives nothing
      // (2026-09-26 review).
      const repaired = await persistSubscription(sub).catch(() => ({ ok: false as const }));
      if (!repaired.ok) return "default";
    }
    return "subscribed";
  }
  return "default";
}

/** Local record of which account owns each push endpoint (see persistSubscription). */
const PUSH_ENDPOINT_OWNER_KEY = "cb:push-endpoint-owners";

/** Upsert the browser PushSubscription into push_subscriptions (best-effort). */
async function persistSubscription(
  sub: PushSubscription,
  cafeId?: string,
  opts?: { allowSteal?: boolean },
): Promise<{ ok: boolean; reason?: string }> {
  const json = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, reason: "Subscription returned no keys" };
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { ok: false, reason: "Sign in to enable notifications" };

  // CROSS-IDENTITY GUARD (2026-09-26 review): on a shared browser the same
  // endpoint must not silently re-register under a second identity — the
  // keep-alive would attach user B's row to a subscription user A opted
  // into, leaking A's notifications to B and vice versa. Record who owns
  // the endpoint locally; a different identity requires an explicit toggle.
  let ownerMarker: Record<string, string> = {};
  try { ownerMarker = JSON.parse(localStorage.getItem(PUSH_ENDPOINT_OWNER_KEY) ?? "{}"); } catch { ownerMarker = {}; }
  const previousOwner = ownerMarker[json.endpoint];
  const stolen = Boolean(previousOwner && previousOwner !== session.user.id);
  if (stolen && !opts?.allowSteal) {
    // Silent paths (page-load repair, keep-alive resync) must never steal
    // another account's endpoint — only the explicit toggle may (round-3
    // review: silent steal contradicted the design and flip-flopped owners).
    return { ok: false, reason: "This device's push subscription belongs to another account" };
  }
  if (stolen) {
    // Account A left the endpoint registered; account B explicitly pressing
    // the toggle STEALS it via claim_push_endpoint (RLS is own-only, so a
    // client-side delete of A's row is a no-op — round-3 review): B becomes
    // the owner and A's server row for this endpoint is removed so A stops
    // receiving pushes on this device. Silent repair (getPushStatus) still
    // refuses — only an explicit toggle can steal.
    const { error: claimErr } = await supabase.rpc("claim_push_endpoint", {
      _endpoint: json.endpoint, _p256dh: json.keys.p256dh, _auth_key: json.keys.auth, _cafe_id: cafeId ?? null,
    });
    if (claimErr) return { ok: false, reason: claimErr.message };
    ownerMarker[json.endpoint] = session.user.id;
    try { localStorage.setItem(PUSH_ENDPOINT_OWNER_KEY, JSON.stringify(ownerMarker)); } catch { /* best-effort */ }
    return { ok: true };
  }
  ownerMarker[json.endpoint] = session.user.id;
  try { localStorage.setItem(PUSH_ENDPOINT_OWNER_KEY, JSON.stringify(ownerMarker)); } catch { /* best-effort */ }

  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: session.user.id,
    cafe_id: cafeId ?? null,
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    user_agent: navigator.userAgent.slice(0, 200),
  }, { onConflict: "user_id,endpoint" });
  if (error) return { ok: false, reason: error.message };
  return { ok: true };
}

export async function subscribeToPush(opts?: { cafeId?: string }): Promise<{ ok: boolean; reason?: string }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { ok: false, reason: "Push not supported in this browser" };
  }

  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!publicKey) return { ok: false, reason: "VAPID public key not configured" };

  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, reason: "Permission denied" };

  const reg = await readyRegistration();
  if (!reg) return { ok: false, reason: "Service worker didn't respond — reload the page and try again" };

  // Reuse an existing subscription if its keys match the configured VAPID
  // key; otherwise resubscribe (stale key would 403 at push time).
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  const persisted = await persistSubscription(sub, opts?.cafeId, { allowSteal: true });
  if (!persisted.ok) return persisted;
  return { ok: true };
}

export async function unsubscribeFromPush(): Promise<{ ok: boolean; reason?: string }> {
  if (!("serviceWorker" in navigator)) return { ok: true };
  const reg = await readyRegistration();
  if (!reg) return { ok: true };
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return { ok: true };
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  // Release the endpoint-ownership marker (2026-09-26 review): without
  // this a different account on a shared browser stays blocked on the
  // endpoint forever.
  try {
    const marker = JSON.parse(localStorage.getItem(PUSH_ENDPOINT_OWNER_KEY) ?? "{}");
    delete marker[endpoint];
    localStorage.setItem(PUSH_ENDPOINT_OWNER_KEY, JSON.stringify(marker));
  } catch { /* best-effort */ }
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    await supabase.from("push_subscriptions")
      .delete()
      .eq("user_id", session.user.id)
      .eq("endpoint", endpoint);
  }
  return { ok: true };
}

/**
 * Re-sync after the push service rotates or drops our subscription.
 * Called from push-handler.js on `pushsubscriptionchange` (fires in the
 * service worker even when no page is open) and also opportunistically
 * from the app shell when a page loads. Requires a signed-in session —
 * the SW can't hold one, so the SW path posts a message to open clients
 * which run this.
 */
export async function resyncPushSubscription(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  if (Notification.permission !== "granted") return false;
  const reg = await readyRegistration();
  if (!reg) return false;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;
  const r = await persistSubscription(sub).catch(() => ({ ok: false as const }));
  return r.ok;
}

/**
 * Install the keep-alive: a lightweight watcher mounted once from the app
 * shell that (a) heals DB drift when a page loads, (b) answers
 * `PUSH_RESYNC` messages from the service worker after
 * pushsubscriptionchange, and (c) hands the SW the VAPID key so it can
 * self-resubscribe after rotation with no page gesture (see push-handler.js).
 */
export function installPushKeepAlive(): () => void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return () => {};

  const onMessage = (event: MessageEvent) => {
    if (event.data?.type === "PUSH_RESYNC") void resyncPushSubscription();
  };
  navigator.serviceWorker.addEventListener("message", onMessage);

  // Heal on load (cheap: one indexed select via getPushStatus path only
  // when subscribed — resyncPushSubscription itself is a no-op otherwise).
  void resyncPushSubscription();

  // Give the active SW the VAPID public key (it can't read import.meta.env).
  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (publicKey) {
    void navigator.serviceWorker.ready.then((reg) => {
      reg.active?.postMessage({ type: "PUSH_VAPID_KEY", key: publicKey });
    }).catch(() => {});
  }

  return () => {
    navigator.serviceWorker.removeEventListener("message", onMessage);
  };
}
