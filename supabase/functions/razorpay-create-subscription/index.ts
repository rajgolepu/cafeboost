// ═══════════════════════════════════════════════════════════════════════
// Edge Function: razorpay-create-subscription
//
// Purpose:
//   Called by an owner from /owner/billing when they pick a plan.
//   1. Authenticates the caller (must be the cafe owner).
//   2. Ensures the chosen plan has a `razorpay_plan_id` in our DB; if not,
//      creates one in Razorpay and stores it.
//   3. Creates a Razorpay subscription bound to that plan.
//   4. Saves `razorpay_subscription_id` on `cafe_subscriptions`.
//   5. Returns a `short_url` the client redirects the owner to so they can
//      complete the mandate setup (UPI Autopay / e-mandate).
//
// Razorpay docs reference:
//   https://razorpay.com/docs/api/payments/subscriptions/
//
// Webhook completion is handled in razorpay-subscription-webhook.
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isUuid, timeoutSignal } from "../_shared/http.ts";

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });

  try {
    const KEY_ID = Deno.env.get("RAZORPAY_KEY_ID")!;
    const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET")!;
    if (!KEY_ID || !KEY_SECRET) throw new Error("Razorpay keys not configured");
    const auth = btoa(`${KEY_ID}:${KEY_SECRET}`);

    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) {
      return json({ error: "Not signed in" }, 401, origin);
    }

    const body = await req.json().catch(() => null);
    const { plan_id } = body ?? {};
    if (!isUuid(plan_id)) return json({ error: "plan_id required" }, 400, origin);
    const billingPeriod = body?.billing_period === "yearly" ? "yearly" : "monthly";

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Verify caller owns a cafe
    const { data: cafe } = await admin
      .from("cafes")
      .select("id, name, owner_user_id")
      .eq("owner_user_id", user.id)
      .maybeSingle();
    if (!cafe) return json({ error: "No cafe found for this user" }, 404, origin);

    // Look up the plan (must be active)
    const { data: plan } = await admin
      .from("subscription_plans")
      .select("id, code, name, price_monthly_inr, price_yearly_inr, razorpay_plan_id, razorpay_yearly_plan_id")
      .eq("id", plan_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!plan) return json({ error: "Plan not found or inactive" }, 404, origin);
    if (billingPeriod === "yearly" && !plan.price_yearly_inr) {
      return json({ error: "Yearly billing not available for this plan" }, 400, origin);
    }

    const periodAmountInr = billingPeriod === "yearly" ? plan.price_yearly_inr : plan.price_monthly_inr;

    // Lazily create a Razorpay plan per billing period if we don't have one yet.
    let razorpayPlanId = billingPeriod === "yearly" ? plan.razorpay_yearly_plan_id : plan.razorpay_plan_id;
    if (!razorpayPlanId) {
      const planRes = await fetch("https://api.razorpay.com/v1/plans", {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          period: billingPeriod,
          interval: 1,
          item: {
            name: `CafeBoost ${plan.name}${billingPeriod === "yearly" ? " (Yearly)" : ""}`,
            amount: periodAmountInr * 100, // paise
            currency: "INR",
            description: `${plan.name} plan for cafes — billed ${billingPeriod}`,
          },
          notes: { plan_code: plan.code, internal_plan_id: plan.id, billing_period: billingPeriod },
        }),
        signal: timeoutSignal(10_000),
      });
      const planJson = await planRes.json();
      if (!planRes.ok) throw new Error(planJson?.error?.description ?? "Failed to create Razorpay plan");
      razorpayPlanId = planJson.id;
      const mintCol = billingPeriod === "yearly" ? "razorpay_yearly_plan_id" : "razorpay_plan_id";
      await admin.from("subscription_plans").update({ [mintCol]: razorpayPlanId }).eq("id", plan.id);
    }

    // Idempotency: if this cafe already has an un-expired Razorpay
    // subscription for this same plan AND billing period pending at
    // Razorpay, hand back its checkout URL instead of minting another
    // orphaned subscription.
    const { data: existingSub } = await admin
      .from("cafe_subscriptions")
      .select("razorpay_subscription_id, status")
      .eq("cafe_id", cafe.id)
      .maybeSingle();
    if (existingSub?.razorpay_subscription_id) {
      const checkRes = await fetch(
        `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(existingSub.razorpay_subscription_id)}`,
        { headers: { Authorization: `Basic ${auth}` }, signal: timeoutSignal(10_000) },
      );
      if (checkRes.ok) {
        const existing = await checkRes.json();
        if (
          existing.id &&
          existing.notes?.internal_plan_id === plan.id &&
          (existing.notes?.billing_period ?? "monthly") === billingPeriod &&
          ["created", "authenticated", "pending", "active"].includes(existing.status)
        ) {
          return json(
            { subscription_id: existing.id, short_url: existing.short_url, status: existing.status, reused: true },
            200,
            origin,
          );
        }
        // Different plan or period on a live mandate — cancel the old one so
        // the owner is never double-billed by a mandate they just replaced.
        if (existing.id && ["created", "authenticated", "pending", "active"].includes(existing.status)) {
          await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(existing.id)}/cancel`, {
            method: "POST",
            headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
            body: JSON.stringify({ cancel_at_cycle_end: 0 }),
            signal: timeoutSignal(10_000),
          }).catch(() => null); // a failed cancel must not block the new mandate; ops can cancel manually
          await admin.from("billing_events").insert({
            cafe_id: cafe.id,
            event_type: "subscription.superseded",
            razorpay_subscription_id: existing.id,
            raw: { reason: "plan_or_period_switch", new_plan_id: plan.id, billing_period: billingPeriod },
          });
        }
      }
      // else: stale/unknown subscription at Razorpay — fall through and create a fresh one.
    }

    // Create the subscription
    const subRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        plan_id: razorpayPlanId,
        total_count: billingPeriod === "yearly" ? 5 : 12, // Razorpay renews via the customer's saved mandate
        customer_notify: 1,
        notes: {
          cafe_id: cafe.id,
          internal_plan_id: plan.id,
          billing_period: billingPeriod,
          agreed_price_inr: periodAmountInr,
        },
      }),
      signal: timeoutSignal(10_000),
    });
    const subJson = await subRes.json();
    if (!subRes.ok) throw new Error(subJson?.error?.description ?? "Failed to create subscription");

    // Persist the razorpay_subscription_id but NOT plan_id. The plan_id
    // only becomes "the current plan" once Razorpay's webhook confirms
    // activation (subscription.activated handler in razorpay-subscription-
    // webhook). If the owner picks a plan and abandons checkout, status
    // stays "trialing" and plan_id stays whatever it was before — instead
    // of showing the abandoned plan as the current one. The chosen plan id
    // is preserved in the Razorpay subscription's `notes.internal_plan_id`
    // and gets restored to our DB when the webhook fires.
    await admin
      .from("cafe_subscriptions")
      .update({
        razorpay_subscription_id: subJson.id,
      })
      .eq("cafe_id", cafe.id);

    // Audit
    await admin.from("billing_events").insert({
      cafe_id: cafe.id,
      event_type: "subscription.created",
      razorpay_subscription_id: subJson.id,
      raw: subJson,
    });

    return json(
      { subscription_id: subJson.id, short_url: subJson.short_url, status: subJson.status },
      200,
      origin,
    );
  } catch (e) {
    console.error("razorpay-create-subscription error:", e);
    return json({ error: "Could not create subscription" }, 500, req.headers.get("origin"));
  }
});
