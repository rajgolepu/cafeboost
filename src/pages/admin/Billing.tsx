import { useEffect, useState } from "react";
import { Loader2, Receipt } from "lucide-react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { fmtDateTime } from "@/lib/datetime";
import { supabase } from "@/integrations/supabase/client";

type Event = {
  id: string;
  cafe_id: string | null;
  subscription_id: string | null;
  event_type: string;
  amount_inr: number | null;
  razorpay_payment_id: string | null;
  razorpay_subscription_id: string | null;
  created_at: string;
};

const fmtINR = (n: number | null) =>
  n === null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export default function AdminBilling() {
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    document.title = "Billing events — CafeBoost Admin";
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("billing_events")
        .select("id, cafe_id, subscription_id, event_type, amount_inr, razorpay_payment_id, razorpay_subscription_id, created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (!cancelled) {
        setEvents((data as Event[]) ?? []);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <SuperAdminLayout title="Billing events" subtitle="Append-only audit log of subscription / payment events">
      {loading ? (
        <Card className="p-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></Card>
      ) : events.length === 0 ? (
        <Card className="p-10 text-center">
          <Receipt className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">No billing events yet</p>
          <p className="text-sm text-muted-foreground mt-2">Events appear here when subscriptions are created, charged, refunded, or modified.</p>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Cafe</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Razorpay refs</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{fmtDateTime(e.created_at)}</td>
                  <td className="px-4 py-3"><Badge variant="outline">{e.event_type}</Badge></td>
                  <td className="px-4 py-3 font-mono text-xs">{e.cafe_id?.slice(0, 8) ?? "—"}</td>
                  <td className="px-4 py-3 text-right font-semibold">{fmtINR(e.amount_inr)}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                    {e.razorpay_payment_id && <span>pay {e.razorpay_payment_id.slice(0, 14)}…</span>}
                    {e.razorpay_subscription_id && <span> sub {e.razorpay_subscription_id.slice(0, 14)}…</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </SuperAdminLayout>
  );
}
