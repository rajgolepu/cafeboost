import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, CreditCard, TrendingUp, Users, AlertCircle, Loader2, ShoppingBag, Wallet, Sparkles } from "lucide-react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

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
      <div className="font-display text-3xl font-bold tracking-tight">{value}</div>
      {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
    </Card>
  );
  if (to) return <Link to={to}>{inner}</Link>;
  return inner;
}

export default function AdminDashboard() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Platform Dashboard — CafeBoost Admin";
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error: err } = await supabase.rpc("get_platform_metrics");
      if (cancelled) return;
      if (err) setError(err.message);
      else setMetrics(data as Metrics);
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
          <p className="font-display text-xl font-bold">Couldn't load metrics</p>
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
          sub={`${metrics.orders_30d.toLocaleString()} paid orders`}
          icon={ShoppingBag}
          accent="bg-accent/10 text-accent"
        />
      </div>

      {/* Subscription breakdown */}
      <Card className="p-5 mb-4">
        <h2 className="font-display text-lg font-bold mb-4 flex items-center gap-2">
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

      {/* Quick actions */}
      <Card className="p-5">
        <h2 className="font-display text-lg font-bold mb-3">Quick actions</h2>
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
    warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    muted: "bg-muted text-muted-foreground",
  };
  return (
    <div className={`p-3 rounded-xl ${styles[variant]}`}>
      <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">{label}</p>
      <p className="text-2xl font-display font-bold mt-0.5">{value}</p>
    </div>
  );
}
