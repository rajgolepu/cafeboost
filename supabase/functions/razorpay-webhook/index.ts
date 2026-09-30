// Razorpay webhook receiver. Verifies HMAC SHA-256 signature, then marks
// orders paid / refunded via SECURITY DEFINER RPCs.
//
// v2.1 per-cafe accounts: the HMAC secret is STRICTLY the order's cafe's
// own webhook secret — the one configured in that cafe's Razorpay
// dashboard (and stored in its cafe_payment_accounts row). There is no
// platform fallback for food-payment events (2026-09-10): an event whose
// cafe has no configured account, or whose secret doesn't verify, is
// rejected. Resolving which secret to use needs the cafe id, which comes
// from the (untrusted) body — that's still safe: a forged body naming
// another cafe's order gets verified against THAT cafe's secret, which
// the forger cannot sign. Fail closed throughout.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { keysForWebhookOrder, webhookSecretFor, refundPayment } from "../_shared/razorpayKeys.ts";
import { timeoutSignal } from "../_shared/http.ts";
import { alertOps } from "../_shared/opsAlert.ts";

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

/**
 * Re-read a payment from Razorpay's API. This is the ONLY source of truth
 * for money state — the webhook body's amount is attacker-influenced because
 * the signing secret is the cafe's own (see the call site for the full
 * reasoning). Returns null when Razorpay can't be reached or doesn't know
 * the id, and the caller must then fail closed.
 */
async function fetchLivePayment(
  keys: { keyId: string; keySecret: string },
  paymentId: string | null,
): Promise<WebhookEntity | null> {
  if (!paymentId || typeof paymentId !== "string" || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) return null;
  try {
    const res = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Basic ${btoa(`${keys.keyId}:${keys.keySecret}`)}` },
      // A hung Razorpay connection must not hold the webhook invocation
      // forever — abort into the normal fail-closed 500/retry path.
      signal: timeoutSignal(10_000),
    });
    if (!res.ok) { console.error("razorpay payment fetch failed", res.status, paymentId); return null; }
    const body = await res.json();
    // Razorpay's REST API returns the entity at the TOP LEVEL (verified live
    // 2026-09-30); only webhook payloads wrap it as payload.payment.entity.
    // Trusting a `.payment` wrapper here made every webhook fail closed (500).
    return (body != null && typeof body === "object" && typeof (body as { id?: unknown }).id === "string"
      ? body
      : null) as WebhookEntity | null;
  } catch (e) {
    console.error("razorpay payment fetch threw", e, paymentId);
    return null;
  }
}

/** Same rule for refunds — see fetchLivePayment. */
async function fetchLiveRefund(
  keys: { keyId: string; keySecret: string },
  refundId: string | null,
): Promise<WebhookEntity | null> {
  if (!refundId || typeof refundId !== "string" || !/^rfnd_[A-Za-z0-9]+$/.test(refundId)) return null;
  try {
    const res = await fetch(`https://api.razorpay.com/v1/refunds/${refundId}`, {
      headers: { Authorization: `Basic ${btoa(`${keys.keyId}:${keys.keySecret}`)}` },
      signal: timeoutSignal(10_000),
    });
    if (!res.ok) { console.error("razorpay refund fetch failed", res.status, refundId); return null; }
    const body = await res.json();
    // Top-level entity, same as payments — see fetchLivePayment.
    return (body != null && typeof body === "object" && typeof (body as { id?: unknown }).id === "string"
      ? body
      : null) as WebhookEntity | null;
  } catch (e) {
    console.error("razorpay refund fetch threw", e, refundId);
    return null;
  }
}

interface WebhookEntity {
  id?: string;
  order_id?: string;
  payment_id?: string;
  amount?: number;
  method?: string;
  status?: string;
  notes?: { cafe_order_id?: string };
}

interface WebhookEvent {
  event?: string;
  payload?: {
    payment?: { entity?: WebhookEntity };
    refund?: { entity?: WebhookEntity };
  };
}

Deno.serve(async (req) => {
 try {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  const sig = req.headers.get("x-razorpay-signature") ?? "";
  // Cheap flood control: Razorpay webhook payloads are small; anything
  // larger is abuse and costs us DB reads before the HMAC check.
  if (req.headers.get("content-length") && Number(req.headers.get("content-length")) > 256 * 1024) {
    return new Response("payload too large", { status: 413 });
  }
  const body = await req.text();
  if (body.length > 256 * 1024) return new Response("payload too large", { status: 413 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Identify the cafe this event belongs to from the payload (untrusted —
  // it only picks WHICH secret verifies the signature; a forged cafe id
  // still has to produce a valid HMAC over this exact body under that
  // cafe's secret to pass). No configured account → unprocessable: reject.
  let evt: WebhookEvent;
  try {
    evt = JSON.parse(body);
  } catch {
    return new Response("malformed payload", { status: 400 });
  }

  if (evt == null || typeof evt !== "object" || evt.payload == null || typeof evt.payload !== "object") {
    return new Response("malformed payload", { status: 400 });
  }
  const paymentEntity = evt.payload?.payment?.entity;
  const refundEntity = evt.payload?.refund?.entity;
  const entity = paymentEntity ?? refundEntity ?? {};
  const orderIdFromNotes = typeof entity.notes?.cafe_order_id === "string" ? entity.notes.cafe_order_id : null;
  // Refund events: entity.id is the REFUND id (rfp_…) which matches nothing
  // in orders.razorpay_payment_id — resolve the cafe by the refund's
  // payment_id instead (found 2026-09-26: dashboard-refund webhooks 500'd
  // forever and the reconciliation RPC never ran).
  // Null/type guard BEFORE any dereference (verified gap, round-3 review):
  // a JSON body without a string `event` must fail the param check below —
  // not crash with a 500 before HMAC verification.
  if (typeof evt.event !== "string") {
    return new Response("malformed payload", { status: 400 });
  }
  const paymentId = evt.event.startsWith("refund.")
    ? (typeof refundEntity?.payment_id === "string" ? refundEntity.payment_id : null)
    : (typeof entity.id === "string" ? entity.id : null);

  const resolved = await keysForWebhookOrder(admin, orderIdFromNotes, paymentId);
  const secret = resolved ? await webhookSecretFor(admin, resolved.keys) : null;
  if (!resolved || !secret) {
    console.error("no configured payment account/webhook secret for this event's cafe — rejecting");
    return new Response("webhook secret not configured", { status: 500 });
  }

  const expected = await hmacSha256Hex(secret, body);  if (!timingSafeEqual(sig, expected)) return new Response("invalid signature", { status: 401 });

  // ── RE-FETCH BEFORE TRUSTING ANY MONEY STATE ──────────────────────────────
  // The HMAC above proves the body was signed with THIS CAFE's webhook
  // secret — but that secret is issued by Razorpay into the cafe's OWN
  // dashboard, and the cafe owner can read it. So a cafe owner can sign a
  // perfectly valid `payment.captured` for their own unpaid order and have
  // it marked paid (audit 2026-09-27).
  //
  // The signature is therefore only good for "which cafe is this about".
  // The AMOUNT and the EXISTENCE of the payment are re-read from Razorpay's
  // own API, which the caller cannot forge. razorpay-verify already did
  // this; the webhook did not — that asymmetry was the whole bug.
  //
  // Failure to re-fetch is FAIL-CLOSED: we return 500 so Razorpay retries,
  // rather than trusting an unverifiable payload.
  const payLive = await fetchLivePayment(resolved.keys, paymentId);
  if (!payLive) {
    console.error("could not re-fetch payment from Razorpay; refusing to act on the payload",
      { payment_id: paymentId, cafe_id: resolved.cafeId, event: evt.event });
    return new Response("could not verify payment with Razorpay", { status: 500 });
  }

  try {
    if (evt.event === "payment.captured") {
      // NOTE: We do NOT treat "payment.authorized" as paid.
      // authorized = bank hold only; captured = money received.
      // Amount/ids come from the RE-FETCHED payment, not the payload.
      const pay = {
        ...paymentEntity,
        // Authoritative fields come from Razorpay, not the body. `notes` too:
        // it is the link we set at order creation, so a forged body cannot
        // point an otherwise-real payment at a different order.
        id: payLive.id,
        amount: payLive.amount,
        order_id: payLive.order_id,
        method: payLive.method,
        status: payLive.status,
        notes: payLive.notes,
      };
      const orderId = typeof pay.notes?.cafe_order_id === "string" ? pay.notes.cafe_order_id : null;
      // Fail closed: a capture without a positive amount must NOT skip the
      // RPC's amount validation (null used to mean "skip the check").
      if (typeof pay.amount !== "number" || pay.amount <= 0) {
        throw new Error("payment.captured payload missing positive amount");
      }
      if (orderId) {
        const { data: rpcData, error: rpcErr } = await admin.rpc("record_payment_capture", {
          _order_id: orderId,
          _method: pay.method ?? "upi",
          _rzp_order_id: pay.order_id ?? null,
          _rzp_payment_id: pay.id ?? null,
          _rzp_signature: sig,
          _paid_amount_paise: pay.amount,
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

        // Double-payment guard (mirror of razorpay-verify): cash collected
        // at the counter first, OR a second online charge for an order that
        // already took money → auto-refund this online payment in full.
        const alreadyPaidCash =
          (rpcData as { already_paid_cash?: boolean } | null)?.already_paid_cash === true;
        const duplicateOnline =
          (rpcData as { duplicate_online_capture?: boolean } | null)?.duplicate_online_capture === true;
        if (alreadyPaidCash || duplicateOnline) {
          const reason = alreadyPaidCash ? "cash_collected_first" : "duplicate_online_capture";
          try {
            // MUST match razorpay-verify's key byte-for-byte: both callers
            // refund the SAME double-payment, and Razorpay de-duplicates on
            // this header. A per-caller suffix here would let the customer's
            // money be refunded twice for a single charge.
            await refundPayment(resolved.keys, pay.id!, `dblpay-${orderId}-${pay.id}`);
            await admin.from("payment_attempts").insert({
              order_id: orderId, cafe_id: resolved.cafeId, event: "double_payment.auto_refund",
              razorpay_order_id: pay.order_id, razorpay_payment_id: pay.id,
              amount: (pay.amount ?? 0) / 100, status: "refunded",
              raw: { reason, refunded_via: "webhook" },
            });
          } catch (refundErr) {
            console.error("AUTO-REFUND FAILED (webhook) — manual refund needed:", refundErr,
              { order_id: orderId, razorpay_payment_id: pay.id, cafe_id: resolved.cafeId });
            // Money is real and must go back — page a human (deduped; the
            // verify path fires for the same logical refund).
            await alertOps(admin, {
              kind: "auto_refund_failed",
              severity: "error",
              cafeId: resolved.cafeId,
              orderId,
              message: "Double-payment auto-refund FAILED at Razorpay. The customer paid twice — refund manually from the owner Payments page.",
              details: { razorpay_payment_id: pay.id, reason, error: String(refundErr) },
              dedupeHours: 24,
            });
          }
          return new Response("ok");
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
          razorpay_order_id: pay.order_id, razorpay_payment_id: pay.id,
          amount: (pay.amount ?? 0) / 100, method: pay.method, status: pay.status, raw: evt,
        }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
      }
    } else if (evt.event === "payment.failed") {
      const pay = evt.payload?.payment?.entity;
      const orderId = pay?.notes?.cafe_order_id;
      if (orderId) {
        const { data: ord } = await admin.from("orders").select("cafe_id").eq("id", orderId).single();
        await admin.from("payment_attempts").upsert({
          order_id: orderId, cafe_id: ord?.cafe_id, event: "payment.failed",
          razorpay_order_id: pay.order_id, razorpay_payment_id: pay.id,
          amount: (pay.amount ?? 0) / 100, method: pay.method, status: "failed", raw: evt,
        }, { onConflict: "order_id,event,razorpay_payment_id", ignoreDuplicates: true });
      }
    } else if (evt.event === "refund.processed" || evt.event === "refund.created") {
      const r = evt.payload?.refund?.entity;
      const paymentId2 = r?.payment_id;
      // Same trust rule as captures: the amount comes from Razorpay, not the
      // body. A signed-but-forged refund could otherwise mark money returned
      // that was never refunded.
      const refundLive = await fetchLiveRefund(resolved.keys, typeof r?.id === "string" ? r.id : null);
      // Fail CLOSED, exactly like payment.captured above. Falling back to the
      // body's amount let a cafe owner — who can read their own webhook
      // secret and therefore sign a valid HMAC — forge a `refund.processed`
      // for a refund id that never existed at Razorpay and mark the order
      // refunded without a rupee moving.
      if (!refundLive || typeof refundLive.amount !== "number" || refundLive.amount <= 0) {
        console.error("could not re-fetch refund from Razorpay; refusing to act on the payload",
          { refund_id: r?.id, cafe_id: resolved.cafeId, event: evt.event });
        await alertOps(admin, {
          kind: "refund_webhook_unverifiable",
          severity: "warning",
          cafeId: resolved.cafeId,
          message: "refund.processed event could not be re-fetched from Razorpay — failing closed. Razorpay will retry; if it never converges, reconcile manually.",
          details: { refund_id: r?.id, payment_id: paymentId2, event: evt.event },
          dedupeHours: 24,
        });
        return new Response("could not verify refund with Razorpay", { status: 500 });
      }
      const refundAmountPaise = refundLive.amount;
      const { data: ord } = await admin.from("orders").select("id, cafe_id").eq("razorpay_payment_id", paymentId2).maybeSingle();
      if (ord) {
        // The RPC owns the refund ledger (per-refund idempotency + apply
        // marker — see migration 20260926000013). The webhook must NOT also
        // write an attempt row: the shared (order_id,event,payment_id)
        // upsert key would swallow second-refund rows and poison replays.
        // Surface RPC failures as 500: Razorpay retries on non-2xx. A 200
        // here would silently drop the refund reconciliation (round-3).
        const { error: refundRpcErr } = await admin.rpc("record_external_refund", {
          _order_id: ord.id, _refund_id: r.id, _amount: refundAmountPaise / 100,
        });
        if (refundRpcErr) {
          // Money moved at Razorpay but the order row disagrees — surface it
          // loudly before the 500 (which Razorpay retries).
          await alertOps(admin, {
            kind: "refund_record_failed",
            severity: "error",
            cafeId: resolved.cafeId,
            orderId: ord.id,
            message: "refund.processed could not be recorded on the order — Razorpay refunded money the DB does not show. Reconcile manually.",
            details: { refund_id: r.id, amount: refundAmountPaise / 100, error: refundRpcErr.message },
            dedupeHours: 24,
          });
          throw new Error(refundRpcErr.message);
        }
      }
    }
    return new Response("ok");
  } catch (e) {
    console.error("webhook error", e);
    // Generic body: details go to server logs only (callers here hold a
    // valid signature, but error text still shouldn't leak DB internals).
    return new Response("webhook processing failed", { status: 500 });
  }
 } catch (e) {
   // Outer net. Anything that escapes the inner try (a runtime-level
   // failure, an outbound fetch the edge sandbox refuses, a bad response
   // object) must still leave as a deliberate non-2xx so Razorpay RETRIES
   // the event. An unhandled throw here surfaces as a gateway 502 with an
   // opaque body, which is exactly what we do not want in the logs.
   console.error("webhook unhandled error (failing closed)", e);
   return new Response("webhook temporarily unavailable — will retry", { status: 503 });
 }
});
