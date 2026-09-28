import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { OwnerLayout } from "@/components/OwnerLayout";
import { OnboardingChecklist } from "@/components/OnboardingChecklist";
import { PushEnablePrompt } from "@/components/PushEnablePrompt";
import { SubscriptionBanner } from "@/components/SubscriptionBanner";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { MetricTile } from "@/components/design-system/MetricTile";
import { BentoGrid, BentoItem } from "@/components/design-system/BentoGrid";
import { Button } from "@/components/ui/button";
import { IndianRupee, ShoppingBag, TrendingUp, Users, Clock, Coffee, Calendar, BarChart3, ChefHat, Loader2, RefreshCw, AlertTriangle, CheckCircle2, Info, Lightbulb, Utensils, UserCheck, ChevronDown, ChevronUp, Timer } from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import {
  ResponsiveContainer, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  BarChart, Bar, Line, ComposedChart, LabelList, Cell
} from "recharts";
import { format, subDays } from "date-fns";
import { Progress } from "@/components/ui/progress";
import { currencySymbol } from "@/lib/currency";
import { logger } from "@/lib/logger";

type Range = "7d" | "30d" | "90d";

type SeriesEntry = { date: string; orders: number; revenue: number };
type TopItem = { name: string; qty: number; revenue: number };
type StaffEntry = { role: string; staff_name: string; orders_handled: number; avg_prep_minutes: number };
type PeakSlot = { slot: string; hour: number; orders: number; revenue: number };
type DowEntry = { day: number; day_name: string; revenue: number; orders: number };
type Compare = { revenue: number; orders: number; avg_ticket: number; new_customers: number };
type Insight = { kind: string; severity: "good" | "warn" | "info"; title: string; detail: string };
type TableUsage = { table_no: string; orders: number; revenue: number; avg_items: number; share: number };
type CustomerStats = { repeat_rate: number; repeat_customers: number; total_customers: number; churned_regulars: number; top: { name: string; orders: number; spend: number }[] };
type MenuPerf = { name: string; qty: number; revenue: number; available: boolean };
type Ops = { accept_minutes: number; prep_minutes: number; serve_minutes: number; failed_payments: number; cancellations: number };

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ACCENT = "hsl(var(--accent))";
const MUTED = "hsl(var(--muted-foreground))";
const BORDER = "hsl(var(--border))";

const fmtCurrency = (n: number, currency = "INR") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(n) || 0);

// delta % between current and previous period values, null when there's
// no baseline to compare against yet
const deltaPct = (curr: number, prev: number): number | undefined =>
  prev > 0 ? Math.round(((curr - prev) / prev) * 1000) / 10 : undefined;

// ── shared themed tooltip (recharts default = the ugly white box) ─────
type TooltipEntry = { dataKey?: string | number; color?: string; value?: number | string };
type TooltipFormat = (value: number) => string;

function ChartTooltip({
  active, payload, label, formats = {},
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  formats?: Record<string, TooltipFormat>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover border border-border rounded-xl shadow-elegant px-3 py-2 text-xs font-semibold max-w-56">
      {label !== undefined && <p className="text-foreground font-bold mb-1.5">{String(label)}</p>}
      <div className="space-y-1">
        {payload.map((p, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground capitalize text-[11px]">
              <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
              {String(p.dataKey)}:
            </span>
            <span className="text-foreground font-bold font-mono-numbers">
              {p.value === undefined || p.value === null
                ? "—"
                : (formats[String(p.dataKey)] ?? ((v: number) => String(v)))(Number(p.value))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── insights: one compact card, severity-ordered, expandable ──────────
const SEVERITY_ICON = { good: CheckCircle2, warn: AlertTriangle, info: Info } as const;
const SEVERITY_TONE = { good: "text-emerald-500", warn: "text-amber-500", info: "text-accent" } as const;
const SEVERITY_ORDER = { warn: 0, good: 1, info: 2 } as const;

function InsightRow({ insight }: { insight: Insight }) {
  const Icon = SEVERITY_ICON[insight.severity] ?? Info;
  return (
    <div className="flex items-start gap-2.5 py-2 min-w-0">
      <Icon className={`w-3.5 h-3.5 mt-[3px] shrink-0 ${SEVERITY_TONE[insight.severity] ?? ""}`} />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-foreground leading-snug truncate">{insight.title}</p>
        <p className="text-[11px] text-muted-foreground leading-snug line-clamp-1">{insight.detail}</p>
      </div>
    </div>
  );
}

// ── staff performance row with mini bar ───────────────────────────────
function StaffRow({ s }: { s: StaffEntry }) {
  const maxOrders = 50;
  const barW = Math.min(100, (s.orders_handled / maxOrders) * 100);
  return (
    <div className="flex items-center justify-between py-3 border-b border-border/40 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-accent/10 border border-accent/10 flex items-center justify-center shrink-0">
            <span className="text-xs font-bold text-accent">{s.staff_name.charAt(0).toUpperCase()}</span>
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-sm text-foreground truncate">{s.staff_name}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{s.role} · {s.orders_handled} orders</p>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-4 shrink-0 ml-4">
        <div className="w-20 h-1.5 bg-muted rounded-full overflow-hidden hidden sm:block">
          <div className="h-full bg-accent rounded-full transition-all duration-700" style={{ width: `${barW}%` }} />
        </div>
        <div className="text-right min-w-[56px]">
          <p className="font-semibold text-sm">{s.avg_prep_minutes > 0 ? `${s.avg_prep_minutes.toFixed(1)}m` : '—'}</p>
          <p className="text-[11px] text-muted-foreground">avg prep</p>
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { cafe, loading, refresh: refreshCafe } = useOwnerCafe();
  const [range, setRange] = useState<Range>("7d");
  const [loadingStats, setLoadingStats] = useState(true);
  const [rpcData, setRpcData] = useState<Record<string, unknown> | null>(null);
  const [showAllInsights, setShowAllInsights] = useState(false);
  const navigate = useNavigate();
  const currency = cafe?.currency ?? "INR";

  useEffect(() => { document.title = "Dashboard — CafeBoost"; }, []);
  useEffect(() => {
    if (!loading && !cafe) navigate("/for-cafes/auth", { replace: true });
  }, [cafe, loading, navigate]);

  const { startDate, endDate } = useMemo(() => {
    const days = range === "7d" ? 6 : range === "30d" ? 29 : 89;
    const end = new Date();
    return { startDate: format(subDays(end, days), "yyyy-MM-dd"), endDate: format(end, "yyyy-MM-dd") };
  }, [range]);

  const [refreshing, setRefreshing] = useState(false);

  const fetchAnalytics = useCallback(async () => {
    if (!cafe) return;
    setLoadingStats(true);
    try {
      const { data, error } = await supabase.rpc("get_owner_analytics", {
        _cafe_id: cafe.id,
        _start: startDate,
        _end: endDate,
      });
      if (error) {
        logger.error("dashboard", "[Dashboard] analytics error:", error);
        toast.error("Failed to load dashboard data. Please try again later.");
      } else {
        setRpcData(data);
      }
    } catch (err) {
      logger.error("dashboard", "[Dashboard] unexpected error fetching analytics:", err);
      toast.error("An unexpected error occurred while loading analytics.");
    } finally {
      setLoadingStats(false);
    }
  }, [cafe, startDate, endDate]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const { error } = await supabase.rpc("refresh_cafe_analytics");
      if (error) {
        toast.error("Failed to refresh analytics");
        logger.error("dashboard", "error", error);
      } else {
        await fetchAnalytics();
        toast.success("Analytics updated");
      }
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  const k = (rpcData?.kpis as Record<string, unknown>) ?? {};
  const compare: Compare = (rpcData?.compare as Compare) ?? { revenue: 0, orders: 0, avg_ticket: 0, new_customers: 0 };
  const insights: Insight[] = (rpcData?.insights as Insight[]) ?? [];
  const series: SeriesEntry[] = ((rpcData?.series as unknown[]) ?? []).map((s: Record<string, unknown>) => ({
    date: String(s.date).slice(0, 10),
    orders: Number(s.orders ?? 0),
    revenue: Number(s.revenue ?? 0),
  }));
  const staffPerf: StaffEntry[] = ((rpcData?.staff_performance as StaffEntry[]) ?? []);
  const peakHours: PeakSlot[] = ((rpcData?.peak_hours as PeakSlot[]) ?? []);
  const dowData: DowEntry[] = ((rpcData?.dow_pattern as unknown[]) ?? []).map((d: Record<string, unknown>) => ({
    day: Number(d.day),
    revenue: Number(d.revenue),
    orders: Number(d.orders),
    day_name: DOW[Number(d.day)] ?? String(d.day),
  }));
  const tableUsage: TableUsage[] = (rpcData?.table_usage as TableUsage[]) ?? [];
  const customerStats: CustomerStats = (rpcData?.customers as CustomerStats) ?? { repeat_rate: 0, repeat_customers: 0, total_customers: 0, churned_regulars: 0, top: [] };
  const menuPerf: MenuPerf[] = (rpcData?.menu_performance as MenuPerf[]) ?? [];
  const ops: Ops = (rpcData?.ops as Ops) ?? { accept_minutes: 0, prep_minutes: 0, serve_minutes: 0, failed_payments: 0, cancellations: 0 };

  const avgPrep = Number(rpcData?.avg_prep_time_minutes ?? 0);
  const cancelRate = Number(rpcData?.cancellation_rate ?? 0);
  const ltv = Number(rpcData?.customer_ltv ?? 0);

  // period-over-period deltas for the KPI tiles
  const revenueDelta = deltaPct(Number(k.revenue ?? 0), Number(compare.revenue ?? 0));
  const ordersDelta = deltaPct(Number(k.orders ?? 0), Number(compare.orders ?? 0));
  const ticketDelta = deltaPct(Number(k.avg_ticket ?? 0), Number(compare.avg_ticket ?? 0));
  const newCustDelta = deltaPct(Number(k.new_customers ?? 0), Number(compare.new_customers ?? 0));

  const zeroSellers = menuPerf.filter((m) => m.qty === 0 && m.available);
  const sellers = menuPerf.filter((m) => m.qty > 0).sort((a, b) => b.qty - a.qty);
  const maxSellerQty = Math.max(1, ...sellers.map((m) => m.qty));

  // insights: warnings first, then good news, then context
  const sortedInsights = [...insights].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3));
  const visibleInsights = showAllInsights ? sortedInsights : sortedInsights.slice(0, 4);

  // hourly → 4 dayparts (per-hour bars repeat the same slot labels and
  // get noisy; one bar per part of the day reads instantly)
  const dayparts = useMemo(() => {
    const parts = [
      { slot: "Morning", hint: "6a–12p", orders: 0, revenue: 0 },
      { slot: "Afternoon", hint: "12p–5p", orders: 0, revenue: 0 },
      { slot: "Evening", hint: "5p–10p", orders: 0, revenue: 0 },
      { slot: "Late", hint: "10p–6a", orders: 0, revenue: 0 },
    ];
    for (const p of peakHours) {
      const h = p.hour;
      const idx = h >= 22 || h < 6 ? 3 : h < 12 ? 0 : h < 17 ? 1 : 2;
      parts[idx].orders += p.orders;
      parts[idx].revenue += p.revenue;
    }
    return parts;
    // peakHours is a fresh cast of rpcData on every render; depend on the
    // stable rpcData object instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rpcData]);
  const busiest = peakHours.length > 0
    ? peakHours.reduce((a, b) => (b.orders > a.orders ? b : a))
    : null;

  // Pending orders
  const [pendingCount, setPendingCount] = useState(0);
  useEffect(() => {
    if (!cafe) return;
    void supabase
      .from("orders")
      .select("*", { count: "exact", head: true })
      .eq("cafe_id", cafe.id)
      .not("status", "in", "(completed,cancelled)")
      .then(({ count }) => setPendingCount(count ?? 0));
  }, [cafe]);

  const chartData = series.map((s) => ({ ...s, label: format(new Date(s.date), range === "7d" ? "EEE" : "MMM d") }));
  const money = (v: number) => fmtCurrency(v, currency);

  if (loading) return <div className="min-h-screen grid place-items-center bg-background"><Loader2 className="w-6 h-6 animate-spin text-accent" /></div>;

  return (
    <OwnerLayout title={`Welcome back${cafe?.name ? `, ${cafe.name}` : ""}`} subtitle="Here's what's happening across your cafe.">
      <PushEnablePrompt cafeId={cafe?.id} audience="owner" />
      {/* Don't show the trial countdown until the cafe is actually live —
          while onboarding is incomplete the customer-facing menu still
          shows "This cafe isn't ready for orders yet", so a "13 days
          left" banner contradicts reality and tricks owners into thinking
          they're live. */}
      {cafe && cafe.onboarding_completed && <SubscriptionBanner />}
      {cafe && !cafe.onboarding_completed && (
        <OnboardingChecklist cafe={cafe} onCompleted={() => { void refreshCafe(); void fetchAnalytics(); }} />
      )}

      {/* Period selector */}
      <div className="flex items-center justify-between gap-2 mb-6">
        <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg border border-border/50">
          {(["7d", "30d", "90d"] as Range[]).map(r => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-swift ${
                range === r
                  ? "bg-card text-foreground shadow-soft"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {r === "7d" ? "7 Days" : r === "30d" ? "30 Days" : "90 Days"}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 text-xs gap-1.5 font-medium rounded-lg"
          onClick={handleRefresh}
          disabled={refreshing}
        >
          {refreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Sync data
        </Button>
      </div>

      {/* KPI tiles — with period-over-period deltas */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <MetricTile
          label="Revenue"
          value={loadingStats ? "—" : money(Number(k.revenue ?? 0))}
          sub={`paid orders · ${range}`}
          icon={IndianRupee}
          to="/owner/orders"
          loading={loadingStats}
          growthPct={revenueDelta}
        />
        <MetricTile
          label="Orders"
          value={loadingStats ? "—" : k.orders ?? 0}
          sub={`${pendingCount} pending`}
          icon={ShoppingBag}
          to="/owner/orders"
          growthPct={ordersDelta}
          loading={loadingStats}
        />
        <MetricTile
          label="Avg Ticket"
          value={loadingStats ? "—" : money(Number(k.avg_ticket ?? 0))}
          sub="per paid order"
          icon={TrendingUp}
          growthPct={ticketDelta}
          loading={loadingStats}
        />
        <MetricTile
          label="New Customers"
          value={loadingStats ? "—" : k.new_customers ?? 0}
          sub="first-time buyers"
          icon={Users}
          to="/owner/customers"
          growthPct={newCustDelta}
          loading={loadingStats}
        />
      </div>

      <BentoGrid cols={3}>
        {/* Insights — one compact summary card, not a wall of cards */}
        {sortedInsights.length > 0 && (
          <BentoItem colSpan={3}>
            <SurfaceCard className="p-5">
              <div className="flex items-center justify-between mb-1">
                <h2 className="text-sm font-semibold flex items-center gap-2 text-foreground">
                  <Lightbulb className="w-4 h-4 text-accent" /> Insights
                  <span className="text-[11px] font-medium text-muted-foreground bg-muted/60 border border-border/40 px-2 py-0.5 rounded-full">
                    {sortedInsights.length}
                  </span>
                </h2>
                {sortedInsights.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllInsights(v => !v)}
                    className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-swift"
                  >
                    {showAllInsights ? "Show less" : `Show all ${sortedInsights.length}`}
                    {showAllInsights ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                )}
              </div>
              <div className="grid lg:grid-cols-2 gap-x-10">
                {visibleInsights.map((ins, i) => <InsightRow key={i} insight={ins} />)}
              </div>
            </SurfaceCard>
          </BentoItem>
        )}

        {/* Revenue + Orders Chart */}
        <BentoItem colSpan={2}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold flex items-center gap-2 text-foreground">
                  <BarChart3 className="w-4 h-4 text-accent" /> Revenue &amp; Orders Trend
                </h2>
                <div className="flex items-center gap-4 text-[11px] font-medium text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent inline-block" />
                    Revenue
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-muted-foreground inline-block" />
                    Orders
                  </span>
                </div>
              </div>

              {chartData.length === 0 ? (
                <div className="py-20 text-center">
                  <BarChart3 className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No orders in this period yet.</p>
                </div>
              ) : (
                <div className="h-64 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 5, right: 5, bottom: 5, left: -18 }}>
                      <defs>
                        <linearGradient id="revG" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ACCENT} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={ACCENT} stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={BORDER} strokeDasharray="3 3" vertical={false} opacity={0.3} />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                      <YAxis yAxisId="revenue" orientation="left" tick={{ fontSize: 10, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} tickFormatter={(v) => `${currencySymbol(currency)}${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                      <YAxis yAxisId="orders" orientation="right" tick={{ fontSize: 10, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip
                        cursor={{ stroke: BORDER, strokeDasharray: "3 3" }}
                        content={<ChartTooltip formats={{ revenue: money }} />}
                      />
                      <Area yAxisId="revenue" type="monotone" dataKey="revenue" stroke={ACCENT} fill="url(#revG)" strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
                      <Line yAxisId="orders" type="monotone" dataKey="orders" stroke={MUTED} strokeWidth={2} dot={{ r: 2.5, fill: MUTED }} activeDot={{ r: 4 }} strokeLinecap="round" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Quick Health Metrics + ops pace */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4">Quick Health Metrics</h2>
              <div className="space-y-4.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-muted-foreground">Accept → kitchen</span>
                    <span className="text-xs font-semibold">{ops.accept_minutes > 0 ? `${ops.accept_minutes}m` : '—'}</span>
                  </div>
                  <Progress value={ops.accept_minutes > 0 ? Math.min(100, (ops.accept_minutes / 10) * 100) : 0} className="h-1.5" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-muted-foreground">Avg prep time</span>
                    <span className="text-xs font-semibold">{avgPrep > 0 ? `${avgPrep.toFixed(1)}m` : '—'}</span>
                  </div>
                  <Progress value={avgPrep > 0 ? Math.min(100, (avgPrep / 20) * 100) : 0} className="h-1.5" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-muted-foreground">Cancellation rate</span>
                    <span className="text-xs font-semibold text-destructive">{cancelRate > 0 ? `${cancelRate}%` : '—'}</span>
                  </div>
                  <Progress value={cancelRate} className="h-1.5 [&>div]:bg-destructive" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-medium text-muted-foreground">Customer LTV</span>
                    <span className="text-xs font-semibold">{ltv > 0 ? money(ltv) : '—'}</span>
                  </div>
                  <Progress value={ltv > 0 ? Math.min(100, (ltv / 2500) * 100) : 0} className="h-1.5" />
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-border/40 grid grid-cols-2 gap-3">
              <div className="bg-secondary/60 rounded-lg p-3 text-center">
                <p className="text-[11px] text-muted-foreground font-medium">Orders / Day</p>
                <p className="text-lg font-bold font-mono-numbers mt-1 text-foreground">
                  {chartData.length > 0 ? ((k.orders ?? 0) / chartData.length).toFixed(1) : '—'}
                </p>
              </div>
              <div className="bg-secondary/60 rounded-lg p-3 text-center">
                <p className="text-[11px] text-muted-foreground font-medium">Rev / Day</p>
                <p className="text-lg font-bold font-mono-numbers mt-1 text-foreground">
                  {chartData.length > 0 ? money(Number(k.revenue ?? 0) / chartData.length) : '—'}
                </p>
              </div>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Peak times — 4 daypart bars, values printed on top */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Clock className="w-4 h-4 text-accent" /> When You&apos;re Busy
                </h2>
                {busiest && (
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Peak: {busiest.hour % 12 || 12} {busiest.hour < 12 ? "AM" : "PM"}
                  </span>
                )}
              </div>
              {peakHours.length === 0 ? (
                <div className="py-14 text-center">
                  <Clock className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No hourly data available.</p>
                </div>
              ) : (
                <div className="h-44 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dayparts} margin={{ top: 18, right: 0, bottom: 0, left: 0 }}>
                      <XAxis dataKey="slot" tick={{ fontSize: 10, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} interval={0} />
                      <Tooltip cursor={{ fill: "hsl(var(--muted) / 0.4)" }} content={<ChartTooltip formats={{ revenue: money }} />} />
                      <Bar dataKey="orders" radius={[6, 6, 0, 0]} maxBarSize={56}>
                        <LabelList dataKey="orders" position="top" className="fill-foreground" fontSize={10} fontWeight={700} />
                        {dayparts.map((d) => (
                          <Cell key={d.slot} fill={d.orders === Math.max(...dayparts.map(x => x.orders)) ? ACCENT : "hsl(var(--accent) / 0.35)"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                  <div className="flex justify-between text-[10px] text-muted-foreground mt-1 px-1">
                    {dayparts.map((d) => <span key={d.slot}>{d.hint}</span>)}
                  </div>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Day of Week */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-accent" /> Weekly Distribution
              </h2>
              {dowData.length === 0 ? (
                <div className="py-14 text-center">
                  <Calendar className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No weekly pattern yet.</p>
                </div>
              ) : (
                <div className="h-44 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dowData} margin={{ top: 18, right: 0, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke={BORDER} strokeDasharray="3 3" vertical={false} opacity={0.3} />
                      <XAxis dataKey="day_name" tick={{ fontSize: 10, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} />
                      <Tooltip cursor={{ fill: "hsl(var(--muted) / 0.4)" }} content={<ChartTooltip formats={{ revenue: money }} />} />
                      <Bar dataKey="revenue" fill="url(#dowG)" radius={[6, 6, 0, 0]} maxBarSize={36}>
                        <LabelList dataKey="revenue" position="top" className="fill-muted-foreground" fontSize={9} fontWeight={600}
                          formatter={(v: number) => (v >= 1000 ? `${currencySymbol(currency)}${(v / 1000).toFixed(1)}k` : `${currencySymbol(currency)}${v}`)} />
                      </Bar>
                      <defs>
                        <linearGradient id="dowG" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ACCENT} stopOpacity={1} />
                          <stop offset="100%" stopColor={ACCENT} stopOpacity={0.3} />
                        </linearGradient>
                      </defs>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Menu Performance — visual qty bars */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
                <Coffee className="w-4 h-4 text-accent" /> Menu Performance
              </h2>
              {menuPerf.length === 0 ? (
                <div className="py-14 text-center">
                  <Coffee className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No menu data yet.</p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {sellers.slice(0, 4).map((m) => (
                    <div key={m.name}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-foreground truncate">{m.name}</span>
                        <span className="text-muted-foreground shrink-0 ml-2">{m.qty} sold · {money(m.revenue)}</span>
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-accent rounded-full" style={{ width: `${(m.qty / maxSellerQty) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                  {zeroSellers.length > 0 && (
                    <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                      Never sold: <span className="text-amber-600 font-medium">{zeroSellers.map((m) => m.name).join(", ")}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/menu" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-lg font-medium border-border/70 hover:bg-secondary/60 transition-swift">
                  Edit Menu Items
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Table Performance */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
                <Utensils className="w-4 h-4 text-accent" /> Table Performance
              </h2>
              {tableUsage.length === 0 ? (
                <div className="py-14 text-center">
                  <Utensils className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No table orders yet.</p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {tableUsage.slice(0, 4).map((t) => (
                    <div key={t.table_no}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-foreground">Table {t.table_no}</span>
                        <span className="text-muted-foreground shrink-0 ml-2">{t.orders} orders · {money(t.revenue)}</span>
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-accent rounded-full" style={{ width: `${t.share}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/tables" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-lg font-medium border-border/70 hover:bg-secondary/60 transition-swift">
                  Manage Tables
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Customers */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-accent" /> Customers
              </h2>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-secondary/60 rounded-lg p-3 text-center">
                  <p className="text-[11px] text-muted-foreground font-medium">Repeat rate</p>
                  <p className="text-lg font-bold font-mono-numbers mt-1">{customerStats.repeat_rate}%</p>
                </div>
                <div className="bg-secondary/60 rounded-lg p-3 text-center">
                  <p className="text-[11px] text-muted-foreground font-medium">Churned regulars</p>
                  <p className={`text-lg font-bold font-mono-numbers mt-1 ${customerStats.churned_regulars > 0 ? "text-amber-600" : ""}`}>{customerStats.churned_regulars}</p>
                </div>
              </div>
              {customerStats.top.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">No identified customers yet — most orders were guests.</p>
              ) : (
                <div className="divide-y divide-border/40">
                  {customerStats.top.slice(0, 3).map((c) => (
                    <div key={c.name} className="flex items-center justify-between py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-foreground truncate">{c.name}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{c.orders} orders</p>
                      </div>
                      <p className="text-sm font-bold font-mono-numbers shrink-0 ml-3">{money(c.spend)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/customers" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-lg font-medium border-border/70 hover:bg-secondary/60 transition-swift">
                  View Customers
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Staff Performance */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold flex items-center gap-2 text-foreground">
                  <ChefHat className="w-4 h-4 text-accent" /> Staff Speed
                </h2>
                {staffPerf.length > 0 && (
                  <span className="text-[11px] font-medium text-muted-foreground bg-muted/60 border border-border/40 px-2 py-0.5 rounded-full">
                    {staffPerf.length} active
                  </span>
                )}
              </div>
              {staffPerf.length === 0 ? (
                <div className="py-16 text-center">
                  <ChefHat className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-sm font-medium text-muted-foreground">No runner/kitchen speed records found.</p>
                </div>
              ) : (
                <div className="divide-y divide-border/40">
                  {staffPerf.slice(0, 4).map((s, i) => <StaffRow key={i} s={s} />)}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/staff" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-lg font-medium border-border/70 hover:bg-secondary/60 transition-swift">
                  Open Staff Directory
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Payments / ops shortcut with leak counters */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
                <Timer className="w-4 h-4 text-accent" /> Money &amp; Ops Watch
              </h2>
              <div className="space-y-3">
                <Link to="/owner/payments" className="block rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 hover:bg-amber-500/15 transition-swift">
                  <p className="text-[13px] font-semibold text-foreground">
                    {ops.failed_payments} failed payments
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">Gateway declined — see who walked without paying.</p>
                </Link>
                <Link to="/owner/orders" className="block rounded-xl border border-border bg-secondary/60 p-3.5 hover:bg-secondary transition-swift">
                  <p className="text-[13px] font-semibold text-foreground">
                    {ops.cancellations} cancellations
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">Kitchen load or menu issues worth a look.</p>
                </Link>
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/payments" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-lg font-medium border-border/70 hover:bg-secondary/60 transition-swift">
                  Open Payments Dashboard
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>
      </BentoGrid>
    </OwnerLayout>
  );
}
