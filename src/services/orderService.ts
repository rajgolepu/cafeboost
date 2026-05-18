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
};

const recentSubmits = new Map<string, number>();
const SUBMIT_DEDUPE_MS = 4000;
const CLEANUP_INTERVAL_MS = 60_000;

setInterval(() => {
  const cutoff = Date.now() - SUBMIT_DEDUPE_MS * 10;
  for (const [k, t] of recentSubmits) {
    if (t < cutoff) recentSubmits.delete(k);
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
    });
    if (error) throw error;
    const r = data as { id: string; subtotal: number; tax_amount: number; total_amount: number; earned_points: number };

    // Fire-and-forget: email a confirmation if the customer has an account
    // with an email. Best-effort — never block order placement on email.
    void sendOrderConfirmationEmail(r.id, input).catch((e) => {
      // eslint-disable-next-line no-console
      console.warn("[orderService] confirmation email failed:", e);
    });

    return {
      id: r.id,
      subtotal: Number(r.subtotal),
      taxAmount: Number(r.tax_amount),
      totalAmount: Number(r.total_amount),
      earnedPoints: Number(r.earned_points),
    };
  } catch (e) {
    recentSubmits.delete(key);
    throw e;
  }
}

/**
 * Best-effort transactional email after order placement. Calls the
 * `send-email` edge function. Silent-fails — the order itself doesn't
 * depend on it. The function is auth-protected so only the customer can
 * trigger this for their own order.
 */
async function sendOrderConfirmationEmail(orderId: string, input: PlaceOrderInput) {
  const [{ data: profile }, { data: cafe }, { data: orderItems }] = await Promise.all([
    supabase.from("profiles").select("email, full_name").eq("user_id", input.customerUserId).maybeSingle(),
    supabase.from("cafes").select("name").eq("id", input.cafeId).maybeSingle(),
    supabase.from("order_items").select("name, quantity, price").eq("order_id", orderId),
  ]);
  if (!profile?.email) return; // guest checkout / no email on file → skip silently

  const { data: order } = await supabase.from("orders").select("total_amount").eq("id", orderId).maybeSingle();

  await supabase.functions.invoke("send-email", {
    body: {
      kind: "order_confirmation",
      to: profile.email,
      to_name: profile.full_name,
      data: {
        cafe_name: cafe?.name ?? "your cafe",
        order_id: orderId,
        total_amount: order?.total_amount ?? 0,
        items: orderItems ?? [],
      },
    },
  });
}
