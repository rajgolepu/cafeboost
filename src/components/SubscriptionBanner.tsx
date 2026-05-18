import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Sparkles, X, Clock, CreditCard, Pause } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

/**
 * SubscriptionBanner
 *
 * Shows above the owner dashboard when there's something the owner needs to
 * know about their subscription:
 *
 *   - trialing: countdown ("X days left in your free trial — pick a plan")
 *   - past_due: red banner with grace days remaining ("Update payment method")
 *   - cancelled / paused: hard alert ("Cafe cannot accept orders right now")
 *   - active: nothing (silent)
 *
 * Reads from the `get_my_subscription` RPC.
 *
 * Dismissable banners use sessionStorage so they only re-appear next session.
 */

type SubInfo = {
  subscription_id: string;
  cafe_id: string;
  status: "trialing" | "active" | "past_due" | "cancelled" | "paused";
  plan_code: string | null;
  plan_name: string | null;
  price_monthly_inr: number | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  past_due_since: string | null;
  cancel_at_period_end: boolean;
  trial_days_remaining: number | null;
  grace_days_remaining: number | null;
  can_accept_orders: boolean;
};

const DISMISS_KEY = "cafeboost:subscription-banner-dismissed";

export function SubscriptionBanner() {
  const [sub, setSub] = useState<SubInfo | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; }
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.rpc("get_my_subscription");
      if (cancelled || error || !data) return;
      const list = data as SubInfo[];
      if (list.length > 0) setSub(list[0]);
    })();
    return () => { cancelled = true; };
  }, []);

  if (!sub) return null;

  const dismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ }
  };

  // Active: nothing to show.
  if (sub.status === "active") return null;

  // Trialing: gentle countdown banner. Dismissable per session.
  if (sub.status === "trialing") {
    if (dismissed) return null;
    const days = sub.trial_days_remaining ?? 0;
    const urgent = days <= 3;
    return (
      <div className={`mb-4 rounded-2xl border p-4 flex items-start gap-3 ${
        urgent
          ? "border-amber-500/30 bg-amber-500/10"
          : "border-accent/30 bg-accent-soft/40"
      }`}>
        <Sparkles className={`w-5 h-5 mt-0.5 shrink-0 ${urgent ? "text-amber-600" : "text-accent"}`} />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">
            {days > 0
              ? <>You're on a free trial — <strong>{days}</strong> {days === 1 ? "day" : "days"} left</>
              : <>Your free trial ends today</>}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Pick a plan now to keep accepting orders without interruption.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link to="/owner/billing"><Button variant="hero" size="sm">Choose plan</Button></Link>
          <button onClick={dismiss} className="p-1 rounded text-muted-foreground hover:bg-muted" aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // Past due: red, NOT dismissable while can_accept_orders is true (grace).
  // Hard-stop variant when grace expired.
  if (sub.status === "past_due") {
    const grace = sub.grace_days_remaining ?? 0;
    const hard = !sub.can_accept_orders;
    return (
      <div className={`mb-4 rounded-2xl border p-4 flex items-start gap-3 ${hard ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10"}`}>
        <AlertTriangle className={`w-5 h-5 mt-0.5 shrink-0 ${hard ? "text-destructive" : "text-amber-600"}`} />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">
            {hard ? "Your cafe is no longer accepting orders" : "Payment failed — please update your payment method"}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {hard
              ? "Renew your subscription to start taking orders again."
              : <>You have <strong>{grace}</strong> {grace === 1 ? "day" : "days"} of grace before ordering is paused.</>}
          </p>
        </div>
        <Link to="/owner/billing"><Button variant="hero" size="sm">Fix billing</Button></Link>
      </div>
    );
  }

  // Cancelled: hard stop banner. Not dismissable.
  if (sub.status === "cancelled") {
    return (
      <div className="mb-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 flex items-start gap-3">
        <CreditCard className="w-5 h-5 mt-0.5 shrink-0 text-destructive" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">Subscription cancelled</p>
          <p className="text-xs text-muted-foreground mt-0.5">Your cafe cannot accept new orders. Reactivate to continue.</p>
        </div>
        <Link to="/owner/billing"><Button variant="hero" size="sm">Reactivate</Button></Link>
      </div>
    );
  }

  // Paused (by super admin)
  if (sub.status === "paused") {
    return (
      <div className="mb-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 flex items-start gap-3">
        <Pause className="w-5 h-5 mt-0.5 shrink-0 text-destructive" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">Account paused by CafeBoost</p>
          <p className="text-xs text-muted-foreground mt-0.5">Your cafe cannot accept orders. Contact support to resolve.</p>
        </div>
        <a href="mailto:hello@cafeboost.app"><Button variant="outline" size="sm">Contact support</Button></a>
      </div>
    );
  }

  return null;
}
