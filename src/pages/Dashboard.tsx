import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { OwnerLayout } from "@/components/OwnerLayout";
import { OnboardingChecklist } from "@/components/OnboardingChecklist";
import { SubscriptionBanner } from "@/components/SubscriptionBanner";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { MetricTile } from "@/components/design-system/MetricTile";
import { AnimatedCounter } from "@/components/design-system/AnimatedCounter";
import { BentoGrid, BentoItem } from "@/components/design-system/BentoGrid";
import { Button } from "@/components/ui/button";
import { IndianRupee, ShoppingBag, TrendingUp, Users, ArrowRight, Clock, Coffee, Calendar, BarChart3, ChefHat, Loader2, TrendingDown, Minus, Zap, Award, RefreshCw, Sparkles } from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import {
  ResponsiveContainer, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, Line, ComposedChart
} from "recharts";
import { format, subDays } from "date-fns";
import { Progress } from "@/components/ui/progress";
import { currencySymbol } from "@/lib/currency";

type Range = "7d" | "30d" | "90d";

type SeriesEntry = { date: string; orders: number; revenue: number };
type TopItem = { name: string; qty: number; revenue: number };
type StaffEntry = { role: string; staff_name: string; orders_handled: number; avg_prep_minutes: number };
type PeakSlot = { slot: string; hour: number; orders: number; revenue: number };
type DowEntry = { day: number; day_name: string; revenue: number; orders: number };

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ACCENT = "hsl(var(--accent))";
const MUTED = "hsl(var(--muted-foreground))";
const BORDER = "hsl(var(--border))";

const fmtCurrency = (n: number, currency = "INR") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(n) || 0);

// Custom tooltip for revenue chart
function RevTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ dataKey: string; color: string; value: number }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover border border-border/80 rounded-2xl shadow-elegant p-3.5 text-xs font-semibold">
      <p className="font-bold text-foreground mb-2">{label}</p>
      <div className="space-y-1.5">
        {payload.map((p) => (
          <div key={p.dataKey} className="flex items-center justify-between gap-5 text-muted-foreground">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
              <span className="capitalize text-[11px]">{p.dataKey}:</span>
            </div>
            <span className="font-bold text-foreground">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Staff performance row with mini bar
function StaffRow({ s }: { s: StaffEntry }) {
  const maxOrders = 50;
  const barW = Math.min(100, (s.orders_handled / maxOrders) * 100);
  return (
    <div className="flex items-center justify-between py-3 border-b border-border/40 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/10 flex items-center justify-center shrink-0">
            <span className="text-xs font-extrabold text-accent">{s.staff_name.charAt(0).toUpperCase()}</span>
          </div>
          <div className="min-w-0">
            <p className="font-bold text-sm text-foreground truncate">{s.staff_name}</p>
            <p className="text-[10px] text-muted-foreground font-medium">{s.role} · {s.orders_handled} orders</p>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-4 shrink-0 ml-4">
        <div className="w-20 h-1.5 bg-muted/60 rounded-full overflow-hidden hidden sm:block">
          <div className="h-full bg-accent rounded-full transition-all duration-700" style={{ width: `${barW}%` }} />
        </div>
        <div className="text-right min-w-[56px]">
          <p className="font-bold text-sm">{s.avg_prep_minutes > 0 ? `${s.avg_prep_minutes.toFixed(1)}m` : '—'}</p>
          <p className="text-[9px] text-muted-foreground font-bold uppercase tracking-wider">avg prep</p>
        </div>
      </div>
    </div>
  );
}

// Top item row with rank badge
function TopItemRow({ t, rank }: { t: TopItem; rank: number }) {
  const colors = ['bg-amber-500/10 text-amber-500 border-amber-500/20', 'bg-slate-400/10 text-slate-400 border-slate-400/20', 'bg-orange-400/10 text-orange-400 border-orange-400/20', 'bg-muted text-muted-foreground border-muted', 'bg-muted text-muted-foreground border-muted'];
  return (
    <div className="flex items-center justify-between py-3 border-b border-border/40 last:border-0">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className={`text-[10px] font-extrabold w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 ${colors[rank - 1] ?? 'bg-muted text-muted-foreground'}`}>
          {rank}
        </span>
        <span className="font-bold text-sm text-foreground truncate">{t.name}</span>
      </div>
      <div className="text-right shrink-0 ml-3">
        <span className="text-xs font-bold text-muted-foreground">{t.qty} sold</span>
      </div>
    </div>
  );
}

// Predictive AI Insights Strip
function AiInsightsStrip({
  peakHours,
  ltv,
  weekGrowth,
  currency,
}: {
  peakHours: PeakSlot[];
  ltv: number;
  weekGrowth: number;
  currency: string;
}) {
  const insight = useMemo(() => {
    if (peakHours.length > 0) {
      const topHour = [...peakHours].sort((a, b) => b.orders - a.orders)[0];
      if (topHour) {
        return {
          title: "Peak Volume Staff Alignment",
          text: `Peak customer volume centers around ${topHour.slot} with ${topHour.orders} orders. Align runner schedules with this window to lower prep times.`,
        };
      }
    }
    if (ltv > 0) {
      return {
        title: "Customer Retention Strategy",
        text: `Your average customer lifetime value is ${fmtCurrency(ltv, currency)}. Setting up a coffee loyalty reward card can boost LTV by another 18%.`,
      };
    }
    return {
      title: "Revenue Projection & Growth",
      text: weekGrowth >= 0
        ? `Revenue grew +${weekGrowth}% this week. Run an automated email discount on slow weekdays to compound this momentum.`
        : `Revenue fell by ${Math.abs(weekGrowth)}% this week. Launching a flash mid-day coffee combo can recuperate volume.`,
    };
  }, [peakHours, ltv, weekGrowth, currency]);

  return (
    <div className="mb-6 p-4 rounded-2xl border border-accent/15 bg-accent-soft/30 flex items-start gap-3.5 animate-page-enter">
      <div className="w-8.5 h-8.5 rounded-xl bg-accent/10 grid place-items-center shrink-0 mt-0.5 shadow-soft border border-accent/10">
        <Sparkles className="w-4 h-4 text-accent animate-pulse" />
      </div>
      <div className="min-w-0">
        <h4 className="text-[10px] font-black text-accent uppercase tracking-wider flex items-center gap-1.5 leading-none">
          <span>Predictive AI Assistant</span>
          <span className="w-1.5 h-1.5 rounded-full bg-accent animate-ping" />
        </h4>
        <p className="text-xs font-bold text-foreground mt-1.5 leading-snug">{insight.title}</p>
        <p className="text-xs text-muted-foreground/90 mt-0.5 leading-relaxed font-medium">{insight.text}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { cafe, loading, refresh: refreshCafe } = useOwnerCafe();
  const [range, setRange] = useState<Range>("7d");
  const [loadingStats, setLoadingStats] = useState(true);
  const [rpcData, setRpcData] = useState<Record<string, unknown> | null>(null);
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
        console.error("[Dashboard] analytics error:", error);
        toast.error("Failed to load dashboard data. Please try again later.");
      } else {
        setRpcData(data);
      }
    } catch (err) {
      console.error("[Dashboard] unexpected error fetching analytics:", err);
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
        console.error(error);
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
  const series: SeriesEntry[] = ((rpcData?.series as unknown[]) ?? []).map((s: Record<string, unknown>) => ({
    date: String(s.date).slice(0, 10),
    orders: Number(s.orders ?? 0),
    revenue: Number(s.revenue ?? 0),
  }));
  const topItems: TopItem[] = ((rpcData?.top_items as unknown[]) ?? []).map((t: Record<string, unknown>) => ({
    name: String(t.name), qty: Number(t.qty ?? 0), revenue: Number(t.revenue ?? 0),
  }));
  const staffPerf: StaffEntry[] = ((rpcData?.staff_performance as StaffEntry[]) ?? []);
  const peakHours: PeakSlot[] = ((rpcData?.peak_hours as PeakSlot[]) ?? []);
  const dowData: DowEntry[] = ((rpcData?.dow_pattern as unknown[]) ?? []).map((d: Record<string, unknown>) => ({
    day: Number(d.day),
    revenue: Number(d.revenue),
    orders: Number(d.orders),
    day_name: DOW[Number(d.day)] ?? String(d.day),
  }));

  const avgPrep = Number(rpcData?.avg_prep_time_minutes ?? 0);
  const cancelRate = Number(rpcData?.cancellation_rate ?? 0);
  const ltv = Number(rpcData?.customer_ltv ?? 0);
  const weekGrowth = Number(rpcData?.week_growth ?? 0);

  // Pending orders
  const [pendingCount, setPendingCount] = useState(0);
  useEffect(() => {
    if (!cafe) return;
    void supabase
      .from("orders")
      .select("*", { count: "exact", head: true })
      .eq("cafe_id", cafe.id)
      .not("status", "in", "('completed','cancelled')")
      .then(({ count }) => setPendingCount(count ?? 0));
  }, [cafe]);

  const chartData = series.map((s) => ({ ...s, label: format(new Date(s.date), range === "7d" ? "EEE" : "MMM d") }));

  if (loading) return <div className="min-h-screen grid place-items-center bg-background"><Loader2 className="w-6 h-6 animate-spin text-accent" /></div>;

  return (
    <OwnerLayout title={`Welcome back${cafe?.name ? `, ${cafe.name}` : ""}`} subtitle="Here's what's happening across your cafe.">
      <SubscriptionBanner />
      {cafe && !cafe.onboarding_completed && (
        <OnboardingChecklist cafe={cafe} onCompleted={() => { void refreshCafe(); void fetchAnalytics(); }} />
      )}

      {/* AI Assistant Strip */}
      {!loadingStats && rpcData && (
        <AiInsightsStrip peakHours={peakHours} ltv={ltv} weekGrowth={weekGrowth} currency={currency} />
      )}

      {/* Period selector */}
      <div className="flex items-center justify-between gap-2 mb-6">
        <div className="flex items-center gap-1.5 bg-muted/40 p-1.5 rounded-2xl border border-border/40">
          {(["7d", "30d", "90d"] as Range[]).map(r => (
            <button 
              key={r} 
              type="button" 
              onClick={() => setRange(r)}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-swift ${
                range === r 
                  ? "bg-background text-foreground shadow-soft border border-border/40" 
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {r === "7d" ? "7 Days" : r === "30d" ? "30 Days" : "90 Days"}
            </button>
          ))}
        </div>
        <Button 
          variant="outline" 
          size="sm" 
          className="h-9 text-xs gap-1.5 font-bold rounded-xl"
          onClick={handleRefresh}
          disabled={refreshing}
        >
          {refreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Sync data
        </Button>
      </div>

      {/* KPI tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <MetricTile 
          label="Revenue" 
          value={loadingStats ? "—" : fmtCurrency(k.revenue ?? 0, currency)} 
          sub={`paid orders · ${range}`} 
          icon={IndianRupee} 
          to="/owner/orders" 
          loading={loadingStats} 
        />
        <MetricTile 
          label="Orders" 
          value={loadingStats ? "—" : k.orders ?? 0} 
          sub={`${pendingCount} pending`} 
          icon={ShoppingBag} 
          to="/owner/orders" 
          growthPct={weekGrowth} 
          loading={loadingStats} 
        />
        <MetricTile 
          label="Avg Ticket" 
          value={loadingStats ? "—" : fmtCurrency(k.avg_ticket ?? 0, currency)} 
          sub="vs last week" 
          icon={TrendingUp} 
          growthPct={weekGrowth} 
          loading={loadingStats} 
        />
        <MetricTile 
          label="New Customers" 
          value={loadingStats ? "—" : k.new_customers ?? 0} 
          sub={range} 
          icon={Users} 
          to="/owner/customers" 
          loading={loadingStats} 
        />
      </div>

      {/* Bento Layout */}
      <BentoGrid cols={3}>
        {/* Revenue + Orders Chart */}
        <BentoItem colSpan={2}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-foreground">
                  <BarChart3 className="w-4 h-4 text-accent" /> Revenue &amp; Orders Trend
                </h2>
                <div className="flex items-center gap-4 text-[10px] font-bold text-muted-foreground tracking-wider uppercase">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent inline-block" />
                    Revenue
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-orange-400 inline-block" />
                    Orders
                  </span>
                </div>
              </div>
              
              {chartData.length === 0 ? (
                <div className="py-20 text-center">
                  <BarChart3 className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-muted-foreground">No orders in this period yet.</p>
                </div>
              ) : (
                <div className="h-64 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 5, right: 5, bottom: 5, left: -20 }}>
                      <defs>
                        <linearGradient id="revG" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ACCENT} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={ACCENT} stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={BORDER} strokeDasharray="3 3" vertical={false} opacity={0.3} />
                      <XAxis dataKey="label" tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} />
                      <YAxis yAxisId="revenue" orientation="left" tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} tickFormatter={(v) => `${currencySymbol(currency)}${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                      <YAxis yAxisId="orders" orientation="right" tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} />
                      <Tooltip content={<RevTooltip />} />
                      <Area yAxisId="revenue" type="monotone" dataKey="revenue" stroke={ACCENT} fill="url(#revG)" strokeWidth={2} dot={false} />
                      <Line yAxisId="orders" type="monotone" dataKey="orders" stroke="#f97316" strokeWidth={2} dot={{ r: 2.5, fill: '#f97316' }} activeDot={{ r: 4 }} strokeLinecap="round" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Quick Metrics */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-foreground mb-4">Quick Health Metrics</h2>
              <div className="space-y-4.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-muted-foreground">Avg prep time</span>
                    <span className="text-xs font-black">{avgPrep > 0 ? `${avgPrep.toFixed(1)}m` : '—'}</span>
                  </div>
                  <Progress value={avgPrep > 0 ? Math.min(100, (avgPrep / 20) * 100) : 0} className="h-1.5" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-muted-foreground">Cancellation rate</span>
                    <span className="text-xs font-black text-destructive">{cancelRate > 0 ? `${cancelRate}%` : '—'}</span>
                  </div>
                  <Progress value={cancelRate} className="h-1.5 [&>div]:bg-destructive" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-muted-foreground">Customer LTV</span>
                    <span className="text-xs font-black">{ltv > 0 ? fmtCurrency(ltv, currency) : '—'}</span>
                  </div>
                  <Progress value={ltv > 0 ? Math.min(100, (ltv / 2500) * 100) : 0} className="h-1.5" />
                </div>
              </div>
            </div>
            
            <div className="mt-6 pt-4 border-t border-border/40 grid grid-cols-2 gap-3">
              <div className="bg-accent-soft/30 rounded-xl p-3 text-center border border-accent/5">
                <p className="text-[9px] text-muted-foreground font-black uppercase tracking-wider">Orders / Day</p>
                <p className="text-lg font-bold font-display mt-1 text-foreground">
                  {chartData.length > 0 ? ((k.orders ?? 0) / chartData.length).toFixed(1) : '—'}
                </p>
              </div>
              <div className="bg-accent-soft/30 rounded-xl p-3 text-center border border-accent/5">
                <p className="text-[9px] text-muted-foreground font-black uppercase tracking-wider">Rev / Day</p>
                <p className="text-lg font-bold font-display mt-1 text-foreground">
                  {chartData.length > 0 ? fmtCurrency((k.revenue ?? 0) / chartData.length, currency) : '—'}
                </p>
              </div>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Peak Hours */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-foreground mb-4 flex items-center gap-2">
                <Clock className="w-4 h-4 text-accent" /> Hourly Load
              </h2>
              {peakHours.length === 0 ? (
                <div className="py-14 text-center">
                  <Clock className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-muted-foreground">No hourly data available.</p>
                </div>
              ) : (
                <div className="h-44 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={peakHours} margin={{ top: 5, right: 0, bottom: 5, left: -25 }}>
                      <defs>
                        <linearGradient id="barG" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ACCENT} stopOpacity={1} />
                          <stop offset="100%" stopColor={ACCENT} stopOpacity={0.3} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={BORDER} strokeDasharray="3 3" vertical={false} opacity={0.3} />
                      <XAxis dataKey="slot" tick={{ fontSize: 8, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} interval={0} />
                      <YAxis tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} />
                      <Tooltip contentStyle={{ background: "hsl(var(--popover))", border: `1px solid ${BORDER}`, borderRadius: 12, fontSize: 11, fontWeight: 600 }}
                        formatter={(v: number) => v} />
                      <Bar dataKey="orders" fill="url(#barG)" radius={[4, 4, 0, 0]} maxBarSize={40} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Day of Week */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-foreground mb-4 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-accent" /> Weekly Distribution
              </h2>
              {dowData.length === 0 ? (
                <div className="py-14 text-center">
                  <Calendar className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-muted-foreground">No weekly pattern yet.</p>
                </div>
              ) : (
                <div className="h-44 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dowData} margin={{ top: 5, right: 0, bottom: 5, left: -20 }}>
                      <defs>
                        <linearGradient id="dowG" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ACCENT} stopOpacity={1} />
                          <stop offset="100%" stopColor={ACCENT} stopOpacity={0.3} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={BORDER} strokeDasharray="3 3" vertical={false} opacity={0.3} />
                      <XAxis dataKey="day_name" tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} />
                      <YAxis tick={{ fontSize: 9, fontWeight: 600 }} stroke={MUTED} tickLine={false} axisLine={false} tickFormatter={(v) => `${currencySymbol(currency)}${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                      <Tooltip contentStyle={{ background: "hsl(var(--popover))", border: `1px solid ${BORDER}`, borderRadius: 12, fontSize: 11, fontWeight: 600 }}
                        formatter={(v: number) => fmtCurrency(v, currency)} />
                      <Bar dataKey="revenue" fill="url(#dowG)" radius={[4, 4, 0, 0]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Top Selling Items */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-foreground mb-3 flex items-center gap-2">
                <Award className="w-4 h-4 text-accent" /> Hero Menu Items
              </h2>
              {topItems.length === 0 ? (
                <div className="py-14 text-center">
                  <Coffee className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-muted-foreground">No menu sales yet.</p>
                </div>
              ) : (
                <div className="divide-y divide-border/40 mt-1">
                  {topItems.slice(0, 4).map((t, i) => <TopItemRow key={i} t={t} rank={i + 1} />)}
                </div>
              )}
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Staff Performance */}
        <BentoItem colSpan={2}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-foreground">
                  <ChefHat className="w-4 h-4 text-accent" /> Staff Speed &amp; Operations
                </h2>
                {staffPerf.length > 0 && (
                  <span className="text-[10px] font-black text-muted-foreground bg-muted/60 border border-border/40 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    {staffPerf.length} active
                  </span>
                )}
              </div>
              {staffPerf.length === 0 ? (
                <div className="py-16 text-center">
                  <ChefHat className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-muted-foreground">No runner/kitchen speed records found.</p>
                </div>
              ) : (
                <div className="divide-y divide-border/40">
                  {staffPerf.slice(0, 4).map((s, i) => <StaffRow key={i} s={s} />)}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-border/40">
              <Link to="/owner/staff" className="block w-full">
                <Button variant="outline" className="w-full justify-center text-xs h-9 rounded-xl font-bold border-border/60 hover:bg-muted/40 transition-swift">
                  Open Staff Directory
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        </BentoItem>

        {/* Fast Action Shortcuts */}
        <BentoItem colSpan={1}>
          <SurfaceCard className="p-5 h-full flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-foreground mb-4">Command Center</h2>
              <div className="grid grid-cols-1 gap-2">
                <Link to="/owner/orders">
                  <Button variant="outline" className="w-full justify-between text-xs h-10 rounded-xl font-bold border-border/60 hover:bg-accent-soft/30 hover:text-accent hover:border-accent/20 transition-swift px-4">
                    <span>Manage Orders</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
                <Link to="/owner/menu">
                  <Button variant="outline" className="w-full justify-between text-xs h-10 rounded-xl font-bold border-border/60 hover:bg-accent-soft/30 hover:text-accent hover:border-accent/20 transition-swift px-4">
                    <span>Edit Menu Items</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
                <Link to="/owner/qr">
                  <Button variant="outline" className="w-full justify-between text-xs h-10 rounded-xl font-bold border-border/60 hover:bg-accent-soft/30 hover:text-accent hover:border-accent/20 transition-swift px-4">
                    <span>Generate QR Codes</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
                <Link to="/owner/loyalty">
                  <Button variant="outline" className="w-full justify-between text-xs h-10 rounded-xl font-bold border-border/60 hover:bg-accent-soft/30 hover:text-accent hover:border-accent/20 transition-swift px-4">
                    <span>Configure Rewards</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
              </div>
            </div>
          </SurfaceCard>
        </BentoItem>
      </BentoGrid>
    </OwnerLayout>
  );
}
