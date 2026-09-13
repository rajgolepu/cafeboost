/**
 * PushEnablePrompt — one-time, non-naggy prompt to turn on browser push.
 *
 * Shows a small banner-style card when the user is signed in, push is
 * supported, permission hasn't been denied, and there's no active
 * subscription yet. Dismissed explicitly or permanently after subscribe.
 *
 * Uses the existing lib/push.ts helpers (permission + subscribeToPush +
 * push_subscriptions upsert) — this component only owns the UX.
 */
import { useEffect, useState } from "react";
import { Bell, BellOff, Loader2, X, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { subscribeToPush, getPushStatus, type PushStatus } from "@/lib/push";

const DISMISS_KEY = "cafeboost:push-prompt-dismissed";

export function PushEnablePrompt({ cafeId, audience }: { cafeId?: string; audience: "owner" | "customer" }) {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  // Persist dismiss to localStorage so it survives tab/session changes.
  // sessionStorage was resetting on every new tab, causing the prompt to
  // re-appear annoyingly. Users who explicitly dismiss should not see it again.
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; }
  });

  useEffect(() => {
    let cancelled = false;
    void getPushStatus().then((s) => { if (!cancelled) setStatus(s); });
    return () => { cancelled = true; };
  }, []);

  if (!status || dismissed) return null;
  // Only prompt in the "default" state — denied/unsupported/subscribed
  // all have their own handling elsewhere.
  if (status !== "default" && status !== "needs_install") return null;

  const onEnable = async () => {
    setBusy(true);
    try {
      const r = await subscribeToPush({ cafeId });
      if (r.ok) setStatus("subscribed");
      else if (r.reason) { /* denied or unsupported now — re-check */ await getPushStatus().then(setStatus); }
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ }
    setDismissed(true);
  };

  // iOS in a browser tab: a "Turn on alerts" button cannot work (Apple only
  // delivers web push to an installed PWA). Show the actual steps instead of
  // a button that silently fails.
  if (status === "needs_install") {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-accent/25 bg-accent/[0.06] p-3.5 mb-4" role="note">
        <div className="w-9 h-9 rounded-lg bg-accent/15 grid place-items-center shrink-0">
          <Bell className="w-4.5 h-4.5 text-accent" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-foreground">Add CafeBoost to your Home Screen</p>
          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
            On iPhone, order alerts only work once the app is installed. Tap
            {" "}<Share className="inline w-3.5 h-3.5 -mt-0.5 mx-0.5" /> Share, then
            {" "}<span className="font-semibold text-foreground">Add to Home Screen</span>, and open
            CafeBoost from there to turn on alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss notification prompt"
          className="text-muted-foreground/60 hover:text-foreground transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const copy =
    audience === "owner"
      ? { title: "Never miss an order", body: "Get browser alerts for new orders, bookings, and refunds — even when this tab is in the background." }
      : { title: "Order updates, live", body: "Know the moment your order is accepted or ready — even when CafeBoost isn't in focus." };

  return (
    <div className="flex items-start gap-3 rounded-xl border border-accent/25 bg-accent/[0.06] p-3.5 mb-4" role="note">
      <div className="w-9 h-9 rounded-lg bg-accent/15 grid place-items-center shrink-0">
        <Bell className="w-4.5 h-4.5 text-accent" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-foreground">{copy.title}</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{copy.body}</p>
        <div className="flex items-center gap-2 mt-2.5">
          <Button size="sm" variant="hero" className="h-8 text-xs" onClick={onEnable} disabled={busy}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Bell className="w-3.5 h-3.5 mr-1" />}
            Turn on alerts
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground" onClick={dismiss}>
            <BellOff className="w-3.5 h-3.5 mr-1" /> Not now
          </Button>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss notification prompt"
        className="text-muted-foreground/60 hover:text-foreground transition-colors shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
