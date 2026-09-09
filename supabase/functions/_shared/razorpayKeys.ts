// ═══════════════════════════════════════════════════════════════════════
// Shared: per-cafe Razorpay key resolution (v2).
//
// Resolution order for FOOD-MONEY flows (create-order / verify / refund /
// payment webhook):
//   1. The cafe's own `cafe_payment_accounts` row (owner-configured keys —
//      money settles in the cafe's Razorpay account).
//   2. Platform keys (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) as fallback —
//      cafes without their own account still collect payments.
//
// SaaS SUBSCRIPTIONS are always platform-billed (razorpay-create-
// subscription + subscription-webhook never look here) — the platform's
// own revenue must not depend on a cafe's key configuration.
//
// Webhook secret resolution mirrors the keys: the cafe's configured
// webhook secret when the event's order belongs to a configured cafe,
// else the platform's RAZORPAY_WEBHOOK_SECRET.
// ═══════════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
  /** true = cafe's own account, false = platform fallback */
  perCafe: boolean;
  /** Present when perCafe — the cafe's webhook secret, else null. */
  webhookSecret: string | null;
}

interface CafePaymentAccountRow {
  razorpay_key_id: string;
  razorpay_key_secret: string;
  razorpay_webhook_secret: string | null;
}

function platformKeys(): RazorpayKeys | null {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, perCafe: false, webhookSecret: null };
}

/** Basic auth header value for Razorpay API calls. */
export function rzpAuthHeader(keys: RazorpayKeys): string {
  return `Basic ${btoa(`${keys.keyId}:${keys.keySecret}`)}`;
}

/**
 * Resolve keys for a cafe. Returns the cafe's own account when configured,
 * else platform keys, else null (keys not configured anywhere).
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
  return platformKeys();
}

/**
 * Resolve keys for an order (food-money flows). Looks the order up to find
 * its cafe, then applies keysForCafe. Returns null when the order doesn't
 * exist or no keys resolve.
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
 * Returns null when no order (and thus no cafe) can be identified.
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
  return { keys, cafeId, orderId: orderId as string };
}

/**
 * The webhook secret a payment webhook should verify its HMAC against.
 * Tries the cafe's secret first (when the order's cafe has one configured),
 * then falls back to the platform secret. Returns null when nothing is
 * configured — callers must reject, never skip verification.
 *
 * The lookup repeats what keysForWebhookOrder does; for a cafe WITHOUT
 * per-cafe keys, keys.webhookSecret is null and the platform secret is the
 * answer. For a cafe WITH per-cafe keys but no per-cafe webhook secret
 * configured, the platform secret is the answer too (the owner hasn't
 * set up a separate webhook).
 */
export async function webhookSecretFor(
  admin: SupabaseClient,
  keys: RazorpayKeys,
): Promise<string | null> {
  if (keys.perCafe && keys.webhookSecret) return keys.webhookSecret;
  return Deno.env.get("RAZORPAY_WEBHOOK_SECRET") ?? null;
}

// Re-export for callers that only need a client.
export { createClient };
