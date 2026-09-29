/**
 * orderService — single entry point for placing customer orders.
 *
 * All validation, totals, item snapshotting AND loyalty bumps now happen
 * server-side inside `place_order_and_update_loyalty` (single transaction).
 * This guarantees:
 *  - Loyalty points and visits ACCUMULATE atomically (no overwrite race).
 *  - Points are computed from subtotal (excludes tax).
 *  - Order + items + loyalty either all succeed or none do.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type CartLine = { id: string; qty: number };
export type PlaceOrderInput = {
  cafeId: string;
  customerUserId: string;
  customerName: string;
  customerPhone?: string | null;
  notes?: string | null;
  source?: Database["public"]["Enums"]["order_source"];
  tableNo?: string | null;
  cart: CartLine[];
  /** Token that identifies this login session — used to count visits accurately. */
  loginSession?: string;
  /**
   * Stable per-attempt key. Generated ONCE by the caller before the first
   * request and reused across retries, so a lost response cannot create a
   * second order. Omit only for one-shot programmatic calls.
   */
  idempotencyKey?: string;
};

const recentSubmits = new Map<string, number>();
const SUBMIT_DEDUPE_MS = 4000;
const CLEANUP_INTERVAL_MS = 60_000;

/**
 * Retry-stable idempotency keys, keyed by cart signature.
 *
 * The 4s debounce above only catches a fast double-tap. It does NOT catch the
 * case that actually creates duplicate orders: the RPC commits server-side but
 * the response is lost (mobile drop, killed tab), the client throws, and the
 * customer presses Place again. So we mint one key per cart signature and
 * RETAIN it across a failed attempt, so the retry resolves server-side to the
 * order that already exists.
 *
 * The key is dropped as soon as an attempt SUCCEEDS, so ordering the exact same
 * basket again a minute later is a genuinely new order, not a replay.
 */
const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const submitKeys = new Map<string, { key: string; ts: number }>();

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

setInterval(() => {
  const cutoff = Date.now() - SUBMIT_DEDUPE_MS * 10;
  for (const [k, t] of recentSubmits) {
    if (t < cutoff) recentSubmits.delete(k);
  }
  const keyCutoff = Date.now() - IDEMPOTENCY_TTL_MS;
  for (const [k, v] of submitKeys) {
    if (v.ts < keyCutoff) submitKeys.delete(k);
  }
}, CLEANUP_INTERVAL_MS);

function cartKey(input: PlaceOrderInput) {
  const sig = input.cart.map((c) => `${c.id}x${c.qty}`).sort().join("|");
  return `${input.cafeId}:${input.customerUserId}:${sig}`;
}

export async function placeOrder(input: PlaceOrderInput) {
  if (!input.cart.length) throw new Error("Cart is empty");

  const key = cartKey(input);
  const last = recentSubmits.get(key);
  if (last && Date.now() - last < SUBMIT_DEDUPE_MS) {
    throw new Error("Order already submitted — please wait a moment");
  }
  recentSubmits.set(key, Date.now());

  // Reuse the key from a previous FAILED attempt for this same basket.
  const prior = submitKeys.get(key);
  const idempotencyKey =
    input.idempotencyKey ??
    (prior && Date.now() - prior.ts < IDEMPOTENCY_TTL_MS ? prior.key : newIdempotencyKey());
  submitKeys.set(key, { key: idempotencyKey, ts: Date.now() });

  try {
    const items = input.cart.map((c) => ({ menu_item_id: c.id, quantity: c.qty }));
    const { data, error } = await supabase.rpc("place_order_and_update_loyalty", {
      _cafe_id: input.cafeId,
      _customer_user_id: input.customerUserId,
      _customer_name: input.customerName,
      _customer_phone: input.customerPhone ?? null,
      _notes: input.notes ?? null,
      _source: input.source ?? "app",
      _table_no: input.tableNo ?? null,
      _items: items,
      _login_session_id: input.loginSession ?? null,
      _idempotency_key: idempotencyKey,
    });
    if (error) throw error;
    const r = data as { id: string; subtotal: number; tax_amount: number; total_amount: number; earned_points: number };

    // Order exists (created now, or replayed from the idempotency key). Forget
    // the key so an identical basket ordered again is a NEW order, not a replay.
    submitKeys.delete(key);

    return {
      id: r.id,
      subtotal: Number(r.subtotal),
      taxAmount: Number(r.tax_amount),
      totalAmount: Number(r.total_amount),
      earnedPoints: Number(r.earned_points),
    };
  } catch (e) {
    recentSubmits.delete(key);
    // Deliberately KEEP submitKeys[key]: this attempt may have committed
    // server-side before the response was lost, so the retry must reuse the
    // same key and resolve to that order rather than creating a second one.
    throw e;
  }
}


