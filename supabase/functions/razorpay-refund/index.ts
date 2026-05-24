// Owner-initiated refund. Verifies caller is cafe owner, calls Razorpay
// refund API, then updates the order via SECURITY DEFINER RPC.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const ALLOWED_ORIGINS = [
  "https://cafeboost.vercel.app",
  "https://cafeboost-staged.vercel.app",
  "http://localhost:5173",
  "http://localhost:8080",
];

function corsHeaders(origin: string | null) {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, baggage, sentry-trace",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });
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
    if (!user) return new Response(JSON.stringify({ error: "Not signed in" }), { status: 401, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    const { order_id, amount } = await req.json();
    if (!order_id) return new Response(JSON.stringify({ error: "order_id required" }), { status: 400, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: order } = await admin
      .from("orders").select("id, cafe_id, total_amount, razorpay_payment_id, payment_status").eq("id", order_id).single();
    if (!order) return new Response(JSON.stringify({ error: "Order not found" }), { status: 404, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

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
        return new Response(JSON.stringify({ error: "Not authorised" }), { status: 403, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
      }
    }

    if (!order.razorpay_payment_id) return new Response(JSON.stringify({ error: "No Razorpay payment to refund" }), { status: 400, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
    if (order.payment_status === "refunded") return new Response(JSON.stringify({ error: "Already refunded" }), { status: 409, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    // Validate refund amount doesn't exceed order total
    const requestedAmount = amount ?? Number(order.total_amount);
    if (requestedAmount > Number(order.total_amount)) {
      return new Response(JSON.stringify({ error: `Refund amount ₹${requestedAmount} exceeds order total ₹${order.total_amount}` }), { status: 400, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
    }
    const refundAmount = Math.round(requestedAmount * 100);
    const auth = btoa(`${KEY_ID}:${KEY_SECRET}`);
    const r = await fetch(`https://api.razorpay.com/v1/payments/${order.razorpay_payment_id}/refund`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount: refundAmount, notes: { cafe_order_id: order.id } }),
    });
    const j = await r.json();
    if (!r.ok) return new Response(JSON.stringify({ error: j?.error?.description || "Refund failed" }), { status: r.status, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    await admin.rpc("record_payment_refund", { _order_id: order.id, _refund_id: j.id, _amount: refundAmount / 100 });
    return new Response(JSON.stringify({ ok: true, refund_id: j.id }), { headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
  } catch (e) {
    console.error("razorpay-refund error:", e);
    return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
  }
});