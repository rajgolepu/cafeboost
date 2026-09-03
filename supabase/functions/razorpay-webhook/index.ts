// Razorpay webhook receiver. Verifies HMAC SHA-256 signature, then marks
// orders paid / refunded via SECURITY DEFINER RPCs.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

async function hmacSha256Hex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Constant-time comparison of two equal-length hex strings to prevent
 * timing attacks against HMAC verification. A normal `a !== b` comparison
 * short-circuits on the first byte mismatch, leaking how many leading
 * bytes match.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  // Fail loudly (not silently with "undefined" as the secret) if misconfigured.
  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!secret) {
    console.error("RAZORPAY_WEBHOOK_SECRET is not set — rejecting webhook");
    return new Response("webhook secret not configured", { status: 500 });
  }

  const sig = req.headers.get("x-razorpay-signature") ?? "";
  const body = await req.text();
  const expected = await hmacSha256Hex(secret, body);
  if (!timingSafeEqual(sig, expected)) return new Response("invalid signature", { status: 401 });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    // Signature already proved this body came from Razorpay — parse inside
    // try so malformed payloads still return a handled 500 (Razorpay retries).
    const evt = JSON.parse(body);

    if (evt.event === "payment.captured") {
      // NOTE: We do NOT treat "payment.authorized" as paid.
      // authorized = bank hold only; captured = money received.
      const p = evt.payload?.payment?.entity;
      const orderId = p?.notes?.cafe_order_id;
      // Fail closed: a capture event without an amount must NOT skip the
      // RPC's amount validation (null used to mean "skip the check").
      if (typeof p?.amount !== "number" || p.amount <= 0) {
        throw new Error("payment.captured payload missing positive amount");
      }
      if (orderId) {
        const { error: rpcErr } = await admin.rpc("record_payment_capture", {
          _order_id: orderId,
          _method: p.method ?? "upi",
          _rzp_order_id: p.order_id ?? null,
          _rzp_payment_id: p.id ?? null,
          _rzp_signature: sig,
          _paid_amount_paise: p.amount,
        });
        if (rpcErr) {
          // Do NOT silently fall back to a direct UPDATE here. The RPC
          // performs amount/integrity validation; bypassing it lets a
          // malicious webhook payload mark an order paid for an amount
          // that doesn't match the captured payment. We surface the
          // error so Razorpay retries (non-2xx) and we get an alert.
          console.error("record_payment_capture failed:", rpcErr.message, rpcErr);
          throw new Error(`record_payment_capture failed: ${rpcErr.message}`);
        }
        // RPC succeeded — also auto-accept the order for kitchen
        await admin.from("orders").update({
          status: "accepted",
          accepted_at: new Date().toISOString(),
        }).eq("id", orderId).eq("status", "placed");
        // Look up cafe_id for the log (upsert: index on
        // (order_id, event, razorpay_payment_id) makes Razorpay retries no-ops)
        const { data: ord } = await admin.from("orders").select("cafe_id").eq("id", orderId).single();
        await admin.from("payment_attempts").upsert({
          order_id: orderId, cafe_id: ord?.cafe_id, event: evt.event,
          razorpay_order_id: p.order_id, razorpay_payment_id: p.id,
          amount: (p.amount ?? 0) / 100, method: p.method, status: p.status, raw: evt,
        }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
      }
    } else if (evt.event === "payment.failed") {
      const p = evt.payload?.payment?.entity;
      const orderId = p?.notes?.cafe_order_id;
      if (orderId) {
        const { data: ord } = await admin.from("orders").select("cafe_id").eq("id", orderId).single();
        await admin.from("payment_attempts").upsert({
          order_id: orderId, cafe_id: ord?.cafe_id, event: "payment.failed",
          razorpay_order_id: p.order_id, razorpay_payment_id: p.id,
          amount: (p.amount ?? 0) / 100, method: p.method, status: "failed", raw: evt,
        }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
      }
    } else if (evt.event === "refund.processed" || evt.event === "refund.created") {
      const r = evt.payload?.refund?.entity;
      const paymentId = r?.payment_id;
      const { data: ord } = await admin.from("orders").select("id, cafe_id").eq("razorpay_payment_id", paymentId).maybeSingle();
      if (ord) {
        await admin.rpc("record_payment_refund", {
          _order_id: ord.id, _refund_id: r.id, _amount: (r.amount ?? 0) / 100,
        });
        await admin.from("payment_attempts").upsert({
          order_id: ord.id, cafe_id: ord.cafe_id, event: evt.event,
          razorpay_payment_id: paymentId, amount: (r.amount ?? 0) / 100, status: r.status, raw: evt,
        }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
      }
    }
    return new Response("ok");
  } catch (e) {
    console.error("webhook error", e);
    // Generic body: details go to server logs only (callers here hold a
    // valid signature, but error text still shouldn't leak DB internals).
    return new Response("webhook processing failed", { status: 500 });
  }
});
