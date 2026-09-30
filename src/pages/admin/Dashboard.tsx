import { fmtInt } from "@/lib/numbers";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, CreditCard, TrendingUp, Users, AlertCircle, Loader2, ShoppingBag, Wallet, Sparkles, BellRing, Check } from "lucide-react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type GrowthMonth = {
  month: string;
  new_cafes: number;
  active_subscriptions: number;
  mrr_inr: number;
  cancelled: number;
  gmv_inr: number;
  new_customers: number;
};

type Metrics = {
  total_cafes: number;
  onboarded_cafes: number;
  trialing: number;
  active: number;
  past_due: number;
  cancelled: number;
  paused: number;
  mrr_inr: number;
  signups_30d: number;
  orders_30d: number;
  gmv_30d_inr: number;
};

const fmtINR = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n || 0);

function StatTile({ label, value, sub, icon: Icon, accent, to }: {
  label: string; value: React.ReactNode; sub?: string;
  icon: React.ElementType; accent?: string; to?: string;
}) {
  const inner = (
    <Card className="p-5 hover:shadow-elegant transition-smooth group h-full">
      <div className="flex items-start justify-between">
        <div className={`w-10 h-10 rounded-xl grid place-items-center ${accent ?? "bg-accent/10 text-accent"}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mt-4 mb-1">{label}</p>
      <div className="text-3xl font-bold tracking-tight">{value}</div>
      {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
    </Card>
  );
  if (to) return <Link to={to}>{inner}</Link>;
  return inner;
}

export default function AdminDashboard() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [growth, setGrowth] = useState<GrowthMonth[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Platform Dashboard — CafeBoost Admin";
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [metricsRes, growthRes] = await Promise.all([
        supabase.rpc("get_platform_metrics"),
        supabase.rpc("get_platform_growth"),
      ]);
      if (cancelled) return;
      if (metricsRes.error) setError(metricsRes.error.message);
      else setMetrics(metricsRes.data as Metrics);
      if (!growthRes.error) {
        const g = growthRes.data as { months?: GrowthMonth[] } | null;
        setGrowth(g?.months ?? []);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <SuperAdminLayout title="Platform Dashboard" subtitle="Live metrics across all cafes">
        <div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      </SuperAdminLayout>
    );
  }

  if (error || !metrics) {
    return (
      <SuperAdminLayout title="Platform Dashboard">
        <Card className="p-10 text-center">
          <AlertCircle className="w-12 h-12 text-destructive/40 mx-auto mb-4" />
          <p className="text-xl font-bold">Couldn't load metrics</p>
          <p className="text-sm text-muted-foreground mt-2">{error ?? "No data returned."}</p>
        </Card>
      </SuperAdminLayout>
    );
  }

  return (
    <SuperAdminLayout title="Platform Dashboard" subtitle="Live metrics across all cafes">
      {/* Top row: business KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatTile
          label="Monthly recurring revenue"
          value={fmtINR(metrics.mrr_inr)}
          sub={`${metrics.active} active subscriptions`}
          icon={Wallet}
          accent="bg-success/10 text-success"
          to="/admin/subscriptions"
        />
        <StatTile
          label="Total cafes"
          value={metrics.total_cafes}
          sub={`${metrics.onboarded_cafes} onboarded`}
          icon={Building2}
          to="/admin/cafes"
        />
        <StatTile
          label="Signups (30d)"
          value={metrics.signups_30d}
          sub="New cafes this month"
          icon={Sparkles}
        />
        <StatTile
          label="GMV (30d)"
          value={fmtINR(metrics.gmv_30d_inr)}
          sub={`${fmtInt(metrics.orders_30d)} paid orders`}
          icon={ShoppingBag}
          accent="bg-accent/10 text-accent"
        />
      </div>

      {/* Subscription breakdown */}
      <Card className="p-5 mb-4">
        <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-accent" /> Subscription breakdown
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <StateChip label="Trialing"   value={metrics.trialing}  variant="info" />
          <StateChip label="Active"     value={metrics.active}    variant="success" />
          <StateChip label="Past due"   value={metrics.past_due}  variant="warning" />
          <StateChip label="Cancelled"  value={metrics.cancelled} variant="muted" />
          <StateChip label="Paused"     value={metrics.paused}    variant="muted" />
        </div>
      </Card>

      {/* Ops-alert triage (Tier-1 admin): money-path and webhook-silence
          alerts land here AND in ops email; resolve from this queue. */}
      <OpsAlertsPanel />

      {/* Growth trend (6 months) — the "is the platform growing or leaking"
          view the point-in-time tiles above cannot answer. */}
      {growth && growth.length > 0 && (
        <Card className="p-5 mb-4 overflow-x-auto">
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-accent" /> Growth — last {growth.length} months
          </h2>
          <table className="w-full text-sm min-w-[560px]" data-testid="growth-table">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-widest text-muted-foreground">
                <th className="pb-2 pr-3 font-bold">Month</th>
                <th className="pb-2 pr-3 font-bold">New cafes</th>
                <th className="pb-2 pr-3 font-bold">Active subs</th>
                <th className="pb-2 pr-3 font-bold">MRR</th>
                <th className="pb-2 pr-3 font-bold">Cancelled</th>
                <th className="pb-2 pr-3 font-bold">GMV</th>
                <th className="pb-2 font-bold">New customers</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {growth.map((m) => (
                <tr key={m.month} className="border-t border-border/60">
                  <td className="py-2 pr-3 font-semibold">{m.month}</td>
                  <td className="py-2 pr-3">{m.new_cafes}</td>
                  <td className="py-2 pr-3">{m.active_subscriptions}</td>
                  <td className="py-2 pr-3">{fmtINR(m.mrr_inr)}</td>
                  <td className="py-2 pr-3">{m.cancelled}</td>
                  <td className="py-2 pr-3">{fmtINR(m.gmv_inr)}</td>
                  <td className="py-2">{m.new_customers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Quick actions */}
      <Card className="p-5">
        <h2 className="text-lg font-bold mb-3">Quick actions</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Link to="/admin/cafes"><Button variant="outline" className="w-full justify-start text-xs h-9">Browse all cafes</Button></Link>
          <Link to="/admin/subscriptions"><Button variant="outline" className="w-full justify-start text-xs h-9">Manage subscriptions</Button></Link>
          <Link to="/admin/plans"><Button variant="outline" className="w-full justify-start text-xs h-9">Edit plans</Button></Link>
          <Link to="/admin/settings"><Button variant="outline" className="w-full justify-start text-xs h-9">Platform settings</Button></Link>
        </div>
      </Card>
    </SuperAdminLayout>
  );
}

function StateChip({ label, value, variant }: { label: string; value: number; variant: "info" | "success" | "warning" | "muted" }) {
  const styles = {
    info: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
    success: "bg-success/10 text-success",
    warning: "bg-warning/10 text-warning",
    muted: "bg-muted text-muted-foreground",
  };
  return (
    <div className={`p-3 rounded-xl ${styles[variant]}`}>
      <p className="text-[11px] font-bold uppercase tracking-widest opacity-80">{label}</p>
      <p className="text-2xl font-bold mt-0.5">{value}</p>
    </div>
  );
}

type OpsAlert = {
  id: string;
  created_at: string;
  kind: string;
  severity: string;
  message: string;
  cafe_id: string | null;
};

/** Unresolved ops_alerts with one-tap resolve (admin_resolve_ops_alert RPC,
 *  super_admin-guarded + audited server-side). */
function OpsAlertsPanel() {
  const [alerts, setAlerts] = useState<OpsAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [resolving, setResolving] = useState<string | null>(null);

  const loadAlerts = async () => {
    const { data, error } = await supabase
      .from("ops_alerts")
      .select("id, created_at, kind, severity, message, cafe_id")
      .is("resolved_at", null)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error) setAlerts((data as OpsAlert[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { void loadAlerts(); }, []);

  const resolve = async (id: string) => {
    setResolving(id);
    const { data, error } = await supabase.rpc("admin_resolve_ops_alert", { _alert_id: id });
    setResolving(null);
    if (error) { toast.error(error.message); return; }
    if (data === false) { toast.info("Already resolved"); }
    else { toast.success("Alert resolved"); setAlerts((a) => a.filter((x) => x.id !== id)); }
  };

  if (loading) return null;
  if (alerts.length === 0) return null;

  return (
    <Card className="p-5 mb-4 border-l-4 border-l-destructive">
      <h2 className="text-lg font-bold mb-3 flex items-center gap-2">
        <BellRing className="w-4 h-4 text-destructive" /> Ops alerts ({alerts.length})
      </h2>
      <div className="space-y-2">
        {alerts.map((a) => (
          <div key={a.id} className="flex items-start justify-between gap-3 p-3 rounded-lg bg-destructive/5 border border-destructive/10">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-destructive">
                {a.severity} · {a.kind}
              </p>
              <p className="text-sm mt-0.5">{a.message}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {new Date(a.created_at).toLocaleString("en-IN")} · {a.cafe_id ? `cafe ${a.cafe_id.slice(0, 6)}` : "platform-wide"}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 shrink-0 text-xs"
              disabled={resolving === a.id}
              onClick={() => void resolve(a.id)}
            >
              {resolving === a.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <><Check className="w-3 h-3 mr-1" /> Resolve</>}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}
