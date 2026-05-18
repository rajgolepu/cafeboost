import { useEffect, useState } from "react";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { getPushStatus, subscribeToPush, unsubscribeFromPush, type PushStatus } from "@/lib/push";

/**
 * Self-contained push notification toggle. Drop into a Settings/Profile
 * page. Handles permission states (unsupported, denied, default, subscribed)
 * with sensible UX.
 */
export function PushNotificationToggle({ cafeId, label = "Notifications" }: { cafeId?: string; label?: string }) {
  const [status, setStatus] = useState<PushStatus>("default");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getPushStatus().then((s) => { if (!cancelled) setStatus(s); });
    return () => { cancelled = true; };
  }, []);

  const onToggle = async () => {
    setBusy(true);
    try {
      if (status === "subscribed") {
        const r = await unsubscribeFromPush();
        if (r.ok) {
          setStatus("default");
          toast.success("Notifications turned off");
        } else {
          toast.error(r.reason ?? "Couldn't unsubscribe");
        }
      } else {
        const r = await subscribeToPush({ cafeId });
        if (r.ok) {
          setStatus("subscribed");
          toast.success("Notifications enabled");
        } else {
          toast.error(r.reason ?? "Couldn't enable notifications");
        }
      }
    } finally {
      setBusy(false);
    }
  };

  if (status === "unsupported") {
    return <p className="text-xs text-muted-foreground">Notifications aren't supported in this browser.</p>;
  }

  if (status === "denied") {
    return (
      <div className="text-xs text-muted-foreground">
        Notifications are blocked. Enable them in your browser settings, then reload.
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border">
      <div className="flex items-center gap-2">
        {status === "subscribed" ? <Bell className="w-4 h-4 text-accent" /> : <BellOff className="w-4 h-4 text-muted-foreground" />}
        <div>
          <p className="text-sm font-semibold">{label}</p>
          <p className="text-xs text-muted-foreground">
            {status === "subscribed" ? "On — you'll get push alerts" : "Off — you won't get alerts"}
          </p>
        </div>
      </div>
      <Button variant={status === "subscribed" ? "outline" : "hero"} size="sm" onClick={onToggle} disabled={busy}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : status === "subscribed" ? "Turn off" : "Turn on"}
      </Button>
    </div>
  );
}
