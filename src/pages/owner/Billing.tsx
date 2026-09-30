import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Check, Sparkles, AlertCircle, Receipt, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { fmtDate, fmtDateTime } from "@/lib/datetime";

type Plan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price_monthly_inr: number;
  price_yearly_inr: number | null;
  features: string[];
  display_order: number;
  is_active: boolean;
};

type SubInfo = {
  subscription_id: string;
  cafe_id: string;
  status: "trialing" | "active" | "past_due" | "cancelled" | "paused";
  plan_code: string | null;
  plan_name: string | null;
  price_monthly_inr: number | null;
  subscribed_price_monthly_inr: number | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  trial_days_remaining: number | null;
  grace_days_remaining: number | null;
  cancel_at_period_end: boolean;
};

type Event = {
  id: string;
  event_type: string;
  amount_inr: number | null;
  created_at: string;
  razorpay_payment_id: string | null;
};

const fmtINR = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export default function OwnerBilling() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<SubInfo | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingPlan, setPendingPlan] = useState<Plan | null>(null);
  const [period, setPeriod] = useState<"monthly" | "yearly">("monthly");
  const [busy, setBusy] = useState(false);
  const [resumeUrl, setResumeUrl] = useState<string | null>(null);
  const syncedThisVisit = useRef(false);

  useEffect(() => { document.title = "Billing — CafeBoost"; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [plansRes, subRes] = await Promise.all([
      supabase.from("subscription_plans").select("*").eq("is_active", true).order("display_order", { ascending: true }),
      supabase.rpc("get_my_subscription"),
    ]);
    setPlans((plansRes.data as Plan[]) ?? []);
    const subList = (subRes.data as SubInfo[]) ?? [];
    setSub(subList[0] ?? null);
    if (cafe?.id) {
      const { data: ev } = await supabase
        .from("billing_events")
        .select("id, event_type, amount_inr, created_at, razorpay_payment_id")
        .eq("cafe_id", cafe.id)
        .order("created_at", { ascending: false })
        .limit(50);
      setEvents((ev as Event[]) ?? []);
    }
    setLoading(false);
  }, [cafe?.id]);

  useEffect(() => { if (cafe) void load(); }, [cafe, load]);

  // Pull-reconcile with Razorpay once per visit (razorpay-sync-subscription).
  // The webhook is the push path; this heals the states it can miss — a
  // mandate checkout the owner abandoned (Razorpay stuck at 'created') or
  // a webhook that never arrived — so the Billing card always reflects the
  // real subscription. Best-effort: never blocks the page.
  useEffect(() => {
    if (!cafe || loading || syncedThisVisit.current) return;
    syncedThisVisit.current = true;
    void (async () => {
      try {
        const { data, error } = await supabase.functions.invoke("razorpay-sync-subscription", { body: {} });
        if (error || !data) return;
        const resp = data as { changed?: boolean; short_url?: string | null };
        if (resp.changed) {
          toast.success("Subscription status updated from Razorpay.");
          await load();
        } else if (resp.short_url) {
          setResumeUrl(resp.short_url);
        }
      } catch { /* sync unavailable — the page still works off local state */ }
    })();
  }, [cafe, loading, load]);

  const startCheckout = async () => {
    if (!pendingPlan) return;
    setBusy(true);
    try {
      // Invoke razorpay-create-subscription edge function. It creates a
      // Razorpay subscription, stores razorpay_subscription_id on our row,
      // and returns a `short_url` we redirect the owner to so they complete
      // the mandate (UPI Autopay / e-mandate).
      const { data, error } = await supabase.functions.invoke("razorpay-create-subscription", {
        body: { plan_id: pendingPlan.id, billing_period: period },
      });
      if (error) throw error;
      const resp = data as { short_url?: string; error?: string };
      if (resp.error) throw new Error(resp.error);

      // Always log intent locally (the edge function also writes a
      // billing_events row, but we keep this as a defence-in-depth audit).
      void supabase.from("billing_events").insert({
        cafe_id: cafe?.id,
        event_type: "owner.plan_intent",
        raw: { plan_id: pendingPlan.id, plan_code: pendingPlan.code, billing_period: period },
      });

      if (resp.short_url) {
        toast.success("Redirecting you to Razorpay to complete the subscription…");
        window.location.href = resp.short_url;
        return;
      }
      // Fall-through: edge function not deployed yet -> friendly message.
      toast.info(
        "Subscription request received. We'll activate your plan within minutes — you'll get an email once it's live.",
        { duration: 8000 }
      );
      setPendingPlan(null);
    } catch (e) {
      const msg = (e as Error).message ?? "";
      if (msg.includes("Function not found") || msg.includes("razorpay-create-subscription")) {
        toast.info(
          "Subscription request received. We'll activate your plan within minutes — you'll get an email once it's live.",
          { duration: 8000 }
        );
        await supabase.from("billing_events").insert({
          cafe_id: cafe?.id,
          event_type: "owner.plan_intent",
          raw: { plan_id: pendingPlan.id, plan_code: pendingPlan.code, fallback: true },
        });
        setPendingPlan(null);
      } else {
        toast.error(msg || "Could not start subscription");
      }
    } finally {
      setBusy(false);
    }
  };

  if (cafeLoading || loading) {
    return (
      <OwnerLayout title="Billing">
        <div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      </OwnerLayout>
    );
  }

  return (
    <OwnerLayout title="Billing" subtitle="Manage your CafeBoost subscription">
      {/* Current status card */}
      <Card className="p-5 mb-4 border-l-4 border-l-accent">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">Current plan</p>
            <h2 className="text-2xl font-bold mt-1">
              {sub?.status === "active" && sub.plan_name
                ? sub.plan_name
                : sub?.status === "trialing"
                  ? "Free trial"
                  : sub?.plan_name ?? "—"}
            </h2>
            {sub && (
              <div className="flex items-center gap-2 mt-2 flex-wrap">
                <Badge variant="outline" className="capitalize">{sub.status.replace("_", " ")}</Badge>
                {sub.status === "trialing" && sub.trial_days_remaining !== null && (
                  <span className="text-xs text-muted-foreground">
                    {sub.trial_days_remaining} day{sub.trial_days_remaining === 1 ? "" : "s"} of trial left
                  </span>
                )}
                {sub.status === "active" && sub.current_period_end && (
                  <span className="text-xs text-muted-foreground">renews {fmtDate(sub.current_period_end)}</span>
                )}
                {sub.status === "past_due" && sub.grace_days_remaining !== null && (
                  <span className="text-xs text-warning">{sub.grace_days_remaining} day{sub.grace_days_remaining === 1 ? "" : "s"} grace remaining</span>
                )}
              </div>
            )}
          </div>
          <div className="text-right">
            <p className="text-3xl font-bold">
              {sub?.status === "active"
                ? fmtINR(sub.subscribed_price_monthly_inr ?? sub.price_monthly_inr ?? 0)
                : sub?.status === "past_due" && sub.subscribed_price_monthly_inr != null
                  ? fmtINR(sub.subscribed_price_monthly_inr)
                  : "—"
              }
              {(sub?.status === "active" || sub?.status === "past_due") && (
                <span className="text-sm font-normal text-muted-foreground">/mo</span>
              )}
            </p>
          </div>
        </div>
        {sub?.status === "trialing" && (
          <div className="mt-4 p-3 bg-accent-soft/40 rounded-lg flex items-start gap-2">
            <Sparkles className="w-4 h-4 mt-0.5 shrink-0 text-accent" />
            <p className="text-xs">You're on the free trial. Pick a plan below before your trial ends to keep your cafe running.</p>
          </div>
        )}
        {sub?.status === "past_due" && (
          <div className="mt-4 p-3 bg-warning/10 rounded-lg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
            <p className="text-xs">Last payment failed. Pick a plan below to reactivate.</p>
          </div>
        )}
      </Card>

      {/* Abandoned mandate checkout — Razorpay still holds an un-completed
          subscription; offer to finish it instead of re-subscribing. */}
      {resumeUrl && (
        <Card className="p-4 mb-4 border-l-4 border-l-accent">
          <p className="text-sm font-semibold">Your subscription checkout wasn't completed.</p>
          <p className="text-xs text-muted-foreground mt-1">
            The payment mandate setup is still pending at Razorpay. Resume where you left off to activate your plan.
          </p>
          <Button size="sm" className="mt-3" onClick={() => { window.location.href = resumeUrl; }}>
            Resume checkout <ExternalLink className="w-3.5 h-3.5 ml-1" />
          </Button>
        </Card>
      )}

      {/* Plans */}
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-lg font-bold">{sub?.status === "active" ? "Switch plan" : "Choose a plan"}</h2>
        <div className="bg-muted/50 p-1 rounded-lg border border-border/40 flex gap-1">
          <button
            onClick={() => setPeriod("monthly")}
            className={`px-3 py-1 rounded-md text-xs font-bold transition-swift ${
              period === "monthly" ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Monthly
          </button>
          <button
            onClick={() => setPeriod("yearly")}
            className={`px-3 py-1 rounded-md text-xs font-bold transition-swift flex items-center gap-1.5 ${
              period === "yearly" ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Yearly
            <span className="text-[10px] font-bold uppercase text-success bg-success/15 px-1 rounded">2 months free</span>
          </button>
        </div>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        {plans.map((p) => {
          const current = sub?.plan_code === p.code;
          const price = period === "yearly" ? p.price_yearly_inr : p.price_monthly_inr;
          return (
            <Card key={p.id} className={`p-5 ${current ? "border-accent border-2 shadow-soft" : ""}`}>
              {current && <Badge className="mb-2 bg-accent text-accent-foreground">Your plan</Badge>}
              <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">{p.code}</p>
              <h3 className="text-xl font-bold mt-1">{p.name}</h3>
              <p className="text-3xl font-bold mt-2">
                {price == null ? "—" : fmtINR(price)}
                <span className="text-sm font-normal text-muted-foreground">/{period === "yearly" ? "yr" : "mo"}</span>
              </p>
              {period === "yearly" && p.price_yearly_inr != null && (
                <p className="text-[11px] text-success font-bold mt-0.5">
                  ≈ {fmtINR(Math.round(p.price_yearly_inr / 12))}/mo — 2 months free
                </p>
              )}
              {p.description && <p className="text-xs text-muted-foreground mt-2">{p.description}</p>}
              <ul className="mt-4 space-y-1.5">
                {(p.features ?? []).map((f, i) => (
                  <li key={i} className="text-xs flex items-start gap-2">
                    <Check className="w-3 h-3 mt-0.5 shrink-0 text-success" /> {f}
                  </li>
                ))}
              </ul>
              <Button
                variant={current ? "outline" : "hero"}
                className="w-full mt-4"
                disabled={current || (period === "yearly" && p.price_yearly_inr == null)}
                onClick={() => setPendingPlan(p)}
              >
                {current
                  ? "Current"
                  : period === "yearly" && p.price_yearly_inr == null
                    ? "Yearly unavailable"
                    : sub?.status === "active"
                      ? "Switch to this plan"
                      : "Choose this plan"}
              </Button>
            </Card>
          );
        })}
      </div>

      {/* Billing history */}
      <Card className="p-5">
        <h2 className="text-lg font-bold mb-3 flex items-center gap-2">
          <Receipt className="w-4 h-4 text-accent" /> Billing history
        </h2>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No billing events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
                <tr>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Event</th>
                  <th className="px-2 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-2 text-xs whitespace-nowrap">{fmtDateTime(e.created_at)}</td>
                    <td className="px-2 py-2"><Badge variant="outline" className="text-[11px]">{e.event_type}</Badge></td>
                    <td className="px-2 py-2 text-right font-semibold">{fmtINR(e.amount_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="text-[11px] text-muted-foreground mt-4 text-center">
        Need help with billing? <a href="mailto:support@golepu.in" className="text-accent hover:underline inline-flex items-center gap-1">Contact support <ExternalLink className="w-3 h-3" /></a>
      </p>

      {/* Confirm plan choice */}
      <AlertDialog open={!!pendingPlan} onOpenChange={(o) => { if (!o) setPendingPlan(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Choose {pendingPlan?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {period === "yearly"
                ? `You'll be charged ${fmtINR(pendingPlan?.price_yearly_inr ?? 0)} for a full year. We'll send you to Razorpay to set up the subscription on the next step.`
                : `You'll be charged ${fmtINR(pendingPlan?.price_monthly_inr ?? 0)} per month. We'll send you to Razorpay to set up the subscription on the next step.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void startCheckout()} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Continue"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
