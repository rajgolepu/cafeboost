// Owner-initiated refund. Verifies caller is cafe owner (or manager-level
// active staff), calls Razorpay refund API, then updates the order via
// SECURITY DEFINER RPC.
//
// 2026-09 audit fix (P0.3 refund TOCTOU double-spend): the old flow read
// refunded_amount, checked the cap, and called Razorpay with no lock — two
// concurrent requests both passed the check and both paid out. The new flow:
//   1. claim_refund_amount RPC takes the order row lock and RESERVES the
//      amount atomically (a concurrent claim of the same balance fails).
//   2. Only then do we call Razorpay. On any Razorpay failure we call
//      release_refund_claim to give the reservation back.
//   3. record_payment_refund finalises (attaches refund id, flips status on
//      full refund) without re-adding the already-reserved amount.
//
// v2: keys resolve PER-CAFE (owner-configured account first, platform
// fallback) — refunds are issued by the SAME Razorpay account that took
// the payment, which is the only account that can refund it.
//
// 2026-09-28 audit fix (P0): every failure path below released the claim
// reservation with `admin.rpc(...).catch(...)`. `admin.rpc()` returns a
// PostgrestBuilder — a thenable with `then` but NO `catch` member (verified
// at runtime: `typeof builder.catch === 'undefined'`). Calling `.catch` on
// it threw `TypeError: .catch is not a function` BEFORE the request was ever
// sent, so the reservation was never released and the order stayed
// permanently unrefundable ("Nothing left to refund" on every retry, even
// though no money had moved). releaseClaim() below is the correct shape and
// must be used for every release path.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isUuid, timeoutSignal } from "../_shared/http.ts";
import { keysForCafe, rzpAuthHeader } from "../_shared/razorpayKeys.ts";
import { canManageOrdersFor } from "../_shared/tenancy.ts";
import { alertOps } from "../_shared/opsAlert.ts";

/** Minimal surface releaseClaim needs — avoids typing the whole client. */
type RpcCapableClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
};

/**
 * Give a refund reservation back. NEVER throws — a release failure must not
 * mask the original error the owner needs to see, and the reservation is
 * recoverable by the reconciliation path.
 */
async function releaseClaim(admin: RpcCapableClient, orderId: string, amount: number): Promise<void> {
  try {
    // Promise.resolve() is REQUIRED: a PostgrestBuilder is thenable-only.
    const { error } = await Promise.resolve(
      admin.rpc("release_refund_claim", { _order_id: orderId, _amount: amount }),
    );
    if (error) console.error("release_refund_claim returned an error:", error);
  } catch (e) {
    console.error("release_refund_claim failed:", e);
  }
}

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
    if (!user) return json({ error: "Not signed in" }, 401, req.headers.get("origin"));

    const body = await req.json().catch(() => ({}));
    const { order_id, amount } = body ?? {};
    if (!isUuid(order_id)) return json({ error: "order_id required" }, 400, req.headers.get("origin"));

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Explicit authorisation (the claim RPC below runs under service_role,
    // so it cannot see the caller's JWT — we check tenancy here ourselves).
    const { data: order } = await admin
      .from("orders").select("id, cafe_id, razorpay_payment_id, payment_status").eq("id", order_id).single();
    if (!order) return json({ error: "Order not found" }, 404, req.headers.get("origin"));
    if (!await canManageOrdersFor(admin, user.id, order.cafe_id)) {
      return json({ error: "Not authorised" }, 403, req.headers.get("origin"));
    }
    // Tier-1 admin override: a super_admin refunding a cafe they don't own
    // is legitimate support power but must always leave an audit trail.
    {
      const { data: owned } = await admin.from("cafes").select("id").eq("id", order.cafe_id).eq("owner_user_id", user.id).maybeSingle();
      if (!owned) {
        const { data: staff } = await admin.from("cafe_staff").select("user_id").eq("cafe_id", order.cafe_id).eq("user_id", user.id).eq("status", "active").maybeSingle();
        if (!staff) {
          await admin.from("security_audit_log").insert({
            event_type: "admin.refund_override",
            user_id: user.id,
            cafe_id: order.cafe_id,
            details: { order_id, amount: amount ?? "full" },
          });
        }
      }
    }

    // Authorisation + cap check + reservation in one atomic step. The RPC
    // takes FOR UPDATE and bumps refunded_amount, so a concurrent refund
    // of the same balance fails instead of double-spending at Razorpay.
    const { data: claim, error: claimError } = await admin
      .rpc("claim_refund_amount", { _order_id: order_id, _amount: amount ?? null });
    if (claimError || !claim) {
      const msg = claimError?.message ?? "Could not claim refund";
      const status = /exceed order total|Nothing left/i.test(msg) ? 400
        : /Already refunded/i.test(msg) ? 409
        : /Not authorized|Not signed in/i.test(msg) ? 403
        : 500;
      return json({ error: msg }, status, req.headers.get("origin"));
    }

    // Refunds run against the account that took the payment — strictly
    // the cafe's own keys (no platform fallback for food money). An order
    // paid online can only have been paid by the cafe's account, so this
    // always resolves for refundable orders.
    // Resolve keys BEFORE claiming: any failure here must not leave the
    // reservation in place (a leaked claim makes the order permanently
    // unrefundable — "Nothing left to refund" on every retry).
    const keys = await keysForCafe(admin, order.cafe_id);
    if (!keys) {
      await releaseClaim(admin, order_id, claim.claim_amount);
      throw new Error("No payment account configured for this cafe");
    }

    const refundAmount = Math.round(Number(claim.claim_amount) * 100);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      await releaseClaim(admin, order_id, claim.claim_amount);
      return json({ error: "Invalid claim amount" }, 400, req.headers.get("origin"));
    }
    let r: Response;
    try {
      r = await fetch(`https://api.razorpay.com/v1/payments/${claim.payment_id}/refund`, {
        method: "POST",
        headers: {
          Authorization: rzpAuthHeader(keys),
          "Content-Type": "application/json",
          // Stable key: a retry after a network timeout re-uses the original
          // refund instead of paying the customer back twice.
          "x-razorpay-idempotency-key": `ownrfnd-${order_id}-${refundAmount}`,
        },
        body: JSON.stringify({ amount: refundAmount, notes: { cafe_order_id: order_id } }),
        signal: timeoutSignal(10_000),
      });
    } catch (e) {
      // Network failure — release the reservation and surface the error.
      await releaseClaim(admin, order_id, claim.claim_amount);
      throw e;
    }
    // Read as text first: a non-JSON error body (gateway 5xx/HTML) must not
    // throw before the release below runs.
    const raw = await r.text();
    let j: { id?: string; error?: { description?: string } } = {};
    try { j = JSON.parse(raw); } catch { /* non-JSON body — handled below */ }
    if (!r.ok) {
      // Give the reservation back so the owner can retry.
      await releaseClaim(admin, order_id, claim.claim_amount);
      return json({ error: j?.error?.description || "Refund failed" }, r.status, req.headers.get("origin"));
    }
    if (!j.id) {
      await releaseClaim(admin, order_id, claim.claim_amount);
      throw new Error("Razorpay returned an unexpected refund response");
    }

    // The money has ALREADY left Razorpay at this point. If the finalise
    // step fails, the order would keep showing a reservation with no
    // matching refund row, so returning 200 here would tell the owner it
    // succeeded while the DB disagrees. Surface the failure instead: a 5xx
    // is retried/reconciled rather than silently accepted.
    const { error: finaliseError } = await Promise.resolve(
      admin.rpc("record_payment_refund", { _order_id: order_id, _refund_id: j.id, _amount: claim.claim_amount }),
    );
    if (finaliseError) {
      console.error("record_payment_refund failed after Razorpay refund succeeded:", {
        order_id, refund_id: j.id, amount: claim.claim_amount, error: finaliseError,
      });
      // Money left Razorpay but the DB disagrees — the reservation stays in
      // place and maintenance-tick's reconciler will match the Razorpay
      // refund and record it. Surface loudly in case it cannot converge.
      await alertOps(admin, {
        kind: "refund_record_failed",
        severity: "error",
        cafeId: order.cafe_id,
        orderId: order_id,
        message: "Refund sent to Razorpay but could not be recorded on the order. Reconciliation will retry; check maintenance-tick output if it does not converge.",
        details: { refund_id: j.id, amount: claim.claim_amount, error: finaliseError.message },
        dedupeHours: 24,
      });
      return json(
        { error: "Refund sent to Razorpay but could not be recorded. It will reconcile automatically — do not retry blindly." },
        500, req.headers.get("origin"),
      );
    }
    return json({ ok: true, refund_id: j.id, refunded_amount: Number(claim.claim_amount) }, 200, req.headers.get("origin"));
  } catch (e) {
    console.error("razorpay-refund error:", e);
    return json({ error: "Internal server error" }, 500, req.headers.get("origin"));
  }
});
