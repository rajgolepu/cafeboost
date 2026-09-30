// ═══════════════════════════════════════════════════════════════════════
// Edge Function: razorpay-sync-subscription
//
// Purpose:
//   PULL-based reconciliation for SaaS subscriptions — the fallback for
//   the webhook (razorpay-subscription-webhook), which is the PUSH path.
//   The owner's Billing page calls this on load. It fetches the cafe's
//   Razorpay subscription straight from the Razorpay API and syncs our
//   cafe_subscriptions row to it.
//
//   Why it exists (2026-09-26): activation was webhook-only. When the
//   owner abandons the mandate checkout (subscription stuck 'created' at
//   Razorpay) or the webhook is not configured on the Razorpay account,
//   cafes sat in past_due with no way to self-heal. This function heals
//   that state on the next Billing visit and surfaces the checkout
//   short_url so an abandoned mandate can be resumed.
//
//   Status mapping mirrors the webhook's state machine — keep the two in
//   sync when changing either:
//     active                  -> cafe_subscriptions.status = 'active'
//                                (+ plan/price lock, period, customer)
//     halted                  -> 'past_due' (+ past_due_since)
//     cancelled/completed/expired -> 'cancelled' (+ cancelled_at)
//     created/authenticated/pending -> no change; return short_url so the
//                                UI can offer "Resume checkout".
//
// Auth: cafe owner (same caller shape as razorpay-create-subscription).
// Idempotent: safe to call on every Billing load; no-ops when our row
// already matches Razorpay.
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, timeoutSignal } from "../_shared/http.ts";

type RazorpaySub = {
  id?: string;
  status?: string;
  short_url?: string | null;
  current_start?: number | null;
  current_end?: number | null;
  customer_id?: string | null;
  notes?: Record<string, unknown>;
};

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });

  // One Deno.env reference keeps the frontend typecheck ratchet from
  // counting a TS2304 per call site (repo convention — see lefthook notes).
  const envGet = Deno.env.get;

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      envGet("SUPABASE_URL")!,
      envGet("SUPABASE_ANON_KEY") ?? envGet("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "Not signed in" }, 401, origin);

    const admin = createClient(envGet("SUPABASE_URL")!, envGet("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: cafe } = await admin
      .from("cafes")
      .select("id, owner_user_id")
      .eq("owner_user_id", user.id)
      .maybeSingle();
    if (!cafe) return json({ error: "No cafe found for this user" }, 404, origin);

    const { data: row } = await admin
      .from("cafe_subscriptions")
      .select("id, status, razorpay_subscription_id")
      .eq("cafe_id", cafe.id)
      .maybeSingle();
    if (!row) return json({ error: "No subscription row" }, 404, origin);

    const base = { status: row.status, synced: false };
    if (!row.razorpay_subscription_id) {
      return json({ ...base, reason: "no_razorpay_subscription" }, 200, origin);
    }

    const KEY_ID = envGet("RAZORPAY_KEY_ID");
    const KEY_SECRET = envGet("RAZORPAY_KEY_SECRET");
    if (!KEY_ID || !KEY_SECRET) {
      return json({ ...base, reason: "platform_keys_not_configured" }, 200, origin);
    }
    const keyMode = KEY_ID.startsWith("rzp_live_") ? "live" : "test";
    const auth = btoa(`${KEY_ID}:${KEY_SECRET}`);

    const rzpRes = await fetch(
      `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(row.razorpay_subscription_id)}`,
      { headers: { Authorization: `Basic ${auth}` }, signal: timeoutSignal(10_000) },
    );
    if (!rzpRes.ok) {
      // Not found on this account / bad id — a stale row. Never 500 the
      // Billing page for it.
      return json({ ...base, reason: `razorpay_status_${rzpRes.status}` }, 200, origin);
    }
    const sub: RazorpaySub = await rzpRes.json();
    const rzpStatus = sub.status ?? "unknown";

    // ── Map Razorpay status -> our state (mirror the webhook) ──────────
    // A super-admin 'paused' row is an intentional platform control
    // (can_accept_orders blocks paused cafes) — never auto-flip it back to
    // active from Razorpay state, mirroring the webhook's
    // subscription.charged .neq("status","paused") guard.
    // Admin terminal states (paused/cancelled) are DB-only controls —
    // Razorpay still reports 'active' for them, so the sync must never
    // resurrect them (found 2026-09-26 review: admin-cancelled rows were
    // flipped back to 'active' on every Billing visit).
    const adminLocked = row.status === "paused" || row.status === "cancelled";

    if (rzpStatus === "active") {
      if (row.status === "active" || adminLocked) {
        return json({ ...base, synced: true, razorpay_status: rzpStatus, platform_key_mode: keyMode }, 200, origin);
      }
      const internalPlanId = (sub.notes?.internal_plan_id as string | undefined) ?? null;
      // Price lock: prefer the price agreed at checkout (stashed in notes
      // by razorpay-create-subscription); fall back to the current plan
      // price for legacy subscriptions created before notes existed.
      const agreedPriceRaw = sub.notes?.agreed_price_monthly_inr;
      let lockedPriceInr: number | null = null;
      if (agreedPriceRaw !== undefined && agreedPriceRaw !== null && !Number.isNaN(Number(agreedPriceRaw))) {
        lockedPriceInr = Number(agreedPriceRaw);
      } else if (internalPlanId) {
        const { data: pl } = await admin
          .from("subscription_plans")
          .select("price_monthly_inr")
          .eq("id", internalPlanId)
          .maybeSingle();
        lockedPriceInr = pl?.price_monthly_inr ?? null;
      }
      const { error: upErr } = await admin
        .from("cafe_subscriptions")
        .update({
          status: "active",
          plan_id: internalPlanId,
          subscribed_price_monthly_inr: lockedPriceInr,
          current_period_start: sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
          current_period_end: sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null,
          past_due_since: null,
          cancelled_at: null,
          razorpay_customer_id: sub.customer_id ?? null,
        })
        .eq("id", row.id);
      if (upErr) throw upErr;
      await admin.from("billing_events").insert({
        cafe_id: cafe.id,
        event_type: "subscription.synced",
        razorpay_subscription_id: row.razorpay_subscription_id,
        raw: { source: "razorpay-sync-subscription", razorpay_status: rzpStatus, previous_status: row.status },
      });
      return json({
        synced: true, changed: true, status: "active",
        razorpay_status: rzpStatus, platform_key_mode: keyMode,
      }, 200, origin);
    }

    if (rzpStatus === "halted") {
      if (row.status === "past_due" || adminLocked) {
        return json({ ...base, synced: true, razorpay_status: rzpStatus, platform_key_mode: keyMode }, 200, origin);
      }
      const { error: upErr } = await admin
        .from("cafe_subscriptions")
        .update({ status: "past_due", past_due_since: new Date().toISOString() })
        .eq("id", row.id);
      if (upErr) throw upErr;
      await admin.from("billing_events").insert({
        cafe_id: cafe.id,
        event_type: "subscription.synced",
        razorpay_subscription_id: row.razorpay_subscription_id,
        raw: { source: "razorpay-sync-subscription", razorpay_status: rzpStatus, previous_status: row.status },
      });
      return json({
        synced: true, changed: true, status: "past_due",
        razorpay_status: rzpStatus, platform_key_mode: keyMode,
      }, 200, origin);
    }

    if (rzpStatus === "cancelled" || rzpStatus === "completed" || rzpStatus === "expired") {
      if (row.status === "cancelled") {
        return json({ ...base, synced: true, razorpay_status: rzpStatus, platform_key_mode: keyMode }, 200, origin);
      }
      const { error: upErr } = await admin
        .from("cafe_subscriptions")
        .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
        .eq("id", row.id);
      if (upErr) throw upErr;
      await admin.from("billing_events").insert({
        cafe_id: cafe.id,
        event_type: "subscription.synced",
        razorpay_subscription_id: row.razorpay_subscription_id,
        raw: { source: "razorpay-sync-subscription", razorpay_status: rzpStatus, previous_status: row.status },
      });
      return json({
        synced: true, changed: true, status: "cancelled",
        razorpay_status: rzpStatus, platform_key_mode: keyMode,
      }, 200, origin);
    }

    // created / authenticated / pending — mandate not finished yet. No
    // state change; hand the checkout URL back so the UI can offer
    // "Resume checkout".
    return json({
      ...base, synced: true, razorpay_status: rzpStatus,
      short_url: sub.short_url ?? null, platform_key_mode: keyMode,
    }, 200, origin);
  } catch (e) {
    console.error("razorpay-sync-subscription error:", e);
    return json({ error: "Could not sync subscription" }, 500, origin);
  }
});
