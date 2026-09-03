// Owner-initiated refund. Verifies caller is cafe owner, calls Razorpay
// refund API, then updates the order via SECURITY DEFINER RPC.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isUuid } from "../_shared/http.ts";

function cors(origin: string | null) {
  return corsHeaders(origin);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req.headers.get("origin")) });
  try {
    const KEY_ID = Deno.env.get("RAZORPAY_KEY_ID")!;
    const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET")!;
    if (!KEY_ID || !KEY_SECRET) throw new Error("Razorpay keys not configured");
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "Not signed in" }, 401, req.headers.get("origin"));

    const body = await req.json().catch(() => ({}));
    const { order_id, amount } = body ?? {};
    if (!isUuid(order_id)) return json({ error: "order_id required" }, 400, req.headers.get("origin"));

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: order } = await admin
      .from("orders").select("id, cafe_id, total_amount, refunded_amount, razorpay_payment_id, payment_status").eq("id", order_id).single();
    if (!order) return json({ error: "Order not found" }, 404, req.headers.get("origin"));

    // Verify caller is owner or staff with refund permission
    const { data: cafe } = await admin.from("cafes").select("owner_user_id").eq("id", order.cafe_id).single();
    const isOwner = cafe?.owner_user_id === user.id;
    if (!isOwner) {
      // Check if caller is staff with refund/manager role
      const { data: staff } = await admin
        .from("cafe_staff")
        .select("role")
        .eq("cafe_id", order.cafe_id)
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();
      const allowedRoles = ["manager", "owner"];
      if (!staff || !allowedRoles.includes(staff.role)) {
        return json({ error: "Not authorised" }, 403, req.headers.get("origin"));
      }
    }

    if (!order.razorpay_payment_id) return json({ error: "No Razorpay payment to refund" }, 400, req.headers.get("origin"));
    if (order.payment_status === "refunded") return json({ error: "Already refunded" }, 409, req.headers.get("origin"));

    // Refund amount: defaults to the remaining un-refunded balance. Reject
    // non-numeric / zero / negative amounts — NaN used to fall through and
    // trigger a full refund at Razorpay.
    const totalInr = Number(order.total_amount);
    const alreadyRefundedInr = Number(order.refunded_amount ?? 0);
    let requestedAmount: number;
    if (amount === undefined || amount === null) {
      requestedAmount = totalInr - alreadyRefundedInr;
    } else {
      if (typeof amount !== "number" || !Number.isFinite(amount)) {
        return json({ error: "amount must be a number" }, 400, req.headers.get("origin"));
      }
      requestedAmount = amount;
    }
    if (requestedAmount <= 0) return json({ error: "Nothing left to refund on this order" }, 400, req.headers.get("origin"));
    // Cumulative cap: this refund plus all prior refunds must not exceed the total.
    if (alreadyRefundedInr + requestedAmount > totalInr + 0.01) {
      return json({ error: `Refund total ₹${(alreadyRefundedInr + requestedAmount).toFixed(2)} would exceed order total ₹${totalInr}` }, 400, req.headers.get("origin"));
    }
    const refundAmount = Math.round(requestedAmount * 100);
    const auth = btoa(`${KEY_ID}:${KEY_SECRET}`);
    const r = await fetch(`https://api.razorpay.com/v1/payments/${order.razorpay_payment_id}/refund`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount: refundAmount, notes: { cafe_order_id: order.id } }),
    });
    const j = await r.json();
    if (!r.ok) return json({ error: j?.error?.description || "Refund failed" }, r.status, req.headers.get("origin"));

    await admin.rpc("record_payment_refund", { _order_id: order.id, _refund_id: j.id, _amount: refundAmount / 100 });
    return json({ ok: true, refund_id: j.id }, 200, req.headers.get("origin"));
  } catch (e) {
    console.error("razorpay-refund error:", e);
    return json({ error: "Internal server error" }, 500, req.headers.get("origin"));
  }
});