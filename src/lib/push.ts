/**
 * Web Push (VAPID) helpers.
 *
 * Flow:
 *   1. Frontend asks the user for Notification permission.
 *   2. If granted, we register the existing service worker and ask it to
 *      subscribe with the platform's VAPID public key (env-injected).
 *   3. The resulting PushSubscription is POSTed to our DB via Supabase
 *      (push_subscriptions table). Sending is done by an edge function
 *      `send-push` (added in a future iteration once we have web-push deps
 *      figured out for Deno — the table + subscribe flow is in place now).
 *
 * Setup:
 *   - Generate VAPID keys: `npx web-push generate-vapid-keys`
 *   - Set VITE_VAPID_PUBLIC_KEY in Vercel/env
 *   - Set VAPID_PRIVATE_KEY in Supabase edge secrets (used by send-push)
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

export type PushStatus = "unsupported" | "denied" | "default" | "subscribed";

export async function getPushStatus(): Promise<PushStatus> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return "unsupported";
  }
  const perm = Notification.permission;
  if (perm === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub && perm === "granted") return "subscribed";
  return "default";
}

export async function subscribeToPush(opts?: { cafeId?: string }): Promise<{ ok: boolean; reason?: string }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { ok: false, reason: "Push not supported in this browser" };
  }

  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!publicKey) return { ok: false, reason: "VAPID public key not configured" };

  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, reason: "Permission denied" };

  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  // Persist subscription to Supabase. We split out p256dh / auth keys.
  const json = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, reason: "Subscription returned no keys" };
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { ok: false, reason: "Sign in to enable notifications" };

  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: session.user.id,
    cafe_id: opts?.cafeId ?? null,
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    user_agent: navigator.userAgent.slice(0, 200),
  }, { onConflict: "user_id,endpoint" });
  if (error) return { ok: false, reason: error.message };
  return { ok: true };
}

export async function unsubscribeFromPush(): Promise<{ ok: boolean; reason?: string }> {
  if (!("serviceWorker" in navigator)) return { ok: true };
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return { ok: true };
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    await supabase.from("push_subscriptions")
      .delete()
      .eq("user_id", session.user.id)
      .eq("endpoint", endpoint);
  }
  return { ok: true };
}
