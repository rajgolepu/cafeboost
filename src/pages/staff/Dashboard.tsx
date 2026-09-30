import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClipboardCheck, Loader2, ShoppingBag, X, Smartphone, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { StaffLayout } from "@/components/StaffLayout";
import { EtaBadge } from "@/components/EtaBadge";
import { PayWithUpiButton } from "@/components/PayWithUpiButton";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useStaffCafe } from "@/hooks/useStaffCafe";
import { useStaffOrders } from "@/hooks/useStaffOrders";
import { useDebouncedCallback } from "@/lib/utils";
import { signOut } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { fmtMoney } from "@/lib/currency";

type Status = Database["public"]["Enums"]["order_status"];
type OrderRow = Database["public"]["Tables"]["orders"]["Row"] & { order_items: { id: string; name: string; price: number; quantity: number }[]; collector_name?: string | null; payment_method?: string | null };

/** What each role sees in their queue. */
const visibleByRole: Record<string, Status[]> = {
  runner: ["placed", "ready"],
  chef: ["accepted", "preparing"],
};

function pillClass(status: Status) {
  if (status === "completed") return "bg-success/15 text-success";
  if (status === "cancelled") return "bg-destructive/15 text-destructive";
  if (status === "ready") return "bg-accent text-accent-foreground";
  return "bg-accent-soft text-accent-foreground";
}

export default function StaffDashboard() {
  const queryClient = useQueryClient();
  const { cafe, assignment, loading: staffLoading } = useStaffCafe();
  const navigate = useNavigate();
  const [cancelDialog, setCancelDialog] = useState<{ open: boolean; orderId: string | null }>({ open: false, orderId: null });
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const role = (assignment?.role ?? "") as string;
  const [forceReady, setForceReady] = useState(false);

  // Safety timeout — prevent infinite spinner if useStaffCafe stalls
  useEffect(() => {
    if (!staffLoading) return;
    const t = setTimeout(() => setForceReady(true), 5000);
    return () => clearTimeout(t);
  }, [staffLoading]);

  // Staff receives orders only when: active + has an open shift + not on break
  const isCheckedIn = assignment?.status === "active" && assignment?.has_open_shift && !assignment?.on_break;

  const { data: orders = [], isLoading: ordersLoading } = useStaffOrders(cafe?.id, isCheckedIn);

  const invalidate = useDebouncedCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["staff-orders", cafe?.id] });
  }, 500);

  useEffect(() => {
    if (!cafe) return;

    const ch = supabase.channel(`staff-orders:${cafe.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `cafe_id=eq.${cafe.id}` }, () => invalidate())
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") invalidate();
      });
    channelRef.current = ch;

    return () => { if (channelRef.current) void supabase.removeChannel(channelRef.current); };
  }, [cafe, invalidate]);

  const visible = useMemo(() => {
    const allowed = role ? (visibleByRole[role] ?? []) : [];
    return (orders as OrderRow[]).filter((o) => allowed.includes(o.status));
  }, [orders, role]);

  // In-flight guard for advance actions — same rationale as the owner board:
  // a double-tap must not double-fire the RPC.
  const [advancing, setAdvancing] = useState<Record<string, boolean>>({});
  const advance = async (order: OrderRow, next: Status) => {
    if (advancing[order.id]) return;
    setAdvancing((m) => ({ ...m, [order.id]: true }));
    try {
      const { error } = await supabase.rpc("advance_order_workflow", { _order_id: order.id, _next_status: next });
      if (error) toast.error(error.message); else toast.success(`Order → ${next}`);
      invalidate();
    } finally {
      setAdvancing((m) => { const n = { ...m }; delete n[order.id]; return n; });
    }
  };
  const cancel = async (id: string) => {
    setCancelDialog({ open: true, orderId: id });
  };

  const handleCancelConfirm = async () => {
    if (!cancelDialog.orderId) return;
    const { error } = await supabase.rpc("cancel_order_by_staff", { _order_id: cancelDialog.orderId });
    if (error) toast.error(error.message); else toast.success("Order cancelled");
    setCancelDialog({ open: false, orderId: null });
    invalidate();
  };

  if ((staffLoading && !forceReady) || (ordersLoading && !orders.length)) return <StaffLayout title="Orders"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></StaffLayout>;

  // If auth is valid but no cafe assignment, show empty state
  if (!assignment) {
    return (
      <StaffLayout title="Orders" subtitle="Not assigned to any cafe">
        <Card className="p-10 text-center">
          <AlertCircle className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">Not assigned to a cafe</p>
          <p className="text-sm text-muted-foreground mt-2">
            Your account is not linked to any cafe as staff. Ask the cafe owner to send you a staff invite code.
          </p>
          <Button variant="hero" className="mt-4" onClick={() => { void signOut(); navigate("/staff/join"); }}>
            Leave portal
          </Button>
        </Card>
      </StaffLayout>
    );
  }

  const title = role === "chef" ? "Kitchen display" : "Runner queue";
  const subtitle = assignment
    ? !assignment.has_open_shift
      ? "Clock in to see orders"
      : assignment.on_break
        ? "On break — orders hidden"
        : `${cafe?.name ?? "Cafe"} · ${visible.length} active`
    : "Not assigned to any cafe";

  const renderOrder = (o: OrderRow) => (
    <Card key={o.id} className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
            <p className="text-sm font-bold text-accent">#{o.id.slice(0, 6).toUpperCase()}</p>
            <p className="text-sm font-semibold truncate">{o.customer_name}</p>
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground">via {o.source}</span>
            {o.table_no && <span className="text-xs bg-muted px-2 py-1 rounded-full">Table {o.table_no}</span>}
            <EtaBadge minutes={o.wait_eta_minutes} etaUpdatedAt={o.eta_updated_at} status={o.status} />
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{new Date(o.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}</p>
          {o.notes && <p className="text-xs text-muted-foreground mt-1 font-medium bg-muted/50 p-1.5 rounded border border-border/50">📝 {o.notes}</p>}
        <div className="flex flex-col items-end gap-1">
          <p className="text-sm font-bold">{fmtMoney(o.total_amount as number, cafe?.currency)}</p>
          <span className={`text-[11px] font-bold uppercase tracking-wider px-2 py-1 rounded-full ${
            o.payment_status === 'paid'
              ? "bg-success/15 text-success"
              : (o.status === 'cancelled' ? "bg-muted text-muted-foreground" : "bg-warning/15 text-warning")
          }`}>
            {o.payment_status === 'paid' ? 'PAID' : (o.status === 'cancelled' ? 'UNPAID' : (o.payment_method === 'cash' ? 'COLLECT CASH' : 'PAYMENT PENDING'))}
          </span>
          {o.payment_status === 'paid' && o.payment_method === 'cash' && o.collector_name && (
            <span className="text-xs text-muted-foreground italic">Collected by {o.collector_name}</span>
          )}
          <span className={`text-xs font-medium px-2 py-1 rounded-full ${pillClass(o.status)}`}>{o.status}</span>
        </div>
      </div>
      <div className="pt-2 border-t border-border space-y-1">
        {(o.order_items || []).map((item) => (
          <div key={item.id} className="flex justify-between text-xs">
            <span className="text-muted-foreground">{item.quantity}× {item.name}</span>
            <span>{fmtMoney(item.price * item.quantity, cafe?.currency)}</span>
          </div>
        ))}
      </div>

      <div className="flex gap-2 justify-end flex-wrap">
        <Button variant="ghost" size="sm" onClick={() => cancel(o.id)}><X className="w-3 h-3 mr-1" /> Cancel</Button>
        {o.status === "placed" && (
          <Button variant="hero" size="sm" onClick={() => advance(o, "accepted")} disabled={!!advancing[o.id]}><ClipboardCheck className="w-3 h-3 mr-1" /> Accept &amp; send to kitchen</Button>
        )}
        {o.payment_status === "pending" && cafe && (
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
            onPaid={() => {
               invalidate();
            }}
          />
        )}
        {o.status === "ready" && (
          <Button
            variant="hero"
            size="sm"
            onClick={() => advance(o, "completed")}
            disabled={o.payment_status !== "paid" || !!advancing[o.id]}
            title={o.payment_status !== "paid" ? "Collect payment before completing" : ""}
          >
            <ClipboardCheck className="w-3 h-3 mr-1" /> Complete
          </Button>
        )}
      </div>
    </Card>
  );

  // Group by stage for display
  const groups: Record<string, OrderRow[]> = {};
  for (const o of visible) {
    const key = o.status === "placed" ? "new"
      : o.status === "accepted" ? "accepted"
      : o.status === "preparing" ? "preparing"
      : "ready";
    (groups[key] ??= []).push(o);
  }

  const labels: Record<string, string> = {
    new: "New orders", accepted: "Sent to kitchen", preparing: "In the kitchen",
    ready: "Ready for runner / Awaiting collection",
  };
  const order = role === "chef"
    ? (["accepted", "preparing"] as const)
    : (["new", "ready"] as const);

  return (
    <StaffLayout title={title} subtitle={subtitle}>
      {visible.length === 0 ? (
        <Card className="p-10 text-center">
          <ShoppingBag className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">All caught up</p>
          <p className="text-sm text-muted-foreground mt-2">
            {role === "chef" ? "New tickets appear here once the runner sends them in." : "New orders, ready dishes & payments appear here in real time."}
          </p>
        </Card>
      ) : (
        <div className="space-y-6">
          {order.map((stage) => {
            const list = groups[stage]; if (!list?.length) return null;
            return (
              <section key={stage}>
                <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                  {labels[stage]} · {list.length}
                </h2>
                <div className="grid gap-3 md:grid-cols-2">{list.map(renderOrder)}</div>
              </section>
            );
          })}
        </div>
      )}

      {/* Cancel Order Confirmation Dialog */}
      <AlertDialog open={cancelDialog.open} onOpenChange={(open) => setCancelDialog({ ...cancelDialog, open })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel Order</AlertDialogTitle>
            <AlertDialogDescription>
              Cancel this order? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancelConfirm}>Cancel Order</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </StaffLayout>
  );
}
