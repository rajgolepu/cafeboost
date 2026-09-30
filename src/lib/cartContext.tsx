import { track } from "@/lib/analytics";
import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { placeOrder } from "@/services/orderService";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { fmtMoney } from "@/lib/currency";
import { logger } from "@/lib/logger";
import type { Database } from "@/integrations/supabase/types";

type MenuItem = Database["public"]["Tables"]["menu_items"]["Row"];
type CartItem = MenuItem & { qty: number };

type CartContextType = {
  cart: CartItem[];
  add: (item: MenuItem) => void;
  inc: (id: string) => void;
  dec: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
  total: number;
  count: number;
  submitOrder: (opts: { customerName: string; customerPhone?: string; notes?: string; tableNo?: string }) => Promise<{ id: string; total: number } | null>;
  ordering: boolean;
};

const CartCtx = createContext<CartContextType | null>(null);

import { workspaceStorage } from "@/lib/workspace";

// Workspace-scoped: customer tabs share the cart; operator tabs never
// see or mutate it.
const CART_KEY = (cafeId: string) => `cart:${cafeId}`;

export function CartProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth();
  const cafe = useActiveCafe();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [ordering, setOrdering] = useState(false);

  // Guards the SAVE effect from clobbering externally-written carts.
  //
  // THE BUG (2026-09-12, reported as "reorder doesn't work on phones"):
  // both effects depend on `cafe`, so switching cafe runs them in declaration
  // order within ONE commit — LOAD reads storage into state, then SAVE writes
  // the state value captured by the *current* render (the pre-switch cart,
  // usually []) straight back over it. Reorder works by writing the new cart
  // to storage and then calling setActiveCafe(...), so its freshly-written
  // items were immediately overwritten. It normally self-heals on the next
  // render, which is why it passed on desktop — but on a phone the navigation
  // can freeze/background the tab inside that window and the cart is lost.
  //
  // Fix: after a load, skip exactly one save — the stale one — so storage is
  // never overwritten with state that predates the load.
  const skipNextSave = useRef(false);

  useEffect(() => {
    if (!cafe) { setCart([]); skipNextSave.current = false; return; }
    try {
      const raw = workspaceStorage.get(CART_KEY(cafe.id));
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>[];
        // Ensure price is a number for each item
        const valid = parsed.map((c) => ({ ...(c as unknown as CartItem), price: Number(c.price) || 0 }));
        skipNextSave.current = true;
        setCart(valid);
      } else {
        skipNextSave.current = true;
        setCart([]);
      }
    } catch { skipNextSave.current = true; setCart([]); }
  }, [cafe]);

  useEffect(() => {
    if (!cafe) return;
    if (skipNextSave.current) { skipNextSave.current = false; return; }
    try { workspaceStorage.set(CART_KEY(cafe.id), JSON.stringify(cart)); } catch { /* ignore */ }
  }, [cart, cafe]);

  const add = (item: MenuItem) => {
    track("add_to_cart", { cafeId: cafe?.id ?? null, props: { item: item.name, price: item.price } });
    setCart(p => {
      const existing = p.find(c => c.id === item.id);
      if (existing) return p.map(c => c.id === item.id ? { ...c, qty: c.qty + 1 } : c);
      return [...p, { ...item, qty: 1 }];
    });
    toast.success(`${item.name} added to cart`);
  };

  const inc = (id: string) => setCart(p => p.map(c => c.id === id ? { ...c, qty: c.qty + 1 } : c));
  const dec = (id: string) => setCart(p => p.map(c => c.id === id ? { ...c, qty: c.qty - 1 } : c).filter(c => c.qty > 0));
  const remove = (id: string) => setCart(p => p.filter(c => c.id !== id));
  const clear = () => {
    // Wipe the persisted per-cafe cart too — otherwise a cart paid from the
    // Orders page resurrects on the next visit (ghost cart, 2026-09-25).
    if (cafe) { try { workspaceStorage.remove(CART_KEY(cafe.id)); } catch { /* ignore */ } }
    setCart([]);
  };

  const total = cart.reduce((s, c) => s + (Number(c.price) || 0) * c.qty, 0);
  const count = cart.reduce((s, c) => s + c.qty, 0);

  const submitOrder = async (opts: { customerName: string; customerPhone?: string; notes?: string; tableNo?: string }) => {
    if (!cafe || !user || cart.length === 0 || ordering) {
      if (!user) toast.error("Please sign in to place an order");
      return null;
    }
    setOrdering(true);
    try {
      // Fail fast and legibly when there is no network. Without this the
      // fetch hangs against a dead socket and the customer is left staring
      // at a spinner on a busy cafe counter with no idea why. (There is no
      // offline outbox — placing an order is a server transaction.)
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const e = new Error("You're offline. Your cart is saved — reconnect to place the order.");
        toast.error(e.message);
        return null;
      }
      const result = await placeOrder({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName: opts.customerName,
        customerPhone: opts.customerPhone ?? null,
        notes: opts.notes ?? null,
        source: "app",
        tableNo: opts.tableNo ?? null,
        cart: cart.map(c => ({ id: c.id, qty: c.qty })),
      });
      setCart([]);
      toast.success(`Order placed · ${fmtMoney(result.totalAmount, cafe?.currency)}`);
      return { id: result.id, total: result.totalAmount };
    } catch (e: unknown) {
      // A network drop mid-flight surfaces as a generic TypeError; give the
      // customer the same actionable message as the offline pre-check.
      const msg = (e as Error)?.message || "";
      const isNetwork = /fetch|network|failed to fetch|load failed/i.test(msg);
      const text = isNetwork
        ? "Connection lost. Your cart is saved — please try again."
        : msg || "Could not place order";
      toast.error(text);
      logger.error("cart", isNetwork ? "order submission failed (network)" : "order submission failed", e);
      return null;
    } finally {
      setOrdering(false);
    }
  };

  return (
    <CartCtx.Provider value={{ cart, add, inc, dec, remove, clear, total, count, submitOrder, ordering }}>
      {children}
    </CartCtx.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartCtx);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
