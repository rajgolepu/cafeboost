// ═══════════════════════════════════════════════════════════════════════
// Shared: per-cafe Razorpay key resolution (v2.1).
//
// FOOD-MONEY flows (create-order / verify / refund / payment webhook)
// resolve ONLY the cafe's own `cafe_payment_accounts` row. There is NO
// platform fallback for food money (2026-09-10 decision): a cafe that has
// not configured its own Razorpay account simply does not offer online
// payment — customers see "Pay at Counter" only. This keeps the cafe as
// merchant of record (cleanest GST / Consumer-Rules position) and means the
// platform never touches food money.
//
// SaaS SUBSCRIPTIONS are always platform-billed (razorpay-create-
// subscription + subscription-webhook use RAZORPAY_KEY_ID /
// RAZORPAY_KEY_SECRET directly and never look here) — the platform's own
// revenue must not depend on a cafe's key configuration.
//
// Webhook secrets are also strictly per-cafe for food payments: the secret
// configured in the cafe's own Razorpay dashboard. No platform fallback —
// a webhook we cannot verify under the right cafe's secret is rejected.
// ═══════════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { timeoutSignal } from "./http.ts";

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
  /** Always true for food-money flows now (per-cafe only). */
  perCafe: boolean;
  /** The cafe's webhook secret, or null when the cafe hasn't configured one. */
  webhookSecret: string | null;
}

interface CafePaymentAccountRow {
  razorpay_key_id: string;
  razorpay_key_secret: string;
  razorpay_webhook_secret: string | null;
}

/** The error every food-money resolver returns when the cafe has no account. */
export const NO_CAFE_ACCOUNT =
  "Online payments are not available at this cafe. Please pay at the counter.";

/** Basic auth header value for Razorpay API calls. */
export function rzpAuthHeader(keys: RazorpayKeys): string {
  return `Basic ${btoa(`${keys.keyId}:${keys.keySecret}`)}`;
}

/**
 * Resolve keys for a cafe — ONLY the cafe's own configured account.
 * Returns null when the cafe has no (fully) configured account: callers
 * must refuse the operation; there is no platform fallback for food money.
 */
export async function keysForCafe(
  admin: SupabaseClient,
  cafeId: string,
): Promise<RazorpayKeys | null> {
  const { data } = await admin
    .from("cafe_payment_accounts")
    .select("razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret")
    .eq("cafe_id", cafeId)
    .maybeSingle();
  const row = data as CafePaymentAccountRow | null;
  if (row?.razorpay_key_id && row?.razorpay_key_secret) {
    return {
      keyId: row.razorpay_key_id,
      keySecret: row.razorpay_key_secret,
      perCafe: true,
      webhookSecret: row.razorpay_webhook_secret ?? null,
    };
  }
  return null;
}

/**
 * Resolve keys for an order (food-money flows). Looks the order up to find
 * its cafe, then applies keysForCafe. Returns null when the order doesn't
 * exist or the cafe has no configured account.
 */
export async function keysForOrder(
  admin: SupabaseClient,
  orderId: string,
): Promise<{ keys: RazorpayKeys; cafeId: string } | null> {
  const { data: order } = await admin
    .from("orders")
    .select("cafe_id")
    .eq("id", orderId)
    .maybeSingle();
  if (!order?.cafe_id) return null;
  const keys = await keysForCafe(admin, order.cafe_id as string);
  if (!keys) return null;
  return { keys, cafeId: order.cafe_id as string };
}

/**
 * Resolve keys for a payment webhook's order. Payment webhooks identify the
 * order via notes.cafe_order_id (payment.captured/failed) or
 * razorpay_payment_id (refund events) — this helper resolves whichever way
 * works and returns the keys + cafe id.
 *
 * Returns null when no order (and thus no cafe) can be identified, or when
 * the cafe has no configured account (an unprocessable event: reject it).
 */
export async function keysForWebhookOrder(
  admin: SupabaseClient,
  orderUuid: string | null,
  razorpayPaymentId: string | null,
): Promise<{ keys: RazorpayKeys; cafeId: string; orderId: string } | null> {
  let cafeId: string | null = null;
  let orderId: string | null = null;

  if (orderUuid) {
    const { data } = await admin.from("orders").select("id, cafe_id").eq("id", orderUuid).maybeSingle();
    if (data) { cafeId = data.cafe_id; orderId = data.id; }
  }
  if (!cafeId && razorpayPaymentId) {
    const { data } = await admin
      .from("orders")
      .select("id, cafe_id")
      .eq("razorpay_payment_id", razorpayPaymentId)
      .maybeSingle();
    if (data) { cafeId = data.cafe_id; orderId = data.id; }
  }
  if (!cafeId) return null;

  const keys = await keysForCafe(admin, cafeId);
  if (!keys) return null;
  return { keys, cafeId: cafeId, orderId: orderId as string };
}

/**
 * The webhook secret a FOOD payment webhook verifies its HMAC against:
 * strictly the cafe's own configured secret. No platform fallback — an
 * event from an account we cannot verify under the right secret is
 * rejected, never trusted.
 */
export async function webhookSecretFor(
  _admin: SupabaseClient,
  keys: RazorpayKeys,
): Promise<string | null> {
  return keys.webhookSecret;
}

/**
 * Refund a captured Razorpay payment in full (same account that took it).
 * Used by the double-payment guard: when a customer pays online for an
 * order that was already paid (e.g. cash collected at the counter while
 * they were in the UPI sheet), the online payment is auto-refunded.
 *
 * Throws on API failure — callers decide whether to surface or log.
 * Returns the Razorpay refund id.
 */
export async function refundPayment(
  keys: RazorpayKeys,
  razorpayPaymentId: string,
  /**
   * Idempotency key. Razorpay honours `x-razorpay-idempotency-key`: two calls
   * with the same key return the SAME refund instead of moving money twice.
   *
   * Without it, the "network timeout after Razorpay already processed the
   * refund" case is a real double-refund: the caller sees an error, retries,
   * and the customer gets the money back twice. Callers should pass a stable
   * value derived from the refund they intend (order id + amount + attempt),
   * NOT a fresh random one, or it provides no protection at all.
   */
  idempotencyKey?: string,
): Promise<string> {
  const headers: Record<string, string> = {
    Authorization: rzpAuthHeader(keys),
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["x-razorpay-idempotency-key"] = idempotencyKey;
  const res = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}/refund`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({}),
      signal: timeoutSignal(10_000),
    },
  );
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.id) {
    throw new Error(`refund failed (${res.status})`);
  }
  return body.id as string;
}

// Re-export for callers that only need a client.
export { createClient };
