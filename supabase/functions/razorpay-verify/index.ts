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
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });
  try {
    const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET")!;
    if (!KEY_SECRET) throw new Error("Razorpay keys not configured");

    // Authenticate the caller
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return new Response(JSON.stringify({ error: "Not signed in" }), { status: 401, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, order_id } = await req.json();
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !order_id) {
      throw new Error("Missing parameters");
    }

    // Verify signature
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expected = await hmacSha256Hex(KEY_SECRET, body);
    if (!timingSafeEqual(razorpay_signature, expected)) {
      return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Fetch order to get the actual amount and verify ownership
    const { data: order } = await admin
      .from("orders")
      .select("id, cafe_id, total_amount, customer_user_id")
      .eq("id", order_id)
      .single();
    if (!order) return new Response(JSON.stringify({ error: "Order not found" }), { status: 404, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
    if (order.customer_user_id !== user.id) return new Response(JSON.stringify({ error: "Not authorised" }), { status: 403, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });

    // Mark as paid — pass actual amount in paise so RPC can validate
    const { error: rpcErr } = await admin.rpc("record_payment_capture", {
      _order_id: order_id,
      _method: null, // Let Razorpay determine the actual method
      _rzp_order_id: razorpay_order_id,
      _rzp_payment_id: razorpay_payment_id,
      _rzp_signature: razorpay_signature,
      _paid_amount_paise: Math.round(Number(order.total_amount) * 100),
    });
    
    if (rpcErr) {
      console.error("record_payment_capture failed:", rpcErr);
      // We don't throw immediately, it might be already paid by webhook
      if (!rpcErr.message.includes("already paid")) {
         throw new Error(`record_payment_capture failed: ${rpcErr.message}`);
      }
    }

    // Auto-accept the order
    await admin.from("orders").update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
    }).eq("id", order_id).eq("status", "placed");

    // Also write a log
    const { data: ord } = await admin.from("orders").select("cafe_id").eq("id", order_id).single();
    if (ord) {
      await admin.from("payment_attempts").insert({
        order_id: order_id, cafe_id: ord.cafe_id, event: "client.verify",
        razorpay_order_id, razorpay_payment_id, status: "captured", raw: { verified_by: "edge_function" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("razorpay-verify error:", e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: { ...corsHeaders(req.headers.get("origin")), "Content-Type": "application/json" } });
  }
});
