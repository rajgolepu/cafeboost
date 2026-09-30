import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Download, RefreshCcw, Wallet, TrendingUp, Receipt, AlertCircle, XCircle, ShieldCheck, Search } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import { currencySymbol, fmtMoney } from "@/lib/currency";
import { localDateStr } from "@/lib/date";
import { fmtDate, fmtDateTime } from "@/lib/datetime";

type Range = "today" | "week" | "month";
type Kpis = {
  gross_revenue: number; refunded: number; net_revenue: number;
  paid_orders: number; pending_orders: number; failed_orders: number;
  refund_count: number; avg_ticket: number; success_rate: number;
};
type SeriesPoint = { date: string; revenue: number; orders: number; failed: number };
type Method = { method: string; amount: number; count: number };
type PendingRow = { id: string; customer_name: string; total_amount: number; created_at: string; source: string; table_no: string | null };
type RefundRow = { id: string; customer_name: string; total_amount: number; refunded_amount: number; refunded_at: string; refund_id: string; refund_workflow_status?: string };
type FailedRow = { id: string; customer_name: string; customer_phone: string | null; total_amount: number; payment_method: string | null; created_at: string; source: string; table_no: string | null };
type HistoryRow = {
  id: string; customer_name: string; total_amount: number; payment_method: string | null;
  payment_status: string; order_status: string; refunded_amount: number | null;
  created_at: string; paid_at: string | null; refunded_at: string | null;
  source: string; table_no: string | null; invoice_number: string | null;
};
type Recon = {
  paid_unaccepted: { id: string; customer_name: string; total_amount: number; created_at: string }[];
  paid_unaccepted_count: number;
  refunds_in_progress: number;
  paid_then_cancelled: number;
  failed_never_retried: number;
};
type Dashboard = {
  kpis: Kpis; series: SeriesPoint[]; by_method: Method[];
  pending: PendingRow[]; refunds: RefundRow[];
  failed: FailedRow[]; history: HistoryRow[]; history_total: number;
  reconciliation: Recon;
};

type StatusFilter = "all" | "paid" | "pending" | "failed" | "refunded";

const PAYMENT_STATUS_BADGE: Record<string, string> = {
  paid: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  pending: "bg-amber-500/10 text-amber-600 border-amber-500/25",
  failed: "bg-red-500/10 text-red-600 border-red-500/20",
  refunded: "bg-violet-500/10 text-violet-600 border-violet-500/20",
};

const STATUS_PILLS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" },
];

function rangeDates(r: Range): { start: string; end: string } {
  const end = new Date();
  const start = new Date();
  if (r === "today") start.setHours(0, 0, 0, 0);
  if (r === "week") start.setDate(end.getDate() - 6);
  if (r === "month") start.setDate(end.getDate() - 29);
  const fmt = (d: Date) => localDateStr(d);
  return { start: fmt(start), end: fmt(end) };
}

export default function OwnerPayments() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [range, setRange] = useState<Range>("week");
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refundConfirm, setRefundConfirm] = useState<{ id: string; remaining: number; total: number } | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const cur = currencySymbol(cafe?.currency);

  const load = useCallback(async () => {
    if (!cafe) return;
    setLoading(true);
    const { start, end } = rangeDates(range);
    const { data: res, error } = await supabase.rpc("get_payments_dashboard", { _cafe_id: cafe.id, _start: start, _end: end });
    if (error) {
      // Surface a retryable error card instead of spinning forever —
      // data stays null and the guard below never released (2026-09-26).
      toast.error(error.message);
      setData(null);
      setLoading(false);
      return;
    }
    setData(res as Dashboard);
    setLoading(false);
  }, [cafe, range]);

  useEffect(() => { void load(); }, [load]);

  const maxRevenue = useMemo(() => Math.max(1, ...(data?.series ?? []).map((s) => Number(s.revenue))), [data]);

  const filteredHistory = useMemo(() => {
    let rows = data?.history ?? [];
    if (statusFilter !== "all") rows = rows.filter((h) => h.payment_status === statusFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter((h) =>
        h.customer_name?.toLowerCase().includes(q) ||
        h.id.toLowerCase().includes(q) ||
        h.invoice_number?.toLowerCase().includes(q) ||
        (h.table_no ?? "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [data, statusFilter, search]);

  const refund = async (orderId: string) => {
    // Carry the refundable balance when we know it (history rows); the
    // paste-an-ID path defaults to a full refund.
    const row = filteredHistory.find((h) => h.id === orderId);
    const total = Number(row?.total_amount ?? 0);
    const already = Number(row?.refunded_amount ?? 0);
    const remaining = row ? Math.max(total - already, 0) : 0;
    setRefundAmount(remaining > 0 ? String(remaining) : "");
    setRefundConfirm({ id: orderId, remaining, total });
  };
  const handleRefundConfirm = async () => {
    if (!refundConfirm) return;
    const orderId = refundConfirm.id;
    const partial = refundConfirm.remaining > 0 && Number(refundAmount) < refundConfirm.remaining - 0.01;
    const parsed = Number(refundAmount);
    if (refundConfirm.remaining > 0 && (!Number.isFinite(parsed) || parsed <= 0 || parsed > refundConfirm.remaining + 0.01)) {
      toast.error("Refund amount must be between 0 and the refundable balance");
      return;
    }
    setRefundConfirm(null);
    setRefundingId(orderId);
    try {
      const { error } = await supabase.functions.invoke("razorpay-refund", {
        body: { order_id: orderId, ...(partial ? { amount: parsed } : {}) },
      });
      if (error) {
        // Non-2xx: the real reason lives in error.context (Response) — the
        // generic message is useless (2026-09-26 review).
        let msg = (error as Error).message;
        try {
          const body = await (error as { context?: Response }).context?.json();
          if (body && typeof body.error === "string") msg = body.error;
        } catch { /* keep generic */ }
        throw new Error(msg);
      }
      toast.success(partial ? `Partial refund of ₹${parsed.toFixed(2)} initiated` : "Refund initiated");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRefundingId(null);
    }
  };

  const exportCsv = async () => {
    if (!data || !cafe) return;
    // The dashboard history endpoint caps at 200 rows while the UI promised
    // "the full set" — fetch ALL orders for the range via paginated reads
    // (owner RLS covers this table) and apply the same filters client-side.
    const { start, end } = rangeDates(range);
    const endEx = new Date(end + "T00:00:00");
    endEx.setDate(endEx.getDate() + 1);
    const all: Array<Record<string, unknown>> = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error } = await supabase
        .from("orders")
        .select("id, created_at, customer_name, total_amount, refunded_amount, payment_method, payment_status, status, invoice_number, table_no")
        .eq("cafe_id", cafe.id)
        .gte("created_at", start)
        .lt("created_at", localDateStr(endEx))
        .order("created_at", { ascending: false })
        .range(from, from + 999);
      if (error) { toast.error(error.message); return; }
      all.push(...(page ?? []));
      if ((page ?? []).length < 1000) break;
    }
    const searchQ = search.trim().toLowerCase();
    const match = (h: Record<string, unknown>) =>
      (statusFilter === "all" || h.payment_status === statusFilter) &&
      (!searchQ ||
        String(h.customer_name ?? "").toLowerCase().includes(searchQ) ||
        String(h.id).toLowerCase().includes(searchQ) ||
        String(h.invoice_number ?? "").toLowerCase().includes(searchQ) ||
        String(h.table_no ?? "").toLowerCase().includes(searchQ));
    const historyRows = all.filter(match).map((h) => [
      h.created_at, h.customer_name, h.total_amount, h.payment_method ?? "",
      h.payment_status, h.status, h.invoice_number ?? "", h.table_no ?? "",
    ]);
    const rows: unknown[][] = [
      ["Date", "Orders", "Revenue", "Failed"],
      ...data.series.map((s) => [s.date, s.orders, s.revenue, s.failed]),
      [],
      ["Method", "Amount", "Count"],
      ...data.by_method.map((m) => [m.method, m.amount, m.count]),
      [],
      ["Transaction history"],
      ["Created", "Customer", "Amount", "Method", "Payment status", "Order status", "Invoice", "Table"],
      ...historyRows,
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `payments-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
    toast.success(`Payments CSV downloaded (${historyRows.length} transactions)`);
  };

  if (cafeLoading || loading || !data) {
    return <OwnerLayout title="Payments"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;
  }

  const recon = data.reconciliation;
  const reconFlags = [
    recon.paid_then_cancelled > 0 && { label: `${recon.paid_then_cancelled} paid orders were cancelled`, hint: "Refund or resolve these — the customer paid and the order didn't fulfil." },
    recon.refunds_in_progress > 0 && { label: `${recon.refunds_in_progress} refunds stuck mid-flight`, hint: "Refund workflow hasn't completed — follow up." },
    recon.failed_never_retried > 0 && { label: `${recon.failed_never_retried} failed payments never retried`, hint: "Customers whose payment failed and never came back." },
  ].filter(Boolean) as { label: string; hint: string }[];

  return (
    <OwnerLayout
      title="Payments"
      subtitle="Revenue, failures & refunds — settlements live in your Razorpay dashboard"
      action={
        <div className="flex items-center gap-2">
          <select value={range} onChange={(e) => setRange(e.target.value as Range)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
            <option value="today">Today</option>
            <option value="week">7 days</option>
            <option value="month">30 days</option>
          </select>
          <Button variant="outline" size="sm" onClick={exportCsv}><Download className="w-4 h-4 mr-1" /> CSV</Button>
        </div>
      }
    >
      {/* KPI strip */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
        <Card className="p-4">
          <Wallet className="w-4 h-4 text-muted-foreground mb-1" />
          <p className="text-2xl font-bold font-mono-numbers">{cur} {Number(data.kpis.gross_revenue).toFixed(0)}</p>
          <p className="text-xs text-muted-foreground">Gross revenue</p>
        </Card>
        <Card className="p-4">
          <TrendingUp className="w-4 h-4 text-muted-foreground mb-1" />
          <p className="text-2xl font-bold font-mono-numbers">{cur} {Number(data.kpis.net_revenue).toFixed(0)}</p>
          <p className="text-xs text-muted-foreground">Net (after refunds)</p>
        </Card>
        <Card className="p-4">
          <Receipt className="w-4 h-4 text-muted-foreground mb-1" />
          <p className="text-2xl font-bold font-mono-numbers">{data.kpis.paid_orders}</p>
          <p className="text-xs text-muted-foreground">Paid · {data.kpis.success_rate}% success</p>
        </Card>
        <Card className="p-4">
          <AlertCircle className="w-4 h-4 text-muted-foreground mb-1" />
          <p className="text-2xl font-bold font-mono-numbers">{data.kpis.pending_orders}</p>
          <p className="text-xs text-muted-foreground">Awaiting payment</p>
        </Card>
        <Card className={`p-4 ${data.kpis.failed_orders > 0 ? "border-red-500/30" : ""}`}>
          <XCircle className={`w-4 h-4 mb-1 ${data.kpis.failed_orders > 0 ? "text-red-500" : "text-muted-foreground"}`} />
          <p className="text-2xl font-bold font-mono-numbers">{data.kpis.failed_orders}</p>
          <p className="text-xs text-muted-foreground">Failed payments</p>
        </Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Revenue chart — themed hover, no white box */}
        <Card className="p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold">Revenue &amp; failures trend</h2>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-accent inline-block" /> Revenue</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-red-500/70 inline-block" /> Failed</span>
            </div>
          </div>
          <div className="flex items-end gap-1.5 h-48 group" role="img" aria-label="Daily revenue and failed payments">
            {data.series.map((s) => {
              const h = Math.max(2, (Number(s.revenue) / maxRevenue) * 100);
              const failed = Number(s.failed) || 0;
              return (
                <div
                  key={s.date}
                  className="flex-1 flex flex-col items-center gap-1 rounded-lg focus:outline-none focus:ring-2 focus:ring-ring"
                  tabIndex={0}
                  aria-label={`${s.date}: revenue ${cur} ${Number(s.revenue).toFixed(0)}, ${s.orders} orders${failed ? `, ${failed} failed` : ""}`}
                >
                  <div className="w-full flex flex-col justify-end h-full rounded-t-md" style={{ minHeight: 4 }}>
                    {failed > 0 && (
                      <div className="w-full bg-red-500/70 rounded-t-md" style={{ height: `${Math.min(24, failed * 5)}%` }} />
                    )}
                    <div
                      className="w-full bg-accent/30 hover:bg-accent focus-visible:bg-accent transition-colors rounded-b-md"
                      style={{ height: `${Math.max(h - (failed > 0 ? 6 : 0), 2)}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-muted-foreground">{s.date.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Reconciliation */}
        <Card className="p-5">
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2"><ShieldCheck className="w-5 h-5" /> Needs attention</h2>
          {reconFlags.length === 0 && recon.paid_unaccepted_count === 0 ? (
            <div className="text-center py-8">
              <ShieldCheck className="w-10 h-10 text-emerald-500/50 mx-auto mb-2" />
              <p className="text-sm font-medium text-muted-foreground">Everything reconciles. Nothing stuck.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {recon.paid_unaccepted_count > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <p className="text-sm font-semibold">{recon.paid_unaccepted_count} paid orders not accepted by kitchen</p>
                  <p className="text-xs text-muted-foreground mt-1">Money taken, kitchen never started the ticket.</p>
                </div>
              )}
              {reconFlags.map((f, i) => (
                <div key={i} className="rounded-lg border border-border p-3">
                  <p className="text-sm font-semibold">{f.label}</p>
                  <p className="text-xs text-muted-foreground mt-1">{f.hint}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Full transaction history — search + pill filters + scrollable table */}
      <Card className="p-5 mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-bold">
            All transactions
            <span className="text-sm font-normal text-muted-foreground ml-2">
              showing {filteredHistory.length} of {data.history_total}
            </span>
          </h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Customer, invoice, table…"
                className="h-9 rounded-md border border-input bg-background pl-8 pr-3 text-sm w-52"
              />
            </div>
            <Button variant="outline" size="sm" className="h-9" onClick={exportCsv}><Download className="w-4 h-4 mr-1" /> CSV</Button>
          </div>
        </div>

        {/* status pills */}
        <div className="flex items-center gap-1.5 mb-4 overflow-x-auto pb-1" role="tablist" aria-label="Filter transactions by payment status">
          {STATUS_PILLS.map((p) => {
            const count = p.value === "all"
              ? data.history_total
              : (data.history ?? []).filter((h) => h.payment_status === p.value).length;
            const active = statusFilter === p.value;
            return (
              <button
                key={p.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(p.value)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-swift whitespace-nowrap ${
                  active
                    ? "bg-foreground text-background border-foreground"
                    : "bg-background text-muted-foreground border-border hover:border-muted-foreground/40 hover:text-foreground"
                }`}
              >
                {p.label}
                <span className={`text-[10px] font-mono-numbers px-1.5 rounded-full ${active ? "bg-background/20" : "bg-muted"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {filteredHistory.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">No transactions match.</p>
        ) : (
          // overflow-x matters here: the transaction table is ~570px wide, so
          // with only overflow-y the right-hand columns were clipped on a
          // phone with no way to reach them (found 2026-09-12).
          <div className="overflow-y-auto overflow-x-auto max-h-[420px] border border-border rounded-xl">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="text-left text-xs text-muted-foreground bg-muted/95 backdrop-blur border-b border-border">
                  <th className="px-3 py-2.5 font-medium">When</th>
                  <th className="px-3 py-2.5 font-medium">Customer</th>
                  <th className="px-3 py-2.5 font-medium">Amount</th>
                  <th className="px-3 py-2.5 font-medium">Method</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Order</th>
                  <th className="px-3 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((h) => (
                  <tr key={h.id} className="border-b border-border/40 last:border-0 hover:bg-muted/30 transition-smooth">
                    <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtDate(h.created_at)} <span className="text-muted-foreground/60">{new Date(h.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold truncate max-w-36">{h.customer_name}</p>
                      <p className="text-xs text-muted-foreground">{h.source}{h.table_no ? ` · ${h.table_no}` : ""}</p>
                    </td>
                    <td className="px-3 py-2.5 font-bold font-mono-numbers whitespace-nowrap">
                      {cur} {Number(h.total_amount).toFixed(0)}
                      {Number(h.refunded_amount) > 0 && (
                        <span className="block text-xs font-normal text-violet-600">-{cur} {Number(h.refunded_amount).toFixed(0)} refunded</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs capitalize text-muted-foreground">{h.payment_method ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${PAYMENT_STATUS_BADGE[h.payment_status] ?? ""}`}>
                        {h.payment_status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted-foreground">{h.order_status}</td>
                    <td className="px-3 py-2.5 text-right">
                      {h.payment_status === "paid" && (
                        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={refundingId === h.id} onClick={() => refund(h.id)}>
                          {refundingId === h.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Refund"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {filteredHistory.length < data.history_total && (statusFilter !== "all" || search) && (
            <p className="text-xs text-muted-foreground text-center mt-3">
              Filtered from {data.history_total} transactions in this range — export the CSV for the full set.
            </p>
          )}
      </Card>

      <div className="grid lg:grid-cols-2 gap-6 mt-6">
        {/* Failed payments — scrollable */}
        <Card className="p-5">
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2"><XCircle className="w-5 h-5 text-red-500" /> Failed payments <span className="text-sm font-normal text-muted-foreground">({data.failed.length})</span></h2>
          {data.failed.length === 0 ? (
            <p className="text-sm text-muted-foreground">No failed payments in this range. 🎉</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {data.failed.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{f.customer_name} <span className="text-xs text-muted-foreground">· #{f.id.slice(0, 6)}</span></p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDateTime(f.created_at)} · {f.payment_method ?? "gateway"}{f.table_no ? ` · ${f.table_no}` : ""}
                      {f.customer_phone ? ` · ${f.customer_phone}` : ""}
                    </p>
                  </div>
                  <p className="text-sm font-bold text-red-600 shrink-0 font-mono-numbers">{cur} {Number(f.total_amount).toFixed(0)}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Refunds — scrollable */}
        <Card className="p-5">
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2"><RefreshCcw className="w-5 h-5" /> Refunds <span className="text-sm font-normal text-muted-foreground">({data.refunds.length})</span></h2>
          {data.refunds.length === 0 ? (
            <p className="text-sm text-muted-foreground">No refunds in this range.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {data.refunds.map((r) => (
                <div key={r.id} className="rounded-lg border border-border p-3">
                  <div className="flex justify-between gap-2">
                    <p className="text-sm font-semibold truncate">{r.customer_name}</p>
                    <p className="text-sm font-bold text-destructive font-mono-numbers">- {cur} {Number(r.refunded_amount).toFixed(2)}</p>
                  </div>
                  <p className="text-xs text-muted-foreground">{fmtDateTime(r.refunded_at)} · {r.refund_id?.slice(0, 16)}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mt-6">
        {/* Pending — scrollable */}
        <Card className="p-5">
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2"><AlertCircle className="w-5 h-5" /> Pending / unpaid <span className="text-sm font-normal text-muted-foreground">({data.pending.length})</span></h2>
          {data.pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">All orders are settled. 🎉</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {data.pending.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{p.customer_name} <span className="text-xs text-muted-foreground">· #{p.id.slice(0, 6)}</span></p>
                    <p className="text-xs text-muted-foreground">{fmtDateTime(p.created_at)} · {p.source}{p.table_no ? ` · Table ${p.table_no}` : ""}</p>
                  </div>
                  <p className="text-sm font-bold font-mono-numbers">{cur} {Number(p.total_amount).toFixed(2)}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Method split */}
        <Card className="p-5">
          <h2 className="text-lg font-bold mb-4">Payment methods</h2>
          {data.by_method.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet in this range.</p>
          ) : (
            <div className="space-y-3">
              {data.by_method.map((m) => {
                const pct = data.kpis.gross_revenue > 0 ? (Number(m.amount) / Number(data.kpis.gross_revenue)) * 100 : 0;
                return (
                  <div key={m.method}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="capitalize font-semibold">{m.method || "manual"}</span>
                      <span className="text-muted-foreground font-mono-numbers">{cur} {Number(m.amount).toFixed(0)} · {m.count}</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Refund actions on paid orders */}
      <Card className="p-5 mt-6">
        <h2 className="text-lg font-bold mb-3">Issue a refund</h2>
        <p className="text-sm text-muted-foreground mb-4">Search paid orders in the table above, or paste an order ID below.</p>
        <RefundByIdForm onRefund={refund} loading={refundingId} />
      </Card>

      <AlertDialog open={!!refundConfirm} onOpenChange={(open) => { if (!open) setRefundConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Refund this order?</AlertDialogTitle>
            <AlertDialogDescription>
              The refund is sent through Razorpay. Loyalty points earned on it will be reversed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {refundConfirm?.remaining ? (
            <div className="space-y-1.5">
              <label htmlFor="payments-refund-amount" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Refund amount
              </label>
              <Input
                id="payments-refund-amount"
                type="number"
                inputMode="decimal"
                min={0.01}
                max={refundConfirm.remaining}
                step={0.01}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="tabular-nums"
              />
              <p className="text-xs text-muted-foreground">
                {fmtMoney(refundConfirm.total - refundConfirm.remaining, cafe?.currency)} already refunded ·{" "}
                {fmtMoney(refundConfirm.remaining, cafe?.currency)} refundable of {fmtMoney(refundConfirm.total, cafe?.currency)}.
              </p>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRefundConfirm}>Refund</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}

function RefundByIdForm({ onRefund, loading }: { onRefund: (id: string) => void; loading: string | null }) {
  const [id, setId] = useState("");
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (id.trim()) onRefund(id.trim()); }}
      className="flex gap-2 max-w-xl"
    >
      <input
        value={id}
        onChange={(e) => setId(e.target.value)}
        placeholder="Order ID (UUID)"
        className="flex-1 h-10 rounded-md border border-input bg-background px-3 text-sm font-mono"
      />
      <Button type="submit" variant="outline" disabled={!!loading}>
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4 mr-1" />}
        Refund
      </Button>
    </form>
  );
}
