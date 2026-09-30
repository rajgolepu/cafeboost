// Creates a Razorpay order for a given cafe order. Returns the Razorpay
// order id + key id for the client to launch checkout.
//
// v2.1: keys resolve PER-CAFE ONLY — the cafe owner's own configured
// account. There is NO platform fallback for food money (2026-09-10): a
// cafe without a configured account does not offer online payment at all,
// and this function returns 409 if called anyway. SaaS subscriptions remain
// platform-billed (separate function).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isUuid, timeoutSignal } from "../_shared/http.ts";
import { keysForCafe, rzpAuthHeader, NO_CAFE_ACCOUNT } from "../_shared/razorpayKeys.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return new Response(JSON.stringify({ error: "Not signed in" }), { status: 401, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    const body = await req.json().catch(() => null);
    const { order_id } = body ?? {};
    if (!isUuid(order_id)) {
      return json({ error: "order_id required" }, 400, req.headers.get("origin"));
    }

    // Verify the caller owns this order (RLS will allow read)
    const { data: order, error: oerr } = await supabase
      .from("orders")
      .select("id, cafe_id, total_amount, payment_status, status, customer_user_id, razorpay_order_id")
      .eq("id", order_id)
      .single();
    if (oerr || !order) {
      return json({ error: "Order not found or not yours" }, 404, req.headers.get("origin"));
    }
    // 2026-09-28 P0 fix. The old check was `=== "paid"` only, so a FULLY
    // REFUNDED order ('refunded') sailed through: the code below then
    // returned the STALE razorpay_order_id from the first purchase, handing
    // the customer a live checkout for money they had already been given
    // back. record_payment_capture would then walk the order back to 'paid'
    // and the refund vanished from the order's face. Reproduced live against
    // the deployed function (HTTP 200 on a fully-refunded order).
    //
    // Every settled state must refuse, and so must any closed order —
    // 'partially_refunded' and 'refunded' both mean money already left.
    if (order.payment_status === "paid" ||
        order.payment_status === "partially_refunded" ||
        order.payment_status === "refunded") {
      return json({ error: "Order already settled" }, 409, req.headers.get("origin"));
    }
    if (order.status === "cancelled" || order.status === "completed") {
      return json({ error: "Order is closed" }, 409, req.headers.get("origin"));
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const keys = await keysForCafe(admin, order.cafe_id);
    // No per-cafe account → no online payment for this cafe's food money.
    // The UI hides the option; this is the server-side gate (defense in depth).
    if (!keys) {
      return json({ error: NO_CAFE_ACCOUNT }, 409, req.headers.get("origin"));
    }

    // If we already have a razorpay order id, reuse it (strip internal fields from response)
    if (order.razorpay_order_id) {
      const { customer_user_id: _, ...safeOrder } = order;
      return new Response(JSON.stringify({ key_id: keys.keyId, razorpay_order_id: order.razorpay_order_id, amount: Math.round(Number(order.total_amount) * 100), order: safeOrder }), { headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
    }

    const amountPaise = Math.round(Number(order.total_amount) * 100);
    const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: rzpAuthHeader(keys), "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: order.id.slice(0, 40),
        notes: { cafe_order_id: order.id, cafe_id: order.cafe_id },
      }),
      signal: timeoutSignal(10_000),
    });
    const rzpJson = await rzpRes.json();
    if (!rzpRes.ok) throw new Error(rzpJson?.error?.description || "Razorpay error");

    // Save razorpay_order_id back via service role (RLS would block update on most fields)
    await admin.from("orders").update({ razorpay_order_id: rzpJson.id }).eq("id", order.id);
    await admin.from("payment_attempts").insert({
      order_id: order.id, cafe_id: order.cafe_id, event: "order.created",
      razorpay_order_id: rzpJson.id, amount: Number(order.total_amount), status: rzpJson.status, raw: rzpJson,
    });

    const { customer_user_id: _, ...safeOrder } = order;
    return new Response(JSON.stringify({ key_id: keys.keyId, razorpay_order_id: rzpJson.id, amount: amountPaise, order: safeOrder }), {
      headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("razorpay-create-order error:", e);
    // Never echo internal/DB/Razorpay error text to the client.
    return json({ error: "Could not create payment order" }, 500, req.headers.get("origin"));
  }
});
