import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Trash2, ShoppingBag, X, Lock, Loader2, ChevronUp, Minus, Plus, UtensilsCrossed, Receipt, ChefHat } from "lucide-react";
import { useCart } from "@/lib/cartContext";
import { useQueryClient } from "@tanstack/react-query";
import { useActiveCafe } from "@/lib/cafeContext";
import { useCafePaymentOptions } from "@/hooks/useCafePaymentOptions";
import { useAuth } from "@/hooks/useAuth";
import { realName, ticketName } from "@/lib/profileDisplay";
import { PaymentDialog } from "@/components/PaymentDialog";
import { placeOrder } from "@/services/orderService";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fmtMoney, currencySymbol } from "@/lib/currency";
import type { Database } from "@/integrations/supabase/types";
import { getTableSessionState, type TableSessionState } from "@/services/tableSessionService";

type OrderRow = Database["public"]["Tables"]["orders"]["Row"];
type MenuItem = Database["public"]["Tables"]["menu_items"]["Row"];

const ORDER_DONE_STATUSES = ["served", "completed", "cancelled"];

export function FloatingCart() {
  const { cart, total, count, remove, clear, inc, dec, add } = useCart();
  const queryClient = useQueryClient();
  const { user, profile, loginSession } = useAuth();
  const cafe = useActiveCafe();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: paymentOpts } = useCafePaymentOptions(cafe?.id);
  const onlinePayments = paymentOpts?.online_payments === true;

  const [tableNo, setTableNo] = useState("");
  // Re-sync tableNo when cafe changes (e.g. QR scan in a different cafe)
  useEffect(() => {
    setTableNo(cafe?.table ?? "");
  }, [cafe?.id, cafe?.table]);
  const lockedTable = cafe?.table ?? "";
  const [expanded, setExpanded] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [paidOrder, setPaidOrder] = useState<{ id: string; total: number } | null>(null);
  const [justAdded, setJustAdded] = useState(false);
  const prevCount = useRef(count);

  // Track last cleared order to handle transition
  const [justPlacedOrder, setJustPlacedOrder] = useState<{ id: string; total: number } | null>(null);

  const [activeOrder, setActiveOrder] = useState<OrderRow | null>(null);
  const [orderItems, setOrderItems] = useState<{ name: string; qty: number }[]>([]);
  const [tableSession, setTableSession] = useState<TableSessionState | null>(null);

  // Expose showCart method for external triggers (like reorder)
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__showCartFloating = () => setExpanded(true);
    return () => { delete (window as unknown as Record<string, unknown>).__showCartFloating; };
  }, []);

  // Auto-open cart when navigating from reorder
  useEffect(() => {
    if (sessionStorage.getItem("cafeboost:autoOpenCart") === "true" && cart.length > 0) {
      sessionStorage.removeItem("cafeboost:autoOpenCart");
      setExpanded(true);
    }
  }, [cart.length]);

  useEffect(() => {
    if (cafe?.table) setTableNo(cafe.table);
  }, [cafe]);

  // Validate the locked table exists and surface the dining session
  // (join code for members, occupancy for everyone else).
  useEffect(() => {
    if (!cafe?.id || !cafe?.table) { setTableSession(null); return; }
    let cancelled = false;
    void getTableSessionState(cafe.id, cafe.table)
      .then((s) => { if (!cancelled) setTableSession(s); })
      .catch(() => { if (!cancelled) setTableSession(null); });
    return () => { cancelled = true; };
  }, [cafe?.id, cafe?.table, user?.id]);

  useEffect(() => {
    if (count > prevCount.current) {
      setJustAdded(true);
      setTimeout(() => setJustAdded(false), 600);
    }
    prevCount.current = count;
  }, [count]);

  // Subscribe to active orders (skip if we just placed an order)
  const justPlacedOrderRef = useRef(justPlacedOrder);
  const expandedRef = useRef(expanded);
  useEffect(() => { justPlacedOrderRef.current = justPlacedOrder; }, [justPlacedOrder]);
  useEffect(() => { expandedRef.current = expanded; }, [expanded]);

  useEffect(() => {
    if (!user || !cafe || justPlacedOrder) return;

    const fetchActiveOrder = async () => {
      const { data } = await supabase
        .from("orders")
        .select("*, order_items(name, quantity)")
        .eq("customer_user_id", user.id)
        .eq("cafe_id", cafe.id)
        .not("status", "in", "(served,completed,cancelled)")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (data) {
        setActiveOrder(data as OrderRow);
        setOrderItems((data as unknown as { order_items?: { name: string; quantity: number }[] }).order_items?.map((i) => ({ name: i.name, qty: i.quantity })) ?? []);
      } else if (count === 0) {
        setActiveOrder(null);
        setOrderItems([]);
      }
    };

    void fetchActiveOrder();

    const sub = supabase.channel(`fc_order_${user.id}_${cafe.id}`)
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "orders",
        filter: `customer_user_id=eq.${user.id}`,
      }, async (payload) => {
        const o = payload.new as OrderRow;
        if (o.cafe_id !== cafe.id) return;

        // If payment marked as paid, clear the justPlacedOrder so it doesn't block future subscriptions
        if (justPlacedOrderRef.current && o.payment_status === 'paid' && o.id === justPlacedOrderRef.current.id) {
          setJustPlacedOrder(null);
        }

        if (ORDER_DONE_STATUSES.includes(o.status)) {
          setActiveOrder(null);
          setOrderItems([]);
          if (expandedRef.current) setExpanded(false);
        } else {
          const { data } = await supabase.from("order_items").select("name, quantity").eq("order_id", o.id);
          setActiveOrder(o);
          setOrderItems(data?.map(i => ({ name: i.name, qty: i.quantity })) ?? []);
        }
      })
      .subscribe();

    return () => { void supabase.removeChannel(sub); };
  }, [user?.id, cafe?.id, !!justPlacedOrder]);

  const hasCart = count > 0;
  const hasActiveOrder = !!activeOrder;
  const showOrderBar = (activeOrder && !hasCart) || justPlacedOrder;

  if (!hasCart && !showOrderBar) return null;

  // Hide cart bar on orders page
  if (location.pathname === "/app/orders") return null;

  if (justPlacedOrder && !hasCart) {
    return (
      <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] left-4 right-4 z-30 pointer-events-none flex items-center max-w-md mx-auto">
        <div className="pointer-events-auto w-full bg-background/95 backdrop-blur-md border border-border rounded-2xl shadow-lg flex items-center justify-between h-12">
          <div className="flex items-center gap-2 pl-3">
            <div className="w-7 h-7 rounded-md bg-accent grid place-items-center">
              <Receipt className="w-3.5 h-3.5 text-accent-foreground" />
            </div>
            <div className="flex flex-col">
              <p className="text-xs font-medium text-muted-foreground">Order placed</p>
              <p className="text-sm font-bold">{fmtMoney(justPlacedOrder.total, cafe?.currency)}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pr-3">
            <button
              onClick={() => setPaidOrder({ id: justPlacedOrder.id, total: justPlacedOrder.total })}
              className="px-4 py-1.5 rounded-md bg-accent text-accent-foreground text-sm font-semibold shadow-sm hover:bg-accent/90 transition-colors"
            >
              Pay Now
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (hasActiveOrder && !hasCart) {
    const isDone = ORDER_DONE_STATUSES.includes(activeOrder.status);
    return (
      <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] left-4 right-4 z-30 pointer-events-none flex items-center max-w-md mx-auto">
        <div className="pointer-events-auto w-full bg-background/95 backdrop-blur-md border border-border rounded-2xl shadow-lg flex items-center justify-between h-12">
          <div className="flex items-center gap-2 pl-3">
            <div className="w-7 h-7 rounded-md bg-accent grid place-items-center">
              {isDone ? (
                <UtensilsCrossed className="w-3.5 h-3.5 text-accent-foreground" />
              ) : (
                <ChefHat className="w-3.5 h-3.5 text-accent-foreground animate-pulse" />
              )}
            </div>
            <div className="flex flex-col">
              <p className="text-xs font-medium text-muted-foreground">Order #{activeOrder.id.slice(0, 6).toUpperCase()}</p>
              <p className="text-sm font-bold capitalize">{activeOrder.status}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pr-3">
            <button onClick={() => navigate("/app/orders")} className="px-4 py-1.5 rounded-md bg-accent text-accent-foreground text-sm font-semibold shadow-sm hover:bg-accent/90 transition-colors">
              View
            </button>
            <button onClick={() => { setActiveOrder(null); setOrderItems([]); }} className="w-7 h-7 rounded-md bg-muted grid place-items-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Cart UI
  return (
    <>
      {/* Collapsed bar - elegant pill, width-aligned to the bottom dock */}
      {!expanded && (
        <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] left-4 right-4 z-30 pointer-events-none flex items-center max-w-md mx-auto">
          <button data-testid="view-cart"
            onClick={() => setExpanded(true)}
            className={`pointer-events-auto w-full flex items-center justify-between h-14 px-4 rounded-2xl shadow-2xl transition-all duration-200 bg-card/95 backdrop-blur-xl border border-border/60 hover:scale-[1.01] ${
              justAdded ? "animate-[wiggle_0.6s_ease-in-out] ring-2 ring-accent/40" : ""
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br bg-accent grid place-items-center shadow-glow">
                  <ShoppingBag className="w-4 h-4 text-accent-foreground" />
                </div>
                <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-foreground text-background text-[11px] font-bold grid place-items-center border-2 border-card">
                  {count}
                </span>
              </div>
              <div className="flex flex-col items-start">
                <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">View cart</span>
                <span className="text-sm font-bold text-foreground tabular-nums">
                  {fmtMoney(total, cafe?.currency)}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-accent text-accent-foreground">
              <span className="text-[11px] font-bold uppercase tracking-wider">Open</span>
              <ChevronUp className="w-3.5 h-3.5" />
            </div>
          </button>
        </div>
      )}

      {/* Expanded sheet - iOS spring slide-up with mesh gradient */}
      {expanded && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-[fadein_180ms_ease-out]"
            onClick={() => setExpanded(false)}
          />
          <div
            className="relative bg-card rounded-t-[28px] shadow-[0_-12px_40px_-12px_rgba(0,0,0,0.3)] border-t border-border/60 max-w-md w-full mx-auto flex flex-col max-h-[88vh] overflow-hidden animate-[sheetup_320ms_cubic-bezier(0.32,1.28,0.32,1)]"
          >
            {/* Subtle warm gradient — soft peach radial at the top of the
                sheet. Replaces the 3-blur-blob "fog" pattern. Deliberately
                uses a PEACH tone (not orange) so it doesn't compete with
                the brand-orange ShoppingBag icon in the header. Wide
                ellipse, low opacity, fades to transparent — adds a quiet
                "lift" without competing with any element. */}
            <div className="absolute top-0 left-0 right-0 h-32 pointer-events-none overflow-hidden rounded-t-[28px]">
              <div className="absolute inset-x-0 -top-8 h-32 bg-[radial-gradient(ellipse_140%_100%_at_50%_0%,#FFD0AC_/_0.45,transparent_70%)]" />
            </div>

            {/* Drag handle — prominent */}
            <div className="flex justify-center pt-3 pb-1.5 shrink-0 relative z-10">
              <div className="w-12 h-1.5 bg-foreground/15 rounded-full" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 shrink-0 relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br bg-accent grid place-items-center shadow-glow">
                  <ShoppingBag className="w-5 h-5 text-accent-foreground" />
                </div>
                <div>
                  <p className="text-sm font-bold text-foreground tracking-tight">{cafe?.name || "Your Cart"}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold mt-0.5">
                    {count} {count === 1 ? "item" : "items"} · {fmtMoney(total, cafe?.currency)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {count > 0 && (
                  <button
                    onClick={clear}
                    className="text-[11px] font-bold text-muted-foreground hover:text-destructive transition-colors px-2 py-1"
                  >
                    Clear
                  </button>
                )}
                <button
                  onClick={() => setExpanded(false)}
                  className="w-9 h-9 rounded-full bg-foreground/[0.06] hover:bg-foreground/10 backdrop-blur-md grid place-items-center transition-colors border border-foreground/5"
                  aria-label="Close cart"
                >
                  <X className="w-4 h-4 text-foreground/70" />
                </button>
              </div>
            </div>

            {/* Items */}
            <div className="flex-1 overflow-y-auto px-4 py-2 relative z-10">
              {cart.length === 0 ? (
                <div className="text-center py-10">
                  <div className="w-16 h-16 rounded-2xl bg-muted/60 grid place-items-center mx-auto mb-3">
                    <ShoppingBag className="w-7 h-7 text-muted-foreground/50" />
                  </div>
                  <p className="text-sm font-bold text-foreground">Your cart is empty</p>
                  <p className="text-xs text-muted-foreground mt-1">Add some coffee or snacks to get started</p>
                </div>
              ) : (
                <div className="space-y-1">
                  {cart.map(c => (
                    <div key={c.id} className="flex items-center justify-between py-2.5 px-3 rounded-xl hover:bg-muted/50 transition-colors group">
                      <div className="min-w-0 flex-1 mr-3">
                        <p className="text-sm font-bold text-foreground truncate">{c.name}</p>
                        <p className="text-[11px] text-muted-foreground font-semibold mt-0.5 tabular-nums">
                          {fmtMoney(Number(c.price), cafe?.currency)} each
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => dec(c.id)}
                          className="w-8 h-8 rounded-full bg-muted hover:bg-muted/70 active:scale-90 grid place-items-center transition-all"
                          aria-label="Decrease"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-sm font-bold w-6 text-center tabular-nums">{c.qty}</span>
                        <button
                          onClick={() => inc(c.id)}
                          className="w-8 h-8 rounded-full bg-accent text-accent-foreground hover:bg-accent/90 active:scale-90 grid place-items-center transition-all shadow-sm"
                          aria-label="Increase"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="text-sm font-bold min-w-[60px] text-right tabular-nums text-foreground ml-2">
                        {fmtMoney(Number(c.price) * c.qty, cafe?.currency)}
                      </span>
                      <button
                        onClick={() => remove(c.id)}
                        className="w-7 h-7 rounded-full hover:bg-destructive/10 grid place-items-center text-muted-foreground hover:text-destructive transition-all ml-1"
                        aria-label="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 pt-3 pb-5 border-t border-border/60 shrink-0 space-y-3 bg-card/80 backdrop-blur-md relative z-10">
              <div className="flex items-center gap-2">
                {lockedTable ? (
                  <>
                    <span className="text-[11px] font-bold bg-accent text-accent-foreground px-3 py-1.5 rounded-full inline-flex items-center gap-1.5">
                      <UtensilsCrossed className="w-3 h-3" /> Dine-in · Table {lockedTable}
                    </span>
                    {tableSession?.join_code && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(tableSession.join_code!);
                          toast.success("Table code copied — share it with friends at this table");
                        }}
                        className="text-[11px] font-bold bg-muted text-foreground px-2.5 py-1.5 rounded-full inline-flex items-center gap-1 hover:bg-muted/70 transition-colors"
                        title="Copy your table code so friends can join this table"
                      >
                        Code {tableSession.join_code}
                      </button>
                    )}
                  </>
                ) : (
                  <span className="text-[11px] font-bold bg-muted text-muted-foreground px-3 py-1.5 rounded-full inline-flex items-center gap-1.5">
                    📦 Takeaway
                  </span>
                )}
                <div className="ml-auto text-right">
                  <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Total</p>
                  <p className="text-base font-bold text-foreground tabular-nums">
                    {fmtMoney(total, cafe?.currency)}
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 h-11 text-xs font-bold rounded-xl"
                  onClick={() => { setExpanded(false); navigate("/app/menu"); }}
                >
                  + Add More
                </Button>
                {count > 0 && (
                  <Button data-testid="pay-online"
                    variant="default"
                    size="sm"
                    className="flex-[1.5] h-11 text-xs font-bold rounded-xl bg-gradient-to-r bg-accent text-accent-foreground hover:from-accent/90 hover:to-amber-500/90 shadow-glow active:scale-[0.98] transition-all"
                    onClick={user ? handleCheckout : () => { setExpanded(false); navigate("/auth?mode=signin&returnTo=/app"); }}
                    disabled={placing}
                  >
                    {placing ? <Loader2 className="w-4 h-4 animate-spin" /> : user ? `Pay ${fmtMoney(total, cafe?.currency)}` : "Sign in to Pay"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Payment dialog */}
      {paidOrder && (
        <PaymentDialog
          open={!!paidOrder}
          onOpenChange={v => {
            if (!v) {
              setPaidOrder(null);
              setExpanded(false);
              clear();
              navigate("/app/orders");
            }
          }}
          orderId={paidOrder.id}
          cafeId={cafe?.id ?? ""}
          cafeName={cafe?.name ?? "Cafe"}
          amount={paidOrder.total}
          customerName={ticketName(profile?.full_name, profile?.phone)}
          customerPhone={profile?.phone}
          onlinePayments={onlinePayments}
          onPaid={() => {
            setPaidOrder(null);
            setJustPlacedOrder(null);
            clear();
            navigate("/app/orders");
          }}
        />
      )}
    </>
  );

  async function handleCheckout() {
    if (!user) {
      toast.error("Please sign in to place an order");
      navigate("/auth?mode=signin&returnTo=/app");
      return;
    }
    if (placing || !cafe) return;
    // Final client gate: the scanned table must be one of the cafe's real
    // tables. The DB rejects invalid tables anyway; this gives the user a
    // friendly message instead of a 400 toast.
    if (lockedTable && tableSession && tableSession.exists === false) {
      toast.error("Table " + lockedTable + " doesn't exist at this cafe. Please scan the cafe QR or ask staff.");
      return;
    }
    // Prune sold-out/deleted items BEFORE submitting (2026-09-26 review):
    // the cart is a localStorage snapshot; without this the customer hits a
    // raw DB error at the RPC instead of a friendly removal.
    let items = cart;
    try {
      const { data: liveItems } = await supabase
        .from("menu_items")
        .select("id, available")
        .in("id", cart.map((c) => c.id))
        .eq("cafe_id", cafe.id);
      if (liveItems) {
        const live = new Map(liveItems.map((d) => [d.id, d.available === true]));
        const drop = cart.filter((c) => live.get(c.id) !== true);
        for (const c of drop) remove(c.id);
        if (drop.length) {
          toast.error(`${drop.map((c) => c.name).join(", ")} no longer available — removed from cart`);
          return;
        }
      }
      items = cart;
    } catch { /* network hiccup — let the RPC be the backstop */ }
    setPlacing(true);
    try {
      const result = await placeOrder({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName: ticketName(profile?.full_name, profile?.phone),
        customerPhone: profile?.phone ?? null,
        cart: items.map(c => ({ id: c.id, qty: c.qty })),
        source: lockedTable ? "table" : "app",
        tableNo: tableNo.trim() || null,
        loginSession,
      });
      if (result) {
        // Points change on placement — keep loyalty cards fresh (2026-09-26).
        void queryClient.invalidateQueries({ queryKey: ["loyalty"] });
        void queryClient.invalidateQueries({ queryKey: ["loyalty-membership"] });
        // Save cart items before clearing, then show payment dialog
        const orderTotal = result.totalAmount;
        setExpanded(false);
        setJustPlacedOrder({ id: result.id, total: orderTotal });
        setPaidOrder({ id: result.id, total: orderTotal });
      }
    } catch (e: unknown) {
      toast.error((e as Error).message || "Could not place order");
    } finally {
      setPlacing(false);
    }
  }
}
