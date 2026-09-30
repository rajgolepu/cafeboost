// Verifies a Razorpay checkout result and marks the order paid.
//
// SECURITY MODEL (money path — treat every input as hostile):
//  1. Caller must be signed in AND own the order.
//  2. The Razorpay checkout signature (HMAC of `order_id|payment_id` with
//     the key secret) must verify in constant time. The client cannot forge
//     it; a genuine signature proves Razorpay really processed that pair.
//  3. The Razorpay order id MUST be the one we stored on this DB order when
//     `razorpay-create-order` ran. Without this check a signature from a
//     cheap order A could be replayed against an expensive order B.
//  4. The payment is re-fetched server-side from the Razorpay API: its
//     `order_id` must match, its status must be `captured`, and the API's
//     amount (not the client's, not the DB row's) is what we pass to the
//     `record_payment_capture` RPC for validation against the order total.
//
// v2.1: keys resolve PER-CAFE ONLY (the cafe's own configured account; the
// platform-key fallback for food money was removed 2026-09-10). The
// signature and the payment re-fetch both use the SAME resolved account
// that created the Razorpay order — a mixed-account verification would
// always fail.
//
// DOUBLE-PAYMENT GUARD: if the order turns out to have been paid at the
// counter by cash (runner confirmed collection) while the customer was
// completing this online payment, the online payment is AUTO-REFUNDED in
// full via the same account that took it. The customer sees a clear
// message instead of silently being charged twice.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isNonEmptyString, isUuid, timeoutSignal } from "../_shared/http.ts";
import { keysForCafe, rzpAuthHeader, refundPayment, NO_CAFE_ACCOUNT } from "../_shared/razorpayKeys.ts";
import { canManageOrdersFor, staffRoleAtCafe } from "../_shared/tenancy.ts";
import { alertOps } from "../_shared/opsAlert.ts";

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

interface RazorpayPayment {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  method?: string;
}

async function fetchRazorpayPayment(
  paymentId: string,
  authHeader: string,
): Promise<RazorpayPayment> {
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: authHeader },
    signal: timeoutSignal(10_000),
  });
  if (!res.ok) {
    throw new Error(`payment fetch failed (${res.status})`);
  }
  return (await res.json()) as RazorpayPayment;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });
  try {
    // Authenticate the caller
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "Not signed in" }, 401, req.headers.get("origin"));

    const body = await req.json().catch(() => null);
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, order_id } = body ?? {};
    if (!isNonEmptyString(razorpay_order_id) || !isNonEmptyString(razorpay_payment_id) ||
        !isNonEmptyString(razorpay_signature) || !isUuid(order_id)) {
      return json({ error: "Invalid parameters" }, 400, req.headers.get("origin"));
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Fetch order; verify ownership AND that this Razorpay order belongs to it
    const { data: order } = await admin
      .from("orders")
      .select("id, cafe_id, total_amount, customer_user_id, razorpay_order_id")
      .eq("id", order_id)
      .single();
    if (!order) return json({ error: "Order not found" }, 404, req.headers.get("origin"));
    // The payer is usually the customer themself, but runner mode opens the
    // checkout on STAFF's device ("Show UPI QR to Customer"): whoever
    // presents the QR must be able to complete verification for the order.
    // Allow the customer OR the cafe's payment-capable staff (owner/manager/
    // cashier/runner — matching the DB's can_user_act_on('payment') set).
    // Found 2026-09-26: a runner's JWT was always 403 here, so captured money
    // stayed 'pending' forever with no webhook secret configured to heal it.
    if (order.customer_user_id !== user.id) {
      const staffAllowed = await canManageOrdersFor(admin, user.id, order.cafe_id) ||
        (await staffRoleAtCafe(admin, user.id, order.cafe_id)) === "runner";
      if (!staffAllowed) return json({ error: "Not authorised" }, 403, req.headers.get("origin"));
    }
    if (!order.razorpay_order_id || order.razorpay_order_id !== razorpay_order_id) {
      // Kills the cross-order replay: a signature from order A's checkout
      // cannot be used to mark order B paid.
      return json({ error: "Payment does not belong to this order" }, 400, req.headers.get("origin"));
    }

    // Resolve the keys that own this order's payment — strictly the cafe's
    // own account (no platform fallback for food money). Same account must
    // verify the signature AND re-fetch the payment.
    const keys = await keysForCafe(admin, order.cafe_id);
    if (!keys) return json({ error: NO_CAFE_ACCOUNT }, 409, req.headers.get("origin"));

    // Verify checkout signature
    const signedBody = razorpay_order_id + "|" + razorpay_payment_id;
    const expected = await hmacSha256Hex(keys.keySecret, signedBody);
    if (!timingSafeEqual(razorpay_signature, expected)) {
      return json({ error: "Invalid signature" }, 401, req.headers.get("origin"));
    }

    // Re-fetch the payment from Razorpay: prove it exists, was captured,
    // and belongs to this exact Razorpay order. Use the API amount (never
    // client input, never the DB row) for the amount-mismatch check in the RPC.
    const payment = await fetchRazorpayPayment(razorpay_payment_id, rzpAuthHeader(keys));
    if (payment.order_id !== razorpay_order_id) {
      return json({ error: "Payment does not belong to this order" }, 400, req.headers.get("origin"));
    }
    if (payment.status !== "captured") {
      return json({ error: `Payment not captured (status: ${payment.status})` }, 400, req.headers.get("origin"));
    }

    // Mark as paid — the RPC validates the amount against the order total (±₹1)
    const { data: rpcData, error: rpcErr } = await admin.rpc("record_payment_capture", {
      _order_id: order_id,
      _method: payment.method ?? null,
      _rzp_order_id: razorpay_order_id,
      _rzp_payment_id: razorpay_payment_id,
      _rzp_signature: razorpay_signature,
      _paid_amount_paise: payment.amount,
    });

    if (rpcErr) {
      console.error("record_payment_capture failed:", rpcErr);
      // Already paid (e.g. the webhook got here first) is success for the client.
      if (!rpcErr.message.includes("already paid")) {
        throw new Error("payment recording failed");
      }
    }

    // Double-payment guard: cash was collected at the counter while this
    // online payment completed, OR this is a second online charge for an
    // order that already took money (double-tapped Pay). Refund the online
    // payment in full — the customer must never be charged twice for one
    // order.
    const alreadyPaidCash =
      !rpcErr && (rpcData as { already_paid_cash?: boolean } | null)?.already_paid_cash === true;
    const duplicateOnline =
      !rpcErr && (rpcData as { duplicate_online_capture?: boolean } | null)?.duplicate_online_capture === true;
    if (alreadyPaidCash || duplicateOnline) {
      const reason = alreadyPaidCash ? "cash_collected_first" : "duplicate_online_capture";
      try {
        // Stable idempotency key: same order + same payment always produces
        // the same key, so a retry after a timeout re-uses the original
        // refund instead of paying the customer back twice.
        //
        // The key is derived from order + payment id ONLY, and the webhook
        // path builds the identical string. The two callers fire for the
        // SAME logical refund (the client calls verify on success AND
        // Razorpay delivers payment.captured), so a per-caller suffix
        // (`-verify-` / `-webhook-`) made Razorpay treat them as two
        // distinct refunds and pay the customer back TWICE for one charge.
        await refundPayment(keys, razorpay_payment_id, `dblpay-${order_id}-${razorpay_payment_id}`);
        await admin.from("payment_attempts").insert({
          order_id: order_id, cafe_id: order.cafe_id, event: "double_payment.auto_refund",
          razorpay_order_id, razorpay_payment_id, amount: payment.amount / 100,
          status: "refunded", raw: { reason, refunded_via: "verify" },
        });
      } catch (refundErr) {
        // Refund failed (Razorpay outage?): flag loudly for manual refund —
        // the money is real and must go back. Never silently swallow this.
        console.error("AUTO-REFUND FAILED — manual refund needed:", refundErr,
          { order_id, razorpay_payment_id, cafe_id: order.cafe_id });
        // Page a human (deduped; the webhook path fires for the same logical
        // refund and the ops_alerts dedupe key collapses the pair).
        await alertOps(admin, {
          kind: "auto_refund_failed",
          severity: "error",
          cafeId: order.cafe_id,
          orderId: order_id,
          message: "Double-payment auto-refund FAILED at Razorpay. The customer paid twice — refund manually from the owner Payments page.",
          details: { razorpay_payment_id, reason, error: String(refundErr) },
          dedupeHours: 24,
        });
      }
      return json({
        error: "This order was already paid at the counter. Your online payment is being refunded in full (3–5 working days).",
      }, 409, req.headers.get("origin"));
    }

    // Auto-accept the order (no-op if the webhook already did)
    await admin.from("orders").update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
    }).eq("id", order_id).eq("status", "placed");

    // Audit log — the (order_id, event, razorpay_payment_id) unique index
    // makes repeated calls (webhook race, double-tap) harmless no-ops.
    const { data: ord } = await admin.from("orders").select("cafe_id").eq("id", order_id).single();
    if (ord) {
      await admin.from("payment_attempts").upsert({
        order_id: order_id, cafe_id: ord.cafe_id, event: "client.verify",
        razorpay_order_id, razorpay_payment_id, status: "captured",
        amount: payment.amount / 100, raw: { verified_by: "edge_function", api_status: payment.status },
      }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
    }

    return json({ success: true }, 200, req.headers.get("origin"));
  } catch (e) {
    console.error("razorpay-verify error:", e);
    return json({ error: "Payment verification failed" }, 500, req.headers.get("origin"));
  }
});
