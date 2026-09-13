// ═══════════════════════════════════════════════════════════════════════
// Edge Function: send-push
//
// Sends a Web Push notification to one user (all their subscribed devices)
// or one cafe (all owners + active staff who've opted in).
//
// Auth model:
//   - Customer self-trigger? NO. Customers don't send pushes to themselves.
//   - Owner triggering pushes for their cafe? Allowed if they're the cafe
//     owner (RLS-checked).
//   - Server-side triggers (DB triggers, other edge functions): use service
//     role and pass `_internal=true` in body to bypass auth checks.
//
// Body (JSON):
//   {
//     "audience": "user" | "cafe",
//     "user_id": "<uuid>",        // when audience=user
//     "cafe_id": "<uuid>",        // when audience=cafe
//     "title": "...",
//     "body": "...",
//     "url": "/app/orders/...",   // optional, click destination
//     "_internal": true           // optional, only for service-role callers
//   }
//
// VAPID setup:
//   Set these env secrets on Supabase Edge Functions:
//     VAPID_PUBLIC_KEY  (uncompressed P-256 public key, base64url)
//     VAPID_PRIVATE_KEY (P-256 private scalar, base64url)
//     VAPID_SUBJECT     (mailto: or https: contact for Apple/Google/Mozilla)
//
//   Generate with: npx web-push generate-vapid-keys --json
// ═══════════════════════════════════════════════════════════════════════

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import webpush from "npm:web-push@3.6.7";
import { corsHeaders } from "../_shared/http.ts";

// Browser callers (owner dashboard) must come from the allowlist; pg_net
// DB triggers and edge functions are server-to-server (no Origin header),
// so CORS never applies to them — the allowlist is safe for them.
const cors = (origin: string | null) => ({
  ...corsHeaders(origin),
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-push-secret, baggage, sentry-trace",
});

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

/**
 * Coalescing topic for web-push. The RFC/impl constrains the value to
 * URL-safe base64, max 32 chars — route strings ('/app/orders/abc') contain
 * '/' and FAIL validation (sendNotification throws, nothing is delivered).
 * Hash the url down to a deterministic 24-char safe key instead.
 */
function topicFor(seed: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h1 ^= seed.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return "cb" + h1.toString(36).padStart(7, "0") +
    (seed.length % 1296).toString(36).padStart(4, "0");
}

interface Body {
  audience: "user" | "cafe";
  user_id?: string;
  cafe_id?: string;
  title: string;
  body: string;
  url?: string;
  _internal?: boolean;
}

interface PushSub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req.headers.get("origin")) });
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  try {
    const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY");
    const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY");
    const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:hello@cafeboost.app";
    if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
      return new Response(JSON.stringify({ error: "VAPID keys not configured" }), {
        status: 500, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
      });
    }
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

    const payload = (await req.json()) as Body;
    if (!payload?.audience || !payload?.title) {
      return new Response(JSON.stringify({ error: "audience and title are required" }), {
        status: 400, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
      });
    }

    // Service-role-only path for internal triggers (DB triggers, other edge
    // functions). Identified by _internal=true in body and either:
    // 1. Authorization header carrying the service role key, OR
    // 2. X-Push-Secret header matching the PUSH_INTERNAL_SECRET env var
    //
    // v2: NO default to the service-role key. The old default meant anyone
    // who ever saw the (shared) SR key — including every pg_net trigger
    // config — could invoke pushes directly; an unset secret now means the
    // X-Push-Secret path is DISABLED (Bearer-SR still works).
    const authHeader = req.headers.get("Authorization") ?? "";
    const pushSecret = req.headers.get("X-Push-Secret") ?? "";
    const SR_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const PUSH_SECRET = Deno.env.get("PUSH_INTERNAL_SECRET") ?? "";
    const isInternal = payload._internal === true && (
      (SR_KEY.length > 0 && timingSafeEqual(authHeader, `Bearer ${SR_KEY}`)) ||
      (pushSecret.length > 0 && PUSH_SECRET.length > 0 && timingSafeEqual(pushSecret, PUSH_SECRET))
    );

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, SR_KEY);

    // Authorization. Internal callers skip; otherwise the caller must be the
    // cafe owner (when audience=cafe) or be sending to themselves
    // (audience=user with user_id=auth.uid()).
    if (!isInternal) {
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) {
        return new Response(JSON.stringify({ error: "Not signed in" }), {
          status: 401, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
        });
      }

      if (payload.audience === "cafe") {
        if (!payload.cafe_id) throw new Error("cafe_id required for audience=cafe");
        const { data: cafe } = await admin
          .from("cafes").select("owner_user_id").eq("id", payload.cafe_id).maybeSingle();
        if (!cafe || cafe.owner_user_id !== user.id) {
          return new Response(JSON.stringify({ error: "Not authorised for that cafe" }), {
            status: 403, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
          });
        }
      } else if (payload.audience === "user") {
        if (payload.user_id !== user.id) {
          return new Response(JSON.stringify({ error: "Can only send to yourself" }), {
            status: 403, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
          });
        }
      }
    }

    // Resolve audience to a list of subscriptions
    const subs = await resolveSubscriptions(admin, payload);

    if (subs.length === 0) {
      return new Response(JSON.stringify({ delivered: 0, reason: "no subscribers" }), {
        status: 200, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
      });
    }

    const message = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url ?? "/",
      // Coalesce repeats about the same destination (order status churn) —
      // the SW uses this as the notification tag.
      tag: payload.url ?? payload.title,
      ts: Date.now(),
    });

    const results = await Promise.allSettled(
      subs.map((s) => webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        message,
        {
          TTL: 60 * 60 * 24, // 24h
          // high urgency: Android Doze / iOS delivery priority. Order and
          // booking alerts are time-sensitive — 'normal' urgency lets the
          // OS defer them to a maintenance window, which users read as
          // "push is unreliable".
          urgency: "high",
          // Topic lets the device coalesce repeats. web-push validates it
          // as URL-safe base64 ≤32 chars — a route like '/app/orders/123'
          // (the '/'!) FAILS that check and throws, so hash the url down
          // to a safe fixed-length key instead of passing it through.
          topic: topicFor(payload.url ?? payload.title),
        },
      ))
    );

    let delivered = 0;
    const goneIds: string[] = [];

    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (r.status === "fulfilled") {
        delivered++;
      } else {
        const err = r.reason as { statusCode?: number; message?: string };
        // 404/410 means the subscription is gone (browser cleared, app
        // uninstalled, etc). Drop it.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          goneIds.push(subs[i].id);
        } else {
          console.warn("[send-push] delivery failed", {
            sub_id: subs[i].id,
            statusCode: err?.statusCode,
            message: err?.message,
          });
        }
      }
    }

    if (goneIds.length > 0) {
      await admin.from("push_subscriptions").delete().in("id", goneIds);
    }

    // Update last_used_at on successful deliveries
    const okIds = subs
      .filter((_, i) => results[i].status === "fulfilled")
      .map((s) => s.id);
    if (okIds.length > 0) {
      await admin.from("push_subscriptions")
        .update({ last_used_at: new Date().toISOString() })
        .in("id", okIds);
    }

    return new Response(JSON.stringify({
      attempted: subs.length,
      delivered,
      pruned_gone: goneIds.length,
    }), { status: 200, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" } });
  } catch (e) {
    console.error("[send-push] error", e);
    return new Response(JSON.stringify({ error: "Could not send notification" }), {
      status: 400, headers: { ...cors(req.headers.get("origin")), "Content-Type": "application/json" },
    });
  }
});

async function resolveSubscriptions(admin: ReturnType<typeof createClient>, p: Body): Promise<PushSub[]> {
  if (p.audience === "user") {
    if (!p.user_id) throw new Error("user_id required for audience=user");
    // Defence in depth: a malformed id must never reach the query. In
    // postgrest-js an `undefined` filter value can be dropped, which would
    // turn ".eq(user_id)" into "match every subscription" — a broadcast
    // where a single-user notification was intended. Validate the shape
    // before it can get that far.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.user_id)) {
      throw new Error("user_id must be a uuid");
    }
    const { data } = await admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", p.user_id);
    return (data ?? []) as PushSub[];
  }

  if (p.audience === "cafe") {
    if (!p.cafe_id) throw new Error("cafe_id required for audience=cafe");
    // Cafe audience = the owner, plus the staff who are actually working.
    //
    // BUG FIXED 2026-09-12 (owner report: "you are sending to everyone
    // instead of the targeted user"): this used to notify EVERY active staff
    // row, so off-duty staff were pinged for orders they could not act on —
    // on a cafe where several accounts share a phone that read as a blast to
    // the whole team. Cafe alerts now follow the same on-duty predicate the
    // order workflow already uses (`is_on_shift`, which also excludes people
    // on a break).
    //
    // Safety valve: if nobody is on shift, fall back to all active staff.
    // A cafe that does not use clock-in must still receive its orders —
    // silence is worse than an extra ping.
    const [{ data: cafe }, { data: staff }, { data: openShifts }, { data: everShifted }] = await Promise.all([
      admin.from("cafes").select("owner_user_id").eq("id", p.cafe_id).maybeSingle(),
      admin.from("cafe_staff").select("user_id").eq("cafe_id", p.cafe_id).eq("status", "active"),
      admin.from("staff_shifts").select("user_id").eq("cafe_id", p.cafe_id).is("clock_out_at", null),
      admin.from("staff_shifts").select("id").eq("cafe_id", p.cafe_id).limit(1),
    ]);

    const staffIds = (staff ?? []).map((s: { user_id: string }) => s.user_id);
    const onShift = new Set((openShifts ?? []).map((s: { user_id: string }) => s.user_id));
    const onDuty = staffIds.filter((id) => onShift.has(id));

    // Does this cafe use clock-in at all? If it has shift history, "nobody is
    // on shift right now" is a real signal — the owner (who was already added
    // below) is the right recipient and we must NOT wake off-duty staff.
    // Only a cafe with no shift history whatsoever falls back to all active
    // staff, because there is no clock-in signal to trust.
    const usesShifts = (everShifted ?? []).length > 0;
    const staffRecipients = usesShifts ? onDuty : staffIds;

    const userIds = new Set<string>();
    if (cafe?.owner_user_id) userIds.add(cafe.owner_user_id);
    staffRecipients.forEach((id) => userIds.add(id));

    if (userIds.size === 0) return [];
    const { data } = await admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .in("user_id", Array.from(userIds));
    return (data ?? []) as PushSub[];
  }

  throw new Error(`unknown audience: ${p.audience}`);
}
