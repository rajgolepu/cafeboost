import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useCart } from "@/lib/cartContext";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { PushEnablePrompt } from "@/components/PushEnablePrompt";
import { PageSkeleton } from "@/components/PageSkeleton";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { ShoppingBag, Check, X, RotateCcw, AlertCircle, ChefHat, Package, Utensils, ReceiptText, CheckCircle2, Smartphone, Star, Clock, Zap, Crown, Banknote, Loader2, Share2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { setActiveCafe, useActiveCafe } from "@/lib/cafeContext";
import { PaymentDialog } from "@/components/PaymentDialog";
import type { Database } from "@/integrations/supabase/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedCallback } from "@/lib/utils";
import { showSystemNotification } from "@/lib/systemNotifications";
import { currencySymbol, fmtMoney } from "@/lib/currency";
import { fmtDate, fmtDateTime } from "@/lib/datetime";
import { logger } from "@/lib/logger";

type OrderRow = Database["public"]["Tables"]["orders"]["Row"];
type Order = OrderRow & {
  cafe?: { name: string; currency: string };
  order_items?: OrderItem[];
  refund_workflow_status?: 'none' | 'requested' | 'refunded' | 'rejected';
  refund_rejection_reason?: string | null;
  priority?: 'low' | 'normal' | 'high' | 'vip';
};
type OrderItem = { id: string; order_id: string; name: string; price: number; quantity: number; menu_item_id: string | null };

const TIMELINE = [
  { key: "placed", label: "Placed", icon: ShoppingBag },
  { key: "accepted", label: "Accepted", icon: CheckCircle2 },
  { key: "preparing", label: "Preparing", icon: ChefHat },
  { key: "ready", label: "Ready", icon: Package },
  { key: "completed", label: "Done", icon: Utensils },
];

const getPriorityBadge = (priority: Order['priority']) => {
  switch (priority) {
    case 'low': return { bg: 'bg-muted', text: 'text-muted-foreground', icon: Clock, label: 'Low' };
    case 'normal': return { bg: 'bg-blue-500/15', text: 'text-blue-600 dark:text-blue-400', icon: Star, label: 'Normal' };
    case 'high': return { bg: 'bg-warning/10', text: 'text-warning', icon: Zap, label: 'High' };
    case 'vip': return { bg: 'bg-purple-500/15', text: 'text-purple-600 dark:text-purple-400', icon: Crown, label: 'VIP' };
    default: return { bg: 'bg-blue-500/15', text: 'text-blue-600 dark:text-blue-400', icon: Star, label: 'Normal' };
  }
};

function LiveETABox({ orderId, etaMinutes, updatedAt }: { orderId: string; etaMinutes: number; updatedAt: string | null }) {
  const [countdown, setCountdown] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!updatedAt) return;
    const calcRemaining = () => {
      const setAt = new Date(updatedAt).getTime();
      const elapsed = (Date.now() - setAt) / 1000 / 60;
      const remaining = Math.max(0, etaMinutes - elapsed);
      return remaining;
    };
    setCountdown(calcRemaining());
    timerRef.current = setInterval(() => setCountdown(calcRemaining()), 30_000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [updatedAt, etaMinutes]);

  if (countdown === null) return (
    <div className="mb-4 px-2">
      <div className="bg-accent-soft/60 border border-accent/20 rounded-xl p-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-accent" />
          <div>
            <p className="text-xs font-bold text-accent-foreground">Estimated Ready Time</p>
            <p className="text-xs text-accent-foreground/70">{etaMinutes} minute{etaMinutes !== 1 ? 's' : ''}</p>
          </div>
        </div>
        <p className="text-xs text-accent-foreground/50">Updated {updatedAt ? new Date(updatedAt).toLocaleTimeString("en-IN", { hour: '2-digit', minute: '2-digit', hour12: true }) : '—'}</p>
      </div>
    </div>
  );
  const isUrgent = countdown <= 2;
  return (
    <div className="mb-4 px-2">
      <div className={`rounded-xl p-3 flex items-center justify-between border ${isUrgent ? 'bg-warning/10 border-warning/30' : 'bg-accent-soft/60 border-accent/20'}`}>
        <div className="flex items-center gap-2">
          <Clock className={`w-4 h-4 ${isUrgent ? 'text-warning animate-pulse' : 'text-accent'}`} />
          <div>
            <p className={`text-xs font-bold ${isUrgent ? 'text-warning-foreground' : 'text-accent-foreground'}`}>Estimated Ready</p>
            {countdown > 0 ? (
              <p className={`text-xs font-bold ${isUrgent ? 'text-warning-foreground/80' : 'text-accent-foreground/80'}`}>
                ~{countdown.toFixed(0)} min remaining
              </p>
            ) : (
              <p className="text-xs font-bold text-success">Ready now!</p>
            )}
          </div>
        </div>
        {updatedAt && (
          <p className={`text-xs ${isUrgent ? 'text-warning-foreground/60' : 'text-accent-foreground/50'}`}>
            Set {new Date(updatedAt).toLocaleTimeString("en-IN", { hour: '2-digit', minute: '2-digit', hour12: true })}
          </p>
        )}
      </div>
    </div>
  );
}

export default function CustomerOrders() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const cafe = useActiveCafe();
  const activeCafe = cafe;
  const { clear: clearCart } = useCart();
  const [paymentOrder, setPaymentOrder] = useState<Order | null>(null);
  const [cancelDialog, setCancelDialog] = useState<{ open: boolean; orderId: string | null }>({ open: false, orderId: null });
  const [refundDialog, setRefundDialog] = useState<{ open: boolean; orderId: string | null }>({ open: false, orderId: null });
  const navigate = useNavigate();

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["customer-orders", user?.id, cafe?.id ?? null],
    queryFn: async () => {
      if (!user) return [];
      let query = supabase.from("orders")
        .select("*, cafe:cafes(name, currency), order_items(*)")
        .eq("customer_user_id", user.id);
      if (cafe?.id) query = query.eq("cafe_id", cafe.id);
      const { data, error } = await query.order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data as unknown as Order[]) || [];
    },
    enabled: !!user,
    // 2026-09 audit fix (P2.6): this page used to triple-refetch — staleTime 0
    // + 15s polling + refetchOnWindowFocus — re-SELECTing 50 orders with
    // nested order_items on every phone tab-switch. Realtime now drives
    // updates (see the channel below); the 60s interval is only a fallback
    // in case a realtime event is ever missed.
    staleTime: 60_000,
    refetchInterval: 30_000, // also the dropped-realtime-socket safety net
  });

  const invalidate = useDebouncedCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["customer-orders", user?.id] });
  }, 500);

  // Per-cafe online-payment availability (cafes without their own Razorpay
  // account offer Pay-at-Counter only). Resolved once per distinct cafe in
  // the list; undefined = still resolving (buttons render, worst case the
  // dialog falls back to counter-only).
  const distinctCafeIds = Array.from(new Set(orders.map((o) => o.cafe_id))).filter(Boolean) as string[];
  // undefined = still resolving (show stable skeleton), true/false = resolved.
  const [onlineByCafe, setOnlineByCafe] = useState<Record<string, boolean | undefined>>({});
  useEffect(() => {
    if (distinctCafeIds.length === 0) return;
    let cancelled = false;
    // Pre-seed with undefined so buttons render in a stable loading state
    // instead of flashing in/out as each cafe resolves.
    setOnlineByCafe((prev) => {
      const next = { ...prev };
      for (const cid of distinctCafeIds) if (!(cid in next)) next[cid] = undefined;
      return next;
    });
    void Promise.all(
      distinctCafeIds.map(async (cid) => {
        const { data } = await supabase.rpc("get_cafe_payment_options", { _cafe_id: cid });
        return [cid, (data as { online_payments?: boolean } | null)?.online_payments === true] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setOnlineByCafe((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    }).catch(() => { /* fall back to counter-only rendering */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders.length, JSON.stringify(distinctCafeIds)]);

  // Realtime: refresh the list the moment the kitchen or cafe changes any of
  // this customer's orders (same channel pattern as FloatingCart). When an
  // order flips to ready/accepted we ALSO fire a native system notification
  // (if permission granted — same one push uses) so the customer sees it
  // even with the tab backgrounded.
  useEffect(() => {
    if (!user) return;
    const sub = supabase
      .channel(`customer_orders_${user.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "orders",
        filter: `customer_user_id=eq.${user.id}`,
      }, (payload) => {
        if (payload.eventType === "UPDATE") {
          const next = payload.new as { status?: string; id?: string } | null;
          // payload.old carries ONLY the primary key (default REPLICA IDENTITY
          // — verified: no FULL on orders), so prev?.status was always
          // undefined here: the ready notification fired on EVERY update of a
          // ready order and the accepted transition never matched. The
          // previous status comes from our cache instead.
          const cached = (queryClient.getQueryData<Order[]>(["customer-orders", user.id]) ?? [])
            .find((o: Order) => o.id === next?.id);
          const prevStatus = cached?.status;
          if (next?.status === "ready" && prevStatus !== "ready") {
            showSystemNotification({
              title: "Your order is ready! ☕",
              body: "Pick up your order at the counter.",
              url: "/app/orders",
              tag: `order-ready-${next.id}`,
            });
          } else if (next?.status === "accepted" && prevStatus === "placed") {
            showSystemNotification({
              title: "Order accepted 🧑‍🍳",
              body: "The kitchen has started preparing your order.",
              url: "/app/orders",
              tag: `order-accepted-${next.id}`,
            });
          }
          // Patch the row directly from the event — the status badge flips
          // within the realtime round trip (~100ms) instead of waiting for
          // the debounced refetch below (~700ms+). The refetch still runs
          // as a repair pass for joined data.
          if (next?.id) {
            queryClient.setQueriesData<Order[]>({ queryKey: ["customer-orders", user?.id] }, (old) =>
              old?.map((o: Order) => (o.id === next.id ? { ...o, ...next } : o)),
            );
          }
        }
        invalidate();
      })
      .subscribe((status) => {
        // A dropped socket used to mean stale status badges until reload —
        // refetch once on the failure states (the poll below is the net).
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") invalidate();
      });
    return () => { void supabase.removeChannel(sub); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const cancelByCustomer = async (id: string) => {
    setCancelDialog({ open: true, orderId: id });
  };

  const handleCancelConfirm = async () => {
    if (!cancelDialog.orderId) return;
    const orderId = cancelDialog.orderId;
    setCancelDialog({ open: false, orderId: null });
    queryClient.setQueriesData({ queryKey: ["customer-orders", user?.id] }, (old: Order[] | undefined) => {
      if (!old) return old;
      return old.map((o: Order) => o.id === orderId ? { ...o, cancellation_requested: true } : o);
    });
    const { error } = await supabase.rpc("cancel_order_by_customer", { _order_id: orderId });
    if (error) {
      toast.error(error.message);
      invalidate();
    } else {
      toast.success("Request sent");
      invalidate();
    }
  };

  const requestRefund = async (id: string) => {
    setRefundDialog({ open: true, orderId: id });
  };

  const handleRefundConfirm = async () => {
    if (!refundDialog.orderId) return;
    const orderId = refundDialog.orderId;
    setRefundDialog({ open: false, orderId: null });
    queryClient.setQueriesData({ queryKey: ["customer-orders", user?.id] }, (old: Order[] | undefined) => {
      if (!old) return old;
      return old.map((o: Order) => o.id === orderId ? { ...o, refund_workflow_status: 'requested' } : o);
    });
    type RefundResponse = { success?: boolean; error?: string };
    const { data, error } = await supabase.rpc("initiate_refund_request", { _order_id: orderId });
    if (error) {
      toast.error(error.message);
      invalidate();
    } else if (data && !(data as RefundResponse).success) {
      toast.error((data as RefundResponse).error || "Unknown error");
      invalidate();
    } else {
      toast.success("Refund request sent");
      invalidate();
    }
  };

  const handleReorder = async (o: Order) => {
    try {
      const { data: cafe, error: cafeError } = await supabase
        .from("cafes_safe")
        .select("id, slug, name")
        .eq("id", o.cafe_id)
        .single();
      if (cafeError || !cafe) throw new Error("Cafe not found");

      const orderItems = o.order_items || [];
      if (orderItems.length === 0) {
        toast.error("No items to reorder");
        return;
      }

      // Fetch LIVE menu items so the cart gets full MenuItem rows (with
      // available, category_id, description, image_url, etc.) — not the
      // stripped snapshot stored on the order. Items removed from the menu
      // are silently skipped with a warning toast.
      const menuItemIds = orderItems
        .map((i) => i.menu_item_id)
        .filter((id): id is string => !!id);

      const { data: liveItems, error: menuErr } = await supabase
        .from("menu_items")
        .select("*")
        .in("id", menuItemIds)
        .eq("available", true);

      if (menuErr) throw menuErr;

      const liveMap = new Map((liveItems ?? []).map((m) => [m.id, m]));
      const skipped: string[] = [];

      const cartItems = orderItems
        .map((i) => {
          const live = i.menu_item_id ? liveMap.get(i.menu_item_id) : null;
          if (!live) { skipped.push(i.name); return null; }
          return { ...live, qty: i.quantity || 1 };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (cartItems.length === 0) {
        toast.error("None of the items from this order are available on the menu anymore.");
        return;
      }
      if (skipped.length > 0) {
        toast.warning(
          `${skipped.join(", ")} ${
            skipped.length === 1 ? "is" : "are"
          } no longer available and ${
            skipped.length === 1 ? "was" : "were"
          } skipped.`
        );
      }

      // Write full MenuItem rows (with qty) to workspace-scoped cart storage.
      // CartProvider reads this key on cafe change and expects the full shape.
      // Lazy import avoids a circular dep at module load time.
      const { workspaceStorage } = await import("@/lib/workspace");
      workspaceStorage.set(`cart:${cafe.id}`, JSON.stringify(cartItems));

      setActiveCafe(cafe);

      sessionStorage.setItem("cafeboost:autoOpenCart", "true");
      navigate(`/app/menu?cafe=${cafe.slug}`);
    } catch (err) {
      logger.error("customer-orders", "reorder error:", err);
      toast.error("Could not reorder — please try again.");
    }
  };

  if (isLoading && !orders.length) return <><PageHeader title="My Orders" /><PageSkeleton variant="list" rows={3} /></>;

  // Guest: show prompt to sign in
  if (!user) {
    return (
      <>
<PageHeader title="My Orders" />
        <div className="text-center py-20 bg-muted/30 rounded-3xl border border-dashed border-border px-6">
          <ShoppingBag className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">Sign in to view orders</p>
          <p className="text-sm text-muted-foreground mt-2 mb-6">Track your order history and reorder easily.</p>
          <Button onClick={() => navigate("/auth?mode=signin&returnTo=/app/orders")}>Sign in</Button>
        </div>
      </>
    );
  }

  return (
    <>
<PageHeader title="My Orders" />
      <div className="px-4">
        <PushEnablePrompt audience="customer" />
      </div>
      <div className="space-y-4 pb-32 px-4">
        {orders.length === 0 ? (
          <div className="text-center py-20 bg-muted/30 rounded-3xl border border-dashed border-border px-6">
            <ShoppingBag className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-xl font-bold">No orders yet</p>
          </div>
        ) : orders.map(o => {
          const currentIdx = TIMELINE.findIndex(t => t.key === o.status);
          const idx = currentIdx === -1 && ["delivered", "completed", "served"].includes(o.status) ? 4 : currentIdx;
          const isPaid = o.payment_status === "paid";

          return (
            <SurfaceCard key={o.id} elevation="interactive" data-testid="order-card" className="p-4 overflow-hidden">
              <div className="flex justify-between items-start mb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold" data-testid="order-short-id">Order #{o.id.slice(0, 6).toUpperCase()}</p>
                    {o.table_no && <span className="text-xs bg-muted px-2 py-1 rounded-full font-medium">Table {o.table_no}</span>}
                    {o.priority && o.priority !== 'normal' && (
                      <span className={`text-xs px-2 py-1 rounded-full font-medium flex items-center gap-1 ${getPriorityBadge(o.priority).bg} ${getPriorityBadge(o.priority).text}`}>
                        {(() => { const Icon = getPriorityBadge(o.priority).icon; return <Icon className="w-3 h-3" />; })()}
                        {getPriorityBadge(o.priority).label}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{fmtDateTime(o.created_at)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold text-accent">{fmtMoney(o.total_amount, o.cafe?.currency)}</p>
                  <span className={`text-xs font-bold px-2 py-1 rounded ${
                    isPaid ? 'bg-success/10 text-success' : (o.status === 'cancelled' ? 'bg-muted text-muted-foreground' : 'bg-warning/10 text-warning')
                  }`}>
                    {o.status === 'cancelled' && !isPaid ? 'UNPAID' : o.payment_status.toUpperCase()}
                  </span>
                </div>
              </div>

              {o.status === "cancelled" ? (
                <div className="bg-destructive/5 border border-destructive/10 rounded-xl p-3 mb-4">
                  <div className="flex items-center gap-2 text-destructive font-bold text-xs mb-1">
                    <X className="w-4 h-4" /> Order Cancelled
                  </div>
                  {isPaid && (
                    <div className="mt-2 pt-2 border-t border-destructive/10">
                      {o.refund_workflow_status === 'requested' ? (
                        <div className="text-xs text-warning font-semibold italic animate-pulse flex items-center gap-2">
                          <RotateCcw className="w-3 h-3" /> Refund pending review
                        </div>
                      ) : o.refund_workflow_status === 'refunded' ? (
                        <div className="text-xs text-success font-bold flex items-center gap-2 uppercase">
                          <Check className="w-3 h-3" /> Amount Refunded
                        </div>
                      ) : o.refund_workflow_status === 'rejected' ? (
                        <div className="space-y-2">
                          <div className="text-xs text-destructive font-bold flex items-center gap-2 uppercase">
                            <X className="w-3 h-3" /> Refund Denied
                          </div>
                          {o.refund_rejection_reason && <p className="text-xs text-muted-foreground italic px-2 py-1 bg-muted rounded text-center border border-destructive/5">"{o.refund_rejection_reason}"</p>}
                          <Button variant="outline" size="sm" className="w-full h-8 text-xs" onClick={() => requestRefund(o.id)}>Request Again</Button>
                        </div>
                      ) : (
                        <Button variant="hero" size="sm" className="w-full h-8" onClick={() => requestRefund(o.id)}>
                          <RotateCcw className="w-3 h-3 mr-1" /> Request Refund
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : o.cancellation_requested ? (
                <div className="bg-warning/5 border border-warning/10 rounded-xl p-3 mb-4 flex items-center gap-2 text-warning font-bold text-xs">
                  <AlertCircle className="w-4 h-4" /> Cancellation Pending
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-1 mb-4" role="list" aria-label="Order status">
                    {TIMELINE.map((step, i) => {
                      const reached = i <= idx;
                      const Icon = step.icon;
                      return (
                        <div key={step.key} role="listitem" className="flex flex-col items-center min-w-0" style={{ width: `${100 / TIMELINE.length}%` }}>
                          <div className={`w-8 h-8 rounded-full grid place-items-center shrink-0 ${reached ? "bg-accent text-accent-foreground shadow-lg shadow-accent/20" : "bg-muted text-muted-foreground"}`}>
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className={`mt-1 font-bold uppercase text-center max-[340px]:text-[7.5px] text-[8.5px] sm:text-[10px] md:text-[11px] leading-tight tracking-tight ${reached ? "text-foreground" : "text-muted-foreground"}`}>{step.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  {o.wait_eta_minutes != null && o.status !== 'completed' && (
                    <LiveETABox orderId={o.id} etaMinutes={o.wait_eta_minutes} updatedAt={o.eta_updated_at} />
                  )}
                </>
              )}

              <div className="space-y-1 mb-4 border-t border-border/50 pt-3">
                {(o.order_items || []).map(item => (
                  <div key={item.id} className="flex justify-between gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate">{item.quantity}× {item.name}</span>
                    <span className="shrink-0 font-mono-numbers">{fmtMoney(item.price * item.quantity, o.cafe?.currency)}</span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 flex-wrap">
                {!isPaid && o.status !== 'cancelled' && (() => {
                  const online = onlineByCafe[o.cafe_id];
                  // Still resolving — render a stable disabled placeholder so
                  // the button doesn't flash in/out as the RPC resolves.
                  if (online === undefined) return (
                    <div className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground bg-muted/40 rounded-md border border-border/40 animate-pulse">
                      <Loader2 className="w-3 h-3 animate-spin" />
                    </div>
                  );
                  if (o.payment_method === 'cash') return online
                    ? <Button variant="outline" size="sm" className="flex-1 h-8 gap-2" onClick={() => setPaymentOrder(o)}>
                        <Smartphone className="w-3 h-3" /> Pay online instead
                      </Button>
                    : <div className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground bg-muted/60 rounded-md border border-border/60">
                        <Banknote className="w-3 h-3" /> Pay at counter
                      </div>;
                  if (online) return (
                    <Button variant="hero" size="sm" className="flex-1 h-8 gap-2" onClick={() => setPaymentOrder(o)}>
                      <Smartphone className="w-3 h-3" /> Pay {fmtMoney(o.total_amount, o.cafe?.currency)}
                    </Button>
                  );
                  return (
                    <div className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground bg-muted/60 rounded-md border border-border/60">
                      <Banknote className="w-3 h-3" /> Pay at counter
                    </div>
                  );
                })()}
                {!o.cancellation_requested && o.status !== "cancelled" && ["placed", "accepted"].includes(o.status) && (
                  <Button variant="outline" size="sm" className="flex-1 text-destructive border-destructive/20 h-8" onClick={() => cancelByCustomer(o.id)}>Cancel</Button>
                )}
                {isPaid && (
                  <Button variant="outline" size="sm" className="flex-1 h-8 gap-2" onClick={() => navigate(`/app/orders/${o.id}/invoice`)}>
                    <ReceiptText className="w-3 h-3" /> Invoice
                  </Button>
                )}
                <Button variant="outline" size="sm" className="flex-1 h-8 gap-1" onClick={() => handleReorder(o)}>
                  <RotateCcw className="w-3 h-3" /> Reorder
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 h-8 gap-1"
                  aria-label="Share order on WhatsApp"
                  onClick={() => {
                    const lines = (o.order_items || []).map((i) => `${i.quantity}× ${i.name}`).join("\n");
                    const text = `My order at ${o.cafe?.name ?? "the cafe"} — #${o.id.slice(0, 6).toUpperCase()}\n${lines}\nTotal: ${fmtMoney(o.total_amount, o.cafe?.currency)}`;
                    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
                  }}
                >
                  <Share2 className="w-3 h-3" /> Share
                </Button>
              </div>
            </SurfaceCard>
          );
        })}
      </div>

      {paymentOrder && (
        <PaymentDialog
          open={!!paymentOrder}
          onOpenChange={(v) => { if (!v) setPaymentOrder(null); }}
          orderId={paymentOrder.id}
          cafeId={paymentOrder.cafe_id}
          cafeName={paymentOrder.cafe?.name}
          amount={paymentOrder.total_amount}
          customerName={paymentOrder.customer_name}
          customerPhone={paymentOrder.customer_phone}
          onlinePayments={onlineByCafe[paymentOrder.cafe_id] === true}
          onPaid={() => {
            // The order was paid from the Orders page — if its items are
            // still in the active-cafe cart (checkout abandoned mid-flow),
            // clear them so the paid items don't resurrect as a ghost cart.
            if (activeCafe?.id === paymentOrder.cafe_id) clearCart();
            setPaymentOrder(null);
            invalidate();
          }}
        />
      )}

      <AlertDialog open={cancelDialog.open} onOpenChange={(open) => setCancelDialog({ ...cancelDialog, open })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Request Cancellation</AlertDialogTitle>
            <AlertDialogDescription>Request cancellation? Staff will review your request before the order is cancelled.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancelConfirm}>Request Cancellation</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={refundDialog.open} onOpenChange={(open) => setRefundDialog({ ...refundDialog, open })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Initiate Refund Request</AlertDialogTitle>
            <AlertDialogDescription>Initiate a refund request for this order? Staff will review your request.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRefundConfirm}>Request Refund</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
