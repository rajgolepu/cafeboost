// ═══════════════════════════════════════════════════════════════════════
// Edge Function: razorpay-subscription-webhook
//
// Purpose:
//   Receives Razorpay webhook events for subscription lifecycle:
//     - subscription.activated   -> mark cafe_subscription.status = 'active'
//     - subscription.charged     -> log billing event with amount
//     - subscription.completed   -> mark cafe_subscription.status = 'cancelled'
//                                    (subscription ran its natural course)
//     - subscription.cancelled   -> mark cafe_subscription.status = 'cancelled'
//     - subscription.halted      -> mark cafe_subscription.status = 'past_due'
//     - subscription.pending     -> log only (user hasn't completed mandate)
//
//   Validates HMAC SHA-256 signature with constant-time comparison.
//
// Idempotency (v2, closes P1.2):
//   INSERT-FIRST CLAIM. The billing_events row is inserted with ON CONFLICT
//   (razorpay_payment_id, event_type) DO NOTHING RETURNING id:
//     - Row returned  = first delivery of this payment event → run the
//       state machine. If the state machine then fails, the claim row is
//       DELETED (compensation) so Razorpay's retry processes fully — a
//       plain log-first without compensation would permanently swallow the
//       transition on a mid-flow DB error.
//     - No row        = Razorpay retry of an event we already processed →
//       return ok without touching cafe_subscriptions.
//   Events with no payment id (activated/halted/cancelled/completed) never
//   conflict (NULLs are distinct in the unique index) → they always
//   process. That's correct: lifecycle transitions are naturally
//   idempotent and must never be skipped on retry.
//
// Razorpay docs:
//   https://razorpay.com/docs/api/payments/webhooks/
//   https://razorpay.com/docs/payments/subscriptions/webhook-events/
//
// Setup:
//   In Razorpay Dashboard -> Settings -> Webhooks -> Add Webhook:
//     URL:  https://<your-supabase-project>.functions.supabase.co/razorpay-subscription-webhook
//     Secret: paste a strong random string into env RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET
//     Events: subscription.activated, subscription.charged, subscription.completed,
//             subscription.cancelled, subscription.halted, subscription.pending
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

async function hmacSha256Hex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  const secret = Deno.env.get("RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET");
  const sig = req.headers.get("x-razorpay-signature") ?? "";
  const body = await req.text();

  if (!secret) {
    console.error("[razorpay-subscription-webhook] RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET is not set");
    return new Response("server misconfigured", { status: 500 });
  }

  const expected = await hmacSha256Hex(secret, body);
  if (!timingSafeEqual(sig, expected)) {
    // Helpful diagnostic for future debug: shows lengths and prefixes only,
    // never the secret itself. Useful when this returns 401 again.
    console.warn("[razorpay-subscription-webhook] HMAC mismatch", {
      secret_length: secret.length,
      sig_received_length: sig.length,
      sig_expected_length: expected.length,
      sig_received_prefix: sig.slice(0, 8),
      sig_expected_prefix: expected.slice(0, 8),
      body_length: body.length,
    });
    return new Response("invalid signature", { status: 401 });
  }

  const evt = JSON.parse(body);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const sub = evt.payload?.subscription?.entity;
  const payment = evt.payload?.payment?.entity;
  const subId = sub?.id ?? payment?.subscription_id;

  try {
    // Find our cafe_subscription row by razorpay_subscription_id. This
    // lookup used to live outside the try block — a DB error here threw an
    // unhandled exception and Deno leaked the stack to the caller (2026-09
    // audit fix P1.2).
    let cafeSubId: string | null = null;
    let cafeId: string | null = null;
    if (subId) {
      const { data } = await admin
        .from("cafe_subscriptions")
        .select("id, cafe_id")
        .eq("razorpay_subscription_id", subId)
        .maybeSingle();
      if (data) { cafeSubId = data.id; cafeId = data.cafe_id; }
    }

    // ── Insert-first claim (idempotency gate) ──────────────────────────
    // ignoreDuplicates + select(): [row] when we claimed the event,
    // [] when a (payment_id, event_type) row already exists (Razorpay
    // retry). Non-payment events carry NULL payment_id and never conflict.
    const { data: claimed, error: claimError } = await admin
      .from("billing_events")
      .upsert({
        cafe_id: cafeId,
        subscription_id: cafeSubId,
        event_type: evt.event,
        amount_inr: payment?.amount ? Math.round(payment.amount / 100) : null,
        razorpay_payment_id: payment?.id ?? null,
        razorpay_subscription_id: subId ?? null,
        raw: evt,
      }, { onConflict: "razorpay_payment_id,event_type", ignoreDuplicates: true })
      .select("id");

    if (claimError) throw claimError;
    const isFirstDelivery = Array.isArray(claimed) && claimed.length > 0;

    if (isFirstDelivery) {
      try {
        switch (evt.event) {
          case "subscription.activated": {
            if (cafeSubId) {
              // Recover the chosen plan id from the Razorpay subscription's notes.
              // We stash it there in razorpay-create-subscription so the activation
              // can restore it to our DB without re-querying Razorpay.
              const internalPlanId = sub?.notes?.internal_plan_id ?? null;
              // Price lock (2026-09 audit P2.4): prefer the price the owner agreed
              // to at checkout time, stashed in notes at subscription creation.
              // Only fall back to the CURRENT plan price for legacy subscriptions
              // created before the notes field existed.
              const agreedPriceRaw = sub?.notes?.agreed_price_monthly_inr;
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

              await admin
                .from("cafe_subscriptions")
                .update({
                  status: "active",
                  plan_id: internalPlanId,
                  subscribed_price_monthly_inr: lockedPriceInr,
                  current_period_start: sub?.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
                  current_period_end:   sub?.current_end   ? new Date(sub.current_end * 1000).toISOString()   : null,
                  past_due_since: null,
                  cancelled_at: null,
                  razorpay_customer_id: sub?.customer_id ?? null,
                })
                .eq("id", cafeSubId);
            }
            break;
          }

          case "subscription.charged": {
            if (cafeSubId) {
              // Don't override the admin-locked terminal states. 'paused' is
              // an intentional super-admin pause; 'cancelled' is a terminal
              // state that Razorpay STILL reports as active/charged for the
              // final cycle. Excluding only 'paused' let a late or
              // out-of-order `subscription.charged` resurrect a cancelled
              // cafe to 'active' — permanently re-enabling order and
              // booking acceptance, because no later event would re-cancel
              // it. This mirrors razorpay-sync-subscription's `adminLocked`
              // rule exactly (the two are documented mirrors).
              await admin
                .from("cafe_subscriptions")
                .update({
                  status: "active",
                  past_due_since: null,
                  current_period_start: sub?.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
                  current_period_end:   sub?.current_end   ? new Date(sub.current_end * 1000).toISOString()   : null,
                })
                .eq("id", cafeSubId)
                .neq("status", "paused")
                .neq("status", "cancelled");
            }
            break;
          }

          case "subscription.halted": {
            if (cafeSubId) {
              await admin
                .from("cafe_subscriptions")
                .update({ status: "past_due", past_due_since: new Date().toISOString() })
                .eq("id", cafeSubId);
            }
            break;
          }

          case "subscription.pending": {
            console.log("[razorpay-subscription-webhook] subscription.pending — no status change", { subId, cafeSubId });
            break;
          }

          case "subscription.completed":
          case "subscription.cancelled": {
            if (cafeSubId) {
              await admin
                .from("cafe_subscriptions")
                .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
                .eq("id", cafeSubId);
            }
            break;
          }
        }
      } catch (stateErr) {
        // Compensation: the claim row must not survive a failed first
        // delivery, or Razorpay's retry would see it as a duplicate and
        // skip the state machine — permanently losing the transition.
        await Promise.resolve(admin.from("billing_events").delete().eq("id", claimed![0].id))
          .catch((e: unknown) => console.error("billing_events compensation delete failed:", e));
        throw stateErr;
      }
    }

    return new Response("ok");
  } catch (e) {
    // Log details server-side only; return a generic body so the caller
    // (and anyone probing the endpoint) never sees DB/driver internals.
    console.error("subscription webhook error", e);
    return new Response("webhook processing failed", { status: 500 });
  }
});
