import { useQuery } from "@tanstack/react-query";
import { Printer, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { fmtMoney } from "@/lib/currency";
import { fmtInt } from "@/lib/numbers";

/**
 * Day-end Z-report: what the till should reconcile against before closing.
 *
 * Numbers come from get_owner_analytics for TODAY only — the same
 * refund-aware source the dashboard uses (is_captured_revenue: a
 * partially-refunded order still took money; fully-refunded orders drop
 * out of gross but their refunds show in the refunds row).
 *
 * Print uses the same body.print-mode-thermal pass as the customer invoice
 * (index.css scopes @media print), so it lands correctly on 80mm rolls.
 */

type Analytics = {
  kpis?: {
    orders?: number;
    paid_orders?: number;
    pending_orders?: number;
    revenue?: number;
    avg_ticket?: number;
    refunds_total?: number;
    net_revenue?: number;
    new_customers?: number;
  };
  revenue_by_payment_method?: Array<{ method?: string; amount_cents?: number }>;
  cancellation_rate?: number;
  avg_prep_time_minutes?: number | null;
};

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash at counter",
  upi: "UPI / online",
  card: "Card / online",
  unknown: "Unlabelled",
};

export function DayReportDialog({ cafeId, cafeName, currency }: { cafeId: string; cafeName: string; currency?: string | null }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // yyyy-MM-dd
  const { data, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ["day-report", cafeId, today],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_owner_analytics", { _cafe_id: cafeId, _start: today, _end: today });
      if (error) throw error;
      return data as Analytics;
    },
    enabled: !!cafeId,
    staleTime: 60_000,
  });

  const k = data?.kpis ?? {};
  const byMethod = data?.revenue_by_payment_method ?? [];

  const printReport = () => {
    // 80mm counter printers: stamp the mode on <body> for the print pass and
    // clean up after (index.css @media print scopes the layout changes).
    document.body.classList.add("print-mode-thermal");
    const cleanup = () => {
      document.body.classList.remove("print-mode-thermal");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  };

  const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
    <div className={`flex justify-between gap-2 ${strong ? "font-bold text-foreground" : "text-sm"}`}>
      <span>{label}</span>
      <span className="font-mono-numbers tabular-nums">{value}</span>
    </div>
  );

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 h-8 shrink-0">
          <ScrollText className="w-3.5 h-3.5" /> Day report
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Day report — {cafeName}</DialogTitle>
          <DialogDescription>
            Today ({new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}). Reconcile the till against these numbers at close.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Crunching today's numbers…</p>
        ) : (
          <div className="thermal-shell space-y-3">
            <div className="space-y-1.5">
              <Row label="Orders placed" value={fmtInt(k.orders ?? 0)} />
              <Row label="Paid orders" value={fmtInt(k.paid_orders ?? 0)} />
              <Row label="Unpaid / abandoned" value={fmtInt(k.pending_orders ?? 0)} />
            </div>
            <div className="border-t border-border/60 pt-2 space-y-1.5">
              <Row label="Gross revenue" value={fmtMoney(Number(k.revenue ?? 0), currency)} />
              {byMethod.map((m) => (
                <Row
                  key={m.method ?? "unknown"}
                  label={`· ${METHOD_LABEL[(m.method ?? "unknown").toLowerCase()] ?? (m.method ?? "Other")}`}
                  value={fmtMoney(Number(m.amount_cents ?? 0) / 100, currency)}
                />
              ))}
              <Row label="Refunds issued" value={`− ${fmtMoney(Number(k.refunds_total ?? 0), currency)}`} />
              <Row label="Net collected" value={fmtMoney(Number(k.net_revenue ?? 0), currency)} strong />
            </div>
            <div className="border-t border-border/60 pt-2 space-y-1.5">
              <Row label="Average ticket" value={fmtMoney(Number(k.avg_ticket ?? 0), currency)} />
              <Row label="New customers" value={fmtInt(k.new_customers ?? 0)} />
              {data?.avg_prep_time_minutes != null && (
                <Row label="Avg prep time" value={`${Math.round(data.avg_prep_time_minutes)} min`} />
              )}
            </div>
            <p className="text-[10px] text-muted-foreground pt-1 text-center">
              Powered by CafeBoost
            </p>
          </div>
        )}

        <div className="flex gap-2 print:hidden">
          <Button variant="outline" className="flex-1" onClick={() => void refetch()} disabled={isRefetching}>
            {isRefetching ? "Refreshing…" : "Refresh"}
          </Button>
          <Button variant="hero" className="flex-1 gap-2" onClick={printReport} disabled={isLoading}>
            <Printer className="w-4 h-4" /> Print 80mm
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
