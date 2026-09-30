import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Loader2, Printer, ArrowLeft, CheckCircle2, Clock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type Order = {
  id: string; created_at: string; paid_at: string | null;
  customer_name: string; customer_phone: string | null;
  status: string; payment_status: string; payment_method: string | null;
  source: string; table_no: string | null;
  subtotal: number; tax_amount: number; total_amount: number;
  earned_points: number; notes: string | null; cafe_id: string;
  invoice_number: string | null; discount_amount: number;
};
type Item = { id: string; name: string; price: number; quantity: number };
type Cafe = { name: string; address: string | null; city: string | null; phone: string | null; email: string | null; currency: string | null; tax_rate: number | null; gstin: string | null; };

export default function CustomerInvoice() {
  const { id } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [cafe, setCafe] = useState<Cafe | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => { document.title = "Invoice — CafeBoost"; }, []);
  // Refetch while unpaid (2026-09-26 review): payment can confirm in another
  // tab or at the counter AFTER this page opened — a single-shot fetch left
  // the "Invoice not available yet" screen up forever.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let confirmed = false;
    const load = async () => {
      if (confirmed) return;
      const { data: o } = await supabase.from("orders").select("*").eq("id", id).maybeSingle();
      if (cancelled) return;
      if (!o) { setLoading(false); return; }
      if (o.payment_status === "paid") { confirmed = true; clearInterval(timer); }
      setOrder(o);
      const [{ data: oi }, { data: inv }] = await Promise.all([
        supabase.from("order_items").select("id, name, price, quantity").eq("order_id", id),
        // gstin no longer lives on the public cafes_safe view (audit
        // 2026-09-28: it let any visitor harvest every tenant's tax id).
        // This RPC returns the invoice identity only to a customer who has
        // an order/booking at that cafe, or its owner/staff.
        supabase.rpc("get_cafe_invoice_details", { _cafe_id: o.cafe_id }),
      ]);
      if (cancelled) return;
      setItems((oi as Item[]) ?? []);
      const invJson = inv as unknown as Cafe & { error?: string } | null;
      setCafe(invJson && !invJson.error ? invJson : null);
      setLoading(false);
    };
    const timer = setInterval(() => {
      // Keep polling only until the invoice becomes payable.
      if (!cancelled) void load();
    }, 10_000);
    void load();
    return () => { cancelled = true; clearInterval(timer); };
  }, [id]);

  if (loading) return <div className="min-h-screen grid place-items-center"><PageSkeleton variant="detail" /></div>;
  if (!order) return <div className="min-h-screen grid place-items-center text-muted-foreground">Invoice not found.</div>;

  if (order.payment_status !== "paid") {
    return (
      <div className="min-h-screen grid place-items-center text-center px-4">
        <div>
          <Clock className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">Invoice not available yet</p>
          <p className="text-sm text-muted-foreground mt-2">
            Your invoice will be available here once payment is confirmed.
          </p>
          <Link to="/app/orders">
            <Button variant="outline" className="mt-6">Back to orders</Button>
          </Link>
        </div>
      </div>
    );
  }

  const currency = cafe?.currency ?? "INR";
  // Use en-IN locale for proper Indian number formatting (1,00,000 grouping)
  // and whole-rupee display (no .00 on round amounts).
  const fmt = (n: number) => {
    const val = Number(n) || 0;
    try {
      return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(val);
    } catch {
      return `₹${val.toFixed(2)}`;
    }
  };
  const isPaid = order.payment_status === "paid";

  // Sanity check — tax can never exceed subtotal
  const safeTaxAmount = Math.min(Number(order.tax_amount), Number(order.subtotal));
  const computedTotal = Number(order.subtotal) + safeTaxAmount - Number(order.discount_amount || 0);
  // Use order.total_amount but sanity check it matches computed
  const displayTotal = Math.abs(Number(order.total_amount) - computedTotal) < 1
    ? Number(order.total_amount)  // DB value is correct, use it
    : computedTotal;               // DB value is wrong, use computed

  const printInvoice = (thermal: boolean) => {
    // 80mm counter printers: stamp the mode on <body> for the print pass and
    // clean up after (index.css @media print scopes the layout changes).
    if (thermal) document.body.classList.add("print-mode-thermal");
    const cleanup = () => {
      document.body.classList.remove("print-mode-thermal");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  };

  return (
    <div className="min-h-screen bg-muted/30 py-8 print:bg-white print:py-0">
      <div className="max-w-2xl mx-auto px-4 thermal-shell">
        <div className="flex items-center justify-between mb-4 print:hidden">
          <Link to="/app/orders"><Button variant="ghost" size="sm"><ArrowLeft className="w-4 h-4 mr-1" /> Back to orders</Button></Link>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => printInvoice(true)}><Printer className="w-4 h-4 mr-2" /> Print 80mm</Button>
            <Button variant="hero" size="sm" onClick={() => printInvoice(false)}><Printer className="w-4 h-4 mr-2" /> Print invoice</Button>
          </div>
        </div>

        <Card className="p-8 thermal-root print:shadow-none print:border-0">
          <header className="flex items-start justify-between gap-4 pb-6 border-b border-border">
            <div>
              <h1 className="text-2xl font-bold">{cafe?.name ?? "Cafe"}</h1>
              {cafe?.address && <p className="text-xs text-muted-foreground mt-1">{cafe.address}{cafe.city ? `, ${cafe.city}` : ""}</p>}
              {cafe?.phone && <p className="text-xs text-muted-foreground">📞 {cafe.phone}</p>}
              {cafe?.gstin && <p className="text-xs text-muted-foreground">GSTIN: {cafe.gstin}</p>}
            </div>
            <div className="text-right">
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                {cafe?.gstin ? "Tax Invoice" : "Receipt"}
              </p>
              <p className="font-mono text-sm font-bold">
                {order.invoice_number ?? `#${order.id.slice(0, 8).toUpperCase()}`}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {new Date(order.created_at).toLocaleString("en-IN", {
                  day: "2-digit", month: "short", year: "numeric",
                  hour: "2-digit", minute: "2-digit", hour12: true,
                })}
              </p>
              <span className={`inline-flex items-center gap-1 text-xs uppercase tracking-wider font-semibold mt-2 px-2 py-1 rounded-full ${isPaid ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
                {isPaid ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                {order.payment_status}
              </span>
            </div>
          </header>

          <section className="grid sm:grid-cols-2 gap-6 py-6 border-b border-border text-sm">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold mb-1">Billed to</p>
              <p className="font-medium">{order.customer_name}</p>
              {order.customer_phone && <p className="text-muted-foreground text-xs">{order.customer_phone}</p>}
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold mb-1">Order info</p>
              <p className="text-xs text-muted-foreground">Source: <span className="text-foreground">{order.source}</span></p>
              {order.table_no && <p className="text-xs text-muted-foreground">Table: <span className="text-foreground">{order.table_no}</span></p>}
              {cafe?.gstin && (
                <p className="text-xs text-muted-foreground">
                  SAC Code: <span className="text-foreground">996331</span>
                </p>
              )}
              <p className="text-xs text-muted-foreground">Status: <span className="text-foreground">{order.status}</span></p>
              <p className="text-xs text-muted-foreground">
                Payment: <span className="text-foreground capitalize">
                  {order.payment_method === "upi" ? "UPI" : order.payment_method === "cash" ? "Cash" : "Pending"}
                </span>
              </p>
            </div>
          </section>

          <table className="w-full text-sm my-6">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-muted-foreground">
                <th className="text-left py-2 font-semibold">Item</th>
                <th className="text-center py-2 font-semibold w-16">Qty</th>
                <th className="text-right py-2 font-semibold w-24">Price</th>
                <th className="text-right py-2 font-semibold w-28">Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map(it => (
                <tr key={it.id} className="border-t border-border">
                  <td className="py-2.5">{it.name}</td>
                  <td className="text-center py-2.5">{it.quantity}</td>
                  <td className="text-right py-2.5">{fmt(Number(it.price))}</td>
                  <td className="text-right py-2.5 font-medium">{fmt(Number(it.price) * it.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="ml-auto w-full sm:w-72 space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{fmt(Number(order.subtotal))}</span></div>
            {safeTaxAmount > 0 && (
              cafe?.gstin && cafe?.tax_rate ? (
                /* GST registered cafe — show proper CGST + SGST split */
                <>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">
                      CGST @ {((cafe.tax_rate) / 2).toFixed(1)}%
                    </span>
                    <span>{fmt(safeTaxAmount / 2)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">
                      SGST @ {((cafe.tax_rate) / 2).toFixed(1)}%
                    </span>
                    <span>{fmt(safeTaxAmount / 2)}</span>
                  </div>
                </>
              ) : (
                /* Non-GST cafe — just show as taxes & charges */
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Taxes & charges</span>
                  <span>{fmt(safeTaxAmount)}</span>
                </div>
              )
            )}
            {Number(order.discount_amount) > 0 && (
              <div className="flex justify-between text-xs text-success">
                <span>Discount</span>
                <span>− {fmt(Number(order.discount_amount))}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-base pt-2 border-t border-border mt-2"><span>Total</span><span>{fmt(displayTotal)}</span></div>
            {cafe?.gstin && (
              <p className="text-[11px] text-muted-foreground mt-1 font-mono">
                GSTIN: {cafe.gstin}
              </p>
            )}
            {order.earned_points > 0 && (
              <div className="flex justify-between text-xs text-accent-foreground bg-accent-soft px-2 py-1.5 rounded mt-3">
                <span>Loyalty points {isPaid ? "earned" : "pending"}</span><span className="font-bold">+{order.earned_points} pts</span>
              </div>
            )}
          </div>

          {order.notes && (
            <div className="mt-6 pt-4 border-t border-border text-xs">
              <p className="text-muted-foreground uppercase tracking-wider font-semibold mb-1">Notes</p>
              <p className="whitespace-pre-wrap">{order.notes}</p>
            </div>
          )}

          <footer className="mt-8 pt-4 border-t border-border text-center text-[11px] text-muted-foreground">
            Thank you for visiting {cafe?.name ?? "us"} · Powered by CafeBoost
          </footer>
        </Card>
      </div>
    </div>
  );
}
