import { useEffect, useRef, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, ShoppingBag, X, AlertCircle, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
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
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { useOwnerOrders, useOwnerOrderCounts, useUnconfirmedOrders, type OwnerOrder, type OrderItem } from "@/hooks/useOwnerOrders";
import { playNewOrderChime } from "@/lib/sound";
import { useDebouncedCallback } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { PayWithUpiButton } from "@/components/PayWithUpiButton";
import { useQueryClient } from "@tanstack/react-query";
import { fmtMoney } from "@/lib/currency";
import { fmtDate, fmtDateTime } from "@/lib/datetime";

type Status = Database["public"]["Enums"]["order_status"];

const FLOW: { from: Status[]; to: Status; label: string; variant: "outline" | "hero" }[] = [
  { from: ["placed"],            to: "accepted",  label: "Accept",         variant: "hero" },
  { from: ["accepted"],          to: "preparing", label: "Start preparing", variant: "outline" },
  { from: ["preparing"],         to: "ready",     label: "Mark ready",     variant: "outline" },
  { from: ["ready"],             to: "completed", label: "Complete",       variant: "outline" },
];

const TABS: { key: "live" | "completed" | "cancelled"; label: string; statuses?: Status[] }[] = [
  { key: "live",      label: "Live Board" },
  { key: "completed", label: "Completed",   statuses: ["completed"] },
  { key: "cancelled", label: "Cancelled",   statuses: ["cancelled"] },
];

function pillClass(status: Status) {
  if (status === "completed") return "bg-success/10 text-success border-success/20";
  if (status === "cancelled") return "bg-destructive/10 text-destructive border-destructive/20";
  if (status === "ready") return "bg-accent/10 text-accent border-accent/20";
  return "bg-secondary text-muted-foreground border-border";
}

export default function OwnerOrders() {
  const queryClient = useQueryClient();
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [tab, setTab] = useState<"live" | "completed" | "cancelled">("live");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  // Debounce search so filtering doesn't run on every keystroke against
  // potentially 150 orders. 300ms is imperceptible to the user.
  const debouncedSetSearch = useDebouncedCallback((v: string) => setSearch(v), 300);

  const { data: orders = [], isLoading: ordersLoading } = useOwnerOrders(cafe?.id, tab);
  // Unconfirmed = customer placed but never chose a payment method. The live
  // board and KDS ignore these (no ghost notifications); they surface here
  // for a human decision — cancel manually, never auto-cancelled.
  const { data: unconfirmed = [] } = useUnconfirmedOrders(cafe?.id, tab === "live");
  const [showUnconfirmed, setShowUnconfirmed] = useState(true);

  // Filter orders by debounced search term (customer name, order ID, table number)
  const filteredOrders = search.trim()
    ? orders.filter((o: Record<string, unknown>) => {
        const q = search.toLowerCase();
        return (
          String(o.id).toLowerCase().includes(q) ||
          String(o.customer_name ?? "").toLowerCase().includes(q) ||
          String(o.customer_phone ?? "").includes(q) ||
          String(o.table_no ?? "").toLowerCase().includes(q)
        );
      })
    : orders;
  const { data: counts = { live: 0, completed: 0, cancelled: 0, unconfirmed: 0 } } = useOwnerOrderCounts(cafe?.id);

  // Confirmation dialogs (replace browser confirm()/prompt())
  const [cancelDialog, setCancelDialog] = useState<{ open: boolean; orderId: string | null }>({ open: false, orderId: null });
  const [refundDialog, setRefundDialog] = useState<{ open: boolean; order: OwnerOrder | null; label: string; amount: string }>({ open: false, order: null, label: "", amount: "" });
  const [denyRefundDialog, setDenyRefundDialog] = useState<{ open: boolean; orderId: string | null; reason: string }>({ open: false, orderId: null, reason: "" });

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  // In-flight status transitions: id → the status we're advancing to.
  // Guards double-clicks/double-taps on Accept/etc — the second click is a
  // no-op while the RPC is still in flight (previously it double-fired the
  // RPC; on a slow network both landed and the second failed visibly).
  const [advancing, setAdvancing] = useState<Record<string, Status>>({});

  const invalidate = useDebouncedCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["owner-orders", cafe?.id] });
    void queryClient.invalidateQueries({ queryKey: ["owner-order-counts", cafe?.id] });
  }, 500);

  useEffect(() => {
    if (!cafe) return;

    const ch = supabase.channel(`orders:${cafe.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `cafe_id=eq.${cafe.id}` }, (payload) => {
        if (payload.new && payload.eventType === "INSERT") {
          // Chime only for payment-resolved orders — a ghost that the
          // customer abandoned pre-method must stay silent (it lands in
          // the Unconfirmed section instead).
          const inserted = payload.new as OwnerOrder;
          if (inserted.payment_status === "paid" || inserted.payment_method) playNewOrderChime();
        }
        if (payload.new && payload.eventType === "UPDATE") {
          const updated = payload.new as OwnerOrder;
          // Patch EVERY tab's cache for this cafe (the live/completed/
          // cancelled variants share the ["owner-orders", cafeId] prefix —
          // patching only the prefix-less key silently missed the active
          // one, which is why status changes felt slow: they waited for
          // the debounced full refetch).
          queryClient.setQueriesData<OwnerOrder[]>({ queryKey: ["owner-orders", cafe.id] }, (old) =>
            old?.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)),
          );
        }
        // Debounced full refresh: repairs joins on INSERT and keeps tab counts fresh.
        invalidate();
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") invalidate();
      });
    channelRef.current = ch;
    return () => { if (channelRef.current) void supabase.removeChannel(channelRef.current); };
  }, [cafe, invalidate, queryClient]);

  const updateStatus = async (id: string, status: Status) => {
    if (advancing[id]) return; // in flight — ignore the double-tap
    setAdvancing((m) => ({ ...m, [id]: status }));
    queryClient.setQueriesData<OwnerOrder[]>({ queryKey: ["owner-orders", cafe?.id] }, (old) =>
      old?.map((o) => (o.id === id ? { ...o, status } : o)),
    );
    try {
      const { error } = await supabase.rpc("advance_order_workflow", { _order_id: id, _next_status: status });
      if (error) {
        toast.error(error.message);
        invalidate();
      } else {
        invalidate();
      }
    } finally {
      setAdvancing((m) => { const n = { ...m }; delete n[id]; return n; });
    }
  };
  const cancelOrder = (id: string) => {
    setCancelDialog({ open: true, orderId: id });
  };
  const handleCancelConfirm = async () => {
    if (!cancelDialog.orderId) return;
    const orderId = cancelDialog.orderId;
    setCancelDialog({ open: false, orderId: null });
    // setQueriesData (prefix) — the per-tab key is ["owner-orders", cafeId, tab];
    // a plain setQueryData wrote an orphan entry and the optimistic update
    // never applied (2026-09-26 review).
    queryClient.setQueriesData<OwnerOrder[]>({ queryKey: ["owner-orders", cafe?.id] }, (old) =>
      old?.map((o) => (o.id === orderId ? { ...o, status: "cancelled" } : o)),
    );
    const { error } = await supabase.rpc("cancel_order_by_staff", { _order_id: orderId });
    if (error) {
      toast.error(error.message);
      invalidate();
    } else {
      invalidate();
    }
  };
  const denyCancellation = async (id: string) => {
    const { error } = await supabase.rpc("deny_order_cancellation", { _order_id: id });
    if (error) toast.error(error.message);
    else invalidate();
  };
  const handleRefund = (order: OwnerOrder, label: string) => {
    // Default the amount to the full un-refunded balance; the owner may
    // refund a partial amount for online payments.
    const total = Number(order.total_amount ?? 0);
    const already = Number(order.refunded_amount ?? 0);
    setRefundDialog((d) => ({ ...d, open: true, order, label, amount: String(Math.max(total - already, 0)) }));
  };
  const handleRefundConfirm = async () => {
    if (!refundDialog.order) return;
    const order = refundDialog.order;
    const orderId = order.id;
    const total = Number(order.total_amount ?? 0);
    const already = Number(order.refunded_amount ?? 0);
    const remaining = Math.max(total - already, 0);
    const parsed = Number(refundDialog.amount);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > remaining + 0.01) {
      toast.error(`Refund amount must be between 0 and ${fmtMoney(remaining, cafe?.currency)}`);
      return;
    }
    const partial = parsed < remaining - 0.01;
    setRefundDialog({ open: false, order: null, label: "", amount: "" });
    try {
      if (order.payment_status === 'paid' && order.payment_method !== 'cash') {
         const { data: edgeData, error: edgeErr } = await supabase.functions.invoke("razorpay-refund", {
           body: { order_id: orderId, amount: parsed }
         });
         if (edgeErr) {
           // Non-2xx from the edge function (e.g. 409 claim guard): the
           // parsed body carries the real reason, e.g. a concurrent refund
           // already reserved the balance — never retry on those.
           let msg = edgeErr.message;
           try {
             const body = await (edgeErr as { context?: Response }).context?.json();
             if (body && typeof body.error === "string") msg = body.error;
           } catch { /* network-level error, keep generic message */ }
           throw new Error(msg);
         }
         if (edgeData?.error) throw new Error(edgeData.error);
         // The edge function already finalised via record_payment_refund
         // (payment_status='refunded' on full refunds); calling
         // finalize_order_refund here always raised "Not eligible for refund"
         // on the SUCCESS path (found 2026-09-26 review).
         toast.success(partial ? `Partial refund of ${fmtMoney(parsed, cafe?.currency)} processed` : "Refund processed successfully");
         invalidate();
         return;
      }

      // Cash orders: no Razorpay call — the RPC finalises the refund.
      type RpcResponse = { success?: boolean; error?: string };
      const { data, error } = await supabase.rpc('finalize_order_refund', { _order_id: orderId });
      if (error) throw error;
      if (data && !(data as RpcResponse).success) throw new Error((data as RpcResponse).error || "Refund failed");
      toast.success("Refund processed successfully");
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Refund failed");
    }
  };
  const denyRefund = (orderId: string) => {
    setDenyRefundDialog({ open: true, orderId, reason: "" });
  };
  const handleDenyRefundConfirm = async () => {
    if (!denyRefundDialog.orderId) return;
    const reason = denyRefundDialog.reason.trim();
    if (!reason) {
      toast.error("Please provide a reason");
      return;
    }
    const orderId = denyRefundDialog.orderId;
    setDenyRefundDialog({ open: false, orderId: null, reason: "" });
    try {
      type RpcResponse = { success?: boolean; error?: string };
      const { data, error } = await supabase.rpc('deny_refund_request', { _order_id: orderId, _reason: reason });
      if (error) throw error;
      if (data && !(data as RpcResponse).success) throw new Error((data as RpcResponse).error || "Failed to reject refund");
      toast.success("Refund request rejected");
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Rejection failed");
    }
  };

  if (cafeLoading || (ordersLoading && !orders.length)) return <OwnerLayout title="Orders"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;

  return (
    <OwnerLayout title="Orders" subtitle="Live board and order history">
      <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg border border-border/50 mb-6 w-fit">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`px-4 py-2 rounded-md text-sm font-medium transition-all ${tab === t.key ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"}`}>
            {t.label} <span className={`ml-1 text-[11px] font-mono-numbers ${tab === t.key ? "text-muted-foreground" : "opacity-60"}`}>({counts[t.key as keyof typeof counts]})</span>
          </button>
        ))}
      </div>

      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input data-testid="orders-search"
          placeholder="Search by order #, customer name, phone, or table..."
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
            debouncedSetSearch(e.target.value);
          }}
          className="pl-10"
        />
      </div>

      {tab === "live" && unconfirmed.length > 0 && (
        <div className="mb-6 rounded-xl border border-warning/30 bg-warning/5 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowUnconfirmed((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-warning shrink-0" />
              <span className="text-sm font-semibold">
                Unconfirmed — waiting for payment choice ({unconfirmed.length})
              </span>
            </span>
            <span className="text-[11px] text-muted-foreground shrink-0">
              {showUnconfirmed ? "Hide" : "Show"}
            </span>
          </button>
          {showUnconfirmed && (
            <div className="border-t border-warning/20 divide-y divide-border/40">
              <p className="px-4 pt-2 text-[11px] text-muted-foreground">
                The customer left before picking a payment method. Nothing is charged. Cancel manually if they don't return — nothing is auto-cancelled.
              </p>
              {unconfirmed.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold font-mono-numbers text-accent">
                      #{o.id.slice(0, 6).toUpperCase()}
                      <span className="ml-2 font-sans font-medium text-foreground">{o.customer_name}</span>
                    </p>
                    <p className="text-[11px] text-muted-foreground">{fmtDateTime(o.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-sm font-semibold font-mono-numbers">{fmtMoney(Number(o.total_amount), cafe?.currency)}</span>
                    <Button variant="outline" size="sm" className="h-7 text-xs border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => cancelOrder(o.id)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="space-y-3">
        {filteredOrders.length === 0 ? (
          <Card className="p-10 text-center"><ShoppingBag className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" /><p className="text-lg font-semibold">{search.trim() ? "No matching orders" : `No ${tab} orders`}</p>{search.trim() && <p className="text-sm text-muted-foreground mt-1">Try a different search term</p>}</Card>
        ) : (
          filteredOrders.map((o: Record<string, unknown>) => {
            const next = FLOW.find(f => f.from.includes(o.status));
            return (
              <Card key={o.id} data-testid="owner-order-card" className={`p-4 ${o.stuck_reason ? "border-destructive ring-1 ring-destructive/20" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold font-mono-numbers text-accent">#{o.id.slice(0, 6).toUpperCase()}</p>
                      <p className="text-sm font-medium truncate">{o.customer_name}</p>
                      {o.table_no ? (
                        <span className="text-[11px] font-semibold bg-accent/10 text-accent px-2 py-0.5 rounded-md">Dine-in · T{o.table_no}</span>
                      ) : (
                        <span className="text-[11px] font-semibold bg-muted text-muted-foreground px-2 py-0.5 rounded-md">Takeaway</span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{fmtDateTime(o.created_at)} {o.assignee_name && <span className="text-accent font-medium">→ {o.assignee_name}</span>}</p>
                    {o.notes && <p className="text-xs text-muted-foreground mt-1 bg-muted/50 p-1.5 rounded italic">"{o.notes}"</p>}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <p className="text-sm font-semibold font-mono-numbers">{fmtMoney(o.total_amount as number, cafe?.currency)}</p>
                    <div className="flex flex-col items-end gap-1">
                        <span className={`text-[11px] font-semibold tracking-wide px-2 py-1 rounded-md ${
                          o.payment_status === 'paid' ? "bg-success/10 text-success" : (o.status === 'cancelled' ? "bg-muted text-muted-foreground" : "bg-warning/15 text-warning")
                        }`}>
                          {o.payment_status === 'paid' ? 'PAID' : (o.status === 'cancelled' ? 'UNPAID' : (o.payment_method === 'cash' ? 'COLLECT CASH' : 'PAYMENT PENDING'))}
                        </span>
                        {o.payment_status === 'paid' && (
                          <span className="text-[11px] text-muted-foreground">
                            {o.collector_name ? `Collected by ${o.collector_name}` : (o.payment_method === 'cash' ? 'Cash' : 'Online')}
                          </span>
                        )}
                        <span className={`text-[11px] font-semibold px-2 py-1 rounded-md border ${pillClass(o.status as Status)}`}>{o.status}</span>
                      </div>
                    </div>
                </div>

                <div className="mt-3 pt-3 border-t border-border/60 space-y-1">
                  {((o.order_items as OrderItem[] | undefined) ?? []).map((l) => (
                    <div key={l.id} className="flex justify-between text-xs text-muted-foreground">
                      <span>{l.quantity}× {l.name}</span>
                      <span className="font-mono-numbers">{fmtMoney(Number(l.price) * l.quantity, cafe?.currency)}</span>
                    </div>
                  ))}
                </div>

                {/* Refund Section - Contextual Logic */}
                {o.status === 'cancelled' && o.payment_status === 'paid' && !o.refunded_at && (
                  <div className="mt-4 p-3 bg-destructive/5 border border-destructive/10 rounded-lg">
                    {o.refund_workflow_status === 'requested' ? (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 text-warning animate-pulse">
                          <AlertCircle className="w-4 h-4" />
                          <span className="text-xs font-semibold">Customer requested refund</span>
                        </div>
                        <div className="flex gap-2">
                          <Button variant="hero" size="sm" className="flex-1" onClick={() => handleRefund(o, "Approve Refund")}>Approve Refund</Button>
                          <Button variant="outline" size="sm" className="flex-1 border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => denyRefund(o.id)}>Reject Request</Button>
                        </div>
                      </div>
                    ) : o.refund_workflow_status === 'rejected' ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-muted-foreground opacity-60">
                          <X className="w-4 h-4" />
                          <span className="text-xs font-semibold">Refund request rejected</span>
                        </div>
                        <p className="text-xs text-muted-foreground italic mb-2">Reason: "{o.refund_rejection_reason}"</p>
                        <Button variant="outline" size="sm" className="w-full text-xs" onClick={() => handleRefund(o, "Override rejection and Refund anyway")}>Override & Refund Anyway</Button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground mb-2 italic text-center">No refund request initiated by customer yet.</p>
                        <Button variant="outline" size="sm" className="w-full gap-2 border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => handleRefund(o, "Manually Process Refund")}>
                          <AlertCircle className="w-3.5 h-3.5" /> Record Manual Refund
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {o.refunded_at && (
                  <div className="mt-3 p-2.5 bg-destructive/5 border border-destructive/15 rounded-lg flex items-center justify-between">
                    <span className="text-[11px] font-bold text-destructive uppercase">Refunded</span>
                    <span className="text-xs text-muted-foreground italic">by {o.refunded_by_name || 'Staff'} on {fmtDate(o.refunded_at)}</span>
                  </div>
                )}

                <div className="mt-4 flex gap-2 justify-end flex-wrap">
                  {o.payment_status === "pending" && o.status !== "cancelled" && (
                    <PayWithUpiButton
                      orderId={o.id}
                      cafeId={cafe.id}
                      cafeName={cafe.name}
                      customerName={o.customer_name}
                      customerPhone={o.customer_phone}
                      amount={Number(o.total_amount)}
                      size="sm"
                      variant="hero"
                      runnerMode={true}
                      label="Collect Payment"
                      onPaid={() => { invalidate(); }}
                    />
                  )}
                  {o.cancellation_requested && o.status !== 'cancelled' && (
                    <div className="flex-1 flex gap-2 items-center bg-warning/10 p-2 rounded-lg border border-warning/20">
                      <span className="text-[11px] font-semibold text-warning flex-1">Cancellation requested</span>
                      <Button variant="hero" size="sm" className="h-7 text-[11px]" onClick={() => cancelOrder(o.id)}>Approve</Button>
                      <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => denyCancellation(o.id)}>Deny</Button>
                    </div>
                  )}
                  {next && !o.cancellation_requested && (
                    <Button
                      variant={next.variant}
                      size="sm"
                      data-testid={`wf-${next.to}`}
                      onClick={() => updateStatus(o.id, next.to)}
                      disabled={(next.to === "completed" && o.payment_status !== "paid") || o.id in advancing}
                    >
                      {o.id in advancing
                        ? <Loader2 className="w-3 h-3 animate-spin" />
                        : next.label}
                    </Button>
                  )}
                  {o.status !== 'completed' && o.status !== 'cancelled' && !o.cancellation_requested && (
                    <Button variant="ghost" size="sm" onClick={() => cancelOrder(o.id)}><X className="w-3 h-3 mr-1" /> Cancel</Button>
                  )}
                </div>
              </Card>
            );
          })
        )}
      </div>

      <AlertDialog open={cancelDialog.open} onOpenChange={(open) => setCancelDialog((d) => ({ ...d, open, orderId: open ? d.orderId : null }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel order?</AlertDialogTitle>
            <AlertDialogDescription>
              This will cancel the order and notify the customer. If the order was already paid, you can issue a refund afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep order</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancelConfirm}>Yes, cancel</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={refundDialog.open} onOpenChange={(open) => setRefundDialog((d) => ({ ...d, open, order: open ? d.order : null }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{refundDialog.label || "Process refund"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will reverse loyalty points earned on the order. For online (UPI/card) payments the refund is sent through Razorpay. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {(() => {
            const o = refundDialog.order;
            if (!o) return null;
            const isOnline = o.payment_status === 'paid' && o.payment_method !== 'cash';
            const total = Number(o.total_amount ?? 0);
            const already = Number(o.refunded_amount ?? 0);
            const remaining = Math.max(total - already, 0);
            if (!isOnline) return null;
            return (
              <div className="space-y-1.5">
                <label htmlFor="refund-amount" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Refund amount
                </label>
                <Input
                  id="refund-amount"
                  data-testid="refund-amount"
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  max={remaining}
                  step={0.01}
                  value={refundDialog.amount}
                  onChange={(e) => setRefundDialog((d) => ({ ...d, amount: e.target.value }))}
                  className="tabular-nums"
                />
                <p className="text-xs text-muted-foreground">
                  {already > 0 ? `${fmtMoney(already, cafe?.currency)} already refunded · ` : ""}
                  {fmtMoney(remaining, cafe?.currency)} refundable of {fmtMoney(total, cafe?.currency)}. A partial refund leaves the request open for the balance.
                </p>
              </div>
            );
          })()}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRefundConfirm} data-testid="refund-confirm">Refund</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={denyRefundDialog.open} onOpenChange={(open) => setDenyRefundDialog((d) => ({ ...d, open, orderId: open ? d.orderId : null }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject refund request</AlertDialogTitle>
            <AlertDialogDescription>
              Tell the customer why this refund is being rejected. They'll see this message.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <textarea
            className="w-full min-h-[80px] p-3 border border-input rounded-md text-sm"
            placeholder="e.g. Item was already collected"
            value={denyRefundDialog.reason}
            onChange={(e) => setDenyRefundDialog((d) => ({ ...d, reason: e.target.value }))}
            maxLength={500}
            autoFocus
          />
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={handleDenyRefundConfirm} disabled={!denyRefundDialog.reason.trim()}>
              Reject
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
