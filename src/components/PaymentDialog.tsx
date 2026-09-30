import { useEffect, useState } from "react";
import { Banknote, CheckCircle2, Loader2, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { openRazorpayCheckout } from "@/lib/razorpay";

function fmtMoney(n: number) {
  return `₹${n.toFixed(0)}`;
}

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orderId: string;
  cafeId: string;
  cafeName?: string;
  amount: number;
  customerName?: string;
  customerPhone?: string | null;
  /** When true, runner is collecting from a customer (offer cash + show-QR options). */
  runnerMode?: boolean;
  /** Whether this cafe accepts ONLINE payment (own Razorpay account configured).
   *  When false the customer sees Pay-at-Counter only. */
  onlinePayments?: boolean;
  /** Cafe's typical prep time — shown once payment is resolved. */
  prepMinutes?: number | null;
  onPaid?: () => void;
};

/**
 * Unified payment dialog for both customers and runners.
 *
 * - Customer: pick UPI (Razorpay, only when the cafe accepts online payments)
 *   or "I'll pay cash at the counter".
 * - Runner: pick cash or "show UPI QR to customer". The dialog polls payment
 *   status while waiting so the moment the webhook confirms the capture the
 *   UI flips to "Paid" and closes.
 * - Counter → online switch: after choosing cash the customer can still pay
 *   online later ("Pay Online Now"); set_payment_method flips the intent.
 *   If the counter already collected by then, razorpay-verify auto-refunds
 *   the online payment — the customer is never charged twice.
 */
export function PaymentDialog({
  open, onOpenChange, orderId, cafeId, cafeName, amount, customerName, customerPhone, runnerMode,
  onlinePayments = false, prepMinutes, onPaid,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [waitingUpi, setWaitingUpi] = useState(false);
  const [paid, setPaid] = useState(false);
  const [cashToken, setCashToken] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // The order total is GST-inclusive while the cart showed the pre-tax
  // subtotal — surface the split so ₹240 → ₹252 doesn't look like an
  // overcharge (found walking the checkout flow 2026-09-24).
  const [taxSplit, setTaxSplit] = useState<{ subtotal: number; tax: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPaid(false); setWaitingUpi(false); setTaxSplit(null);
    let cancelled = false;
    void supabase
      .from("orders")
      .select("subtotal, tax_amount")
      .eq("id", orderId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data && Number(data.tax_amount) > 0) {
          setTaxSplit({ subtotal: Number(data.subtotal), tax: Number(data.tax_amount) });
        }
      });
    return () => { cancelled = true; };
  }, [open, orderId]);

  // Poll payment status while we're waiting for an external capture.
  useEffect(() => {
    if (!open || !waitingUpi) return;
    let stop = false;
    const tick = async () => {
      const { data } = await supabase.from("orders").select("payment_status").eq("id", orderId).maybeSingle();
      if (stop) return;
      if (data?.payment_status === "paid") {
        setPaid(true); setWaitingUpi(false);
        toast.success("Payment received");
        onPaid?.();
        setTimeout(() => onOpenChange(false), 900);
      }
    };
    const i = setInterval(() => void tick(), 2500);
    void tick();
    return () => { stop = true; clearInterval(i); };
  }, [open, waitingUpi, orderId, onOpenChange, onPaid]);

  // For CUSTOMERS — just marks intent, does NOT mark as paid
  const chooseCash = async () => {
    setBusy(true);
    const { error } = await supabase
      .rpc('set_payment_method', { _order_id: orderId, _method: 'cash' });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setCashToken(true);
    onPaid?.();
  };

  // Customer walks away before choosing a method: REQUEST cancellation (the
  // cafe confirms it — no auto-cancel anywhere). Keeps the dialog from being
  // a dead end; the order only truly dies once staff/owner cancels it.
  const cancelOrder = async () => {
    setCancelling(true);
    const { error } = await supabase.rpc("cancel_order_by_customer", { _order_id: orderId });
    setCancelling(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Cancellation requested — the cafe will confirm it.");
    onOpenChange(false);
  };

  const prepLine = (cls = "text-xs text-muted-foreground mt-1") =>
    prepMinutes ? (
      <p className={cls}>Typically ready in ~{prepMinutes} min after the cafe accepts.</p>
    ) : null;

  // For RUNNERS only — confirms cash was physically collected
  const confirmCashCollected = async () => {
    setBusy(true);
    const { error } = await supabase
      .rpc('mark_order_paid', { _order_id: orderId });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setPaid(true);
    toast.success("Cash collected — order marked as paid");
    onPaid?.();
    setTimeout(() => onOpenChange(false), 900);
  };

  const payUpi = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("razorpay-create-order", { body: { order_id: orderId } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const d = data as { key_id: string; razorpay_order_id: string; amount: number };
      if (!d.razorpay_order_id) throw new Error("Failed to create payment order — please try again");
      setWaitingUpi(true);
      await openRazorpayCheckout({
        key_id: d.key_id,
        amount: d.amount,
        order_id: d.razorpay_order_id,
        name: cafeName ?? "Cafe",
        description: `Order #${orderId.slice(0, 6).toUpperCase()}`,
        prefill: { name: customerName, contact: customerPhone ?? undefined },
        onSuccess: async (resp) => {
          setWaitingUpi(false);
          // DON'T optimistically mark paid — wait for server verification.
          // The Razorpay modal can close on a non-payment event in some
          // browser flows, and we must not clear the cart until the
          // signature is verified.
          try {
            const { data, error } = await supabase.functions.invoke("razorpay-verify", {
              body: {
                razorpay_order_id: resp.razorpay_order_id,
                razorpay_payment_id: resp.razorpay_payment_id,
                razorpay_signature: resp.razorpay_signature,
                order_id: orderId
              }
            });
            if (error || (data && (data as { error?: string }).error)) {
              // Verification FAILED — show error, do NOT mark as paid.
              const msg = (data as { error?: string })?.error ?? error?.message ?? "Verification failed";
              // Cash was collected at the counter while this online payment
              // completed — it is auto-refunded server-side. Tell the customer
              // instead of showing a scary "unverified" message.
              if (msg.includes("already paid at the counter")) {
                toast.info(msg);
                setPaid(true);
                onPaid?.();
                setTimeout(() => onOpenChange(false), 1200);
                return;
              }
              toast.error(`Payment unverified: ${msg}. If money was deducted, it will be auto-refunded within 5-7 days.`);
              setPaid(false);
              return;
            }
            setPaid(true);
            toast.success("Payment received");
            onPaid?.();
            setTimeout(() => onOpenChange(false), 900);
          } catch (err) {
            console.error(err);
            toast.error("Verification failed — if money was deducted, it will be auto-refunded within 5-7 days.");
            setPaid(false);
            // Do NOT call onPaid — cart stays.
          }
        },
        onDismiss: () => { setWaitingUpi(false); toast("Checkout closed — you can retry anytime"); },
      });
    } catch (e) {
      const msg = (e as Error).message || "Payment failed";
      if (msg.includes("Online payments are not available") || msg.includes("keys not configured") || msg.includes("RAZORPAY")) {
        toast.error("Online payment isn't available here — please pay at the counter.");
      } else if (msg.includes("already paid")) {
        toast.info("This order is already paid!");
      } else {
        toast.error(msg);
      }
      setWaitingUpi(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => {
      if (!v && !paid && !cashToken && !waitingUpi && !runnerMode) {
        toast.info("Please select a payment method to proceed.");
        return;
      }
      onOpenChange(v);
    }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Smartphone className="w-4 h-4" /> Pay {fmtMoney(amount)}
          </DialogTitle>
          <DialogDescription>
            {runnerMode ? "Collect payment from the customer." : `Complete your order at ${cafeName ?? "the cafe"}.`}
            {taxSplit && (
              <span className="block text-xs mt-1">
                {fmtMoney(taxSplit.subtotal)} + GST {fmtMoney(taxSplit.tax)} = {fmtMoney(amount)}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {paid ? (
          <div className="text-center py-8">
            <CheckCircle2 className="w-14 h-14 text-success mx-auto mb-2" />
            <p className="text-xl font-bold">Payment received</p>
            {prepLine()}
          </div>
        ) : cashToken ? (
          <div className="text-center py-6 space-y-4">
            <div className="w-20 h-20 bg-accent-soft rounded-full flex items-center justify-center mx-auto mb-2">
              <Banknote className="w-10 h-10 text-accent" />
            </div>
            <div>
              <p className="text-2xl font-bold">Token: #{orderId.slice(0, 6).toUpperCase()}</p>
              <p className="text-sm text-muted-foreground mt-2 px-4 italic font-medium">
                "You can pay to the <b>runners</b> or at the <b>counter</b>."
              </p>
              <p className="text-[11px] text-muted-foreground mt-2 px-4">
                Note: The kitchen will start preparing once staff accepts your order.
              </p>
            </div>
            <div className="bg-muted p-3 rounded-lg text-xs flex items-start gap-2 text-left">
              <CheckCircle2 className="w-4 h-4 text-success mt-0.5 shrink-0" />
              <p>
                {onlinePayments
                  ? <>You can still pay online anytime from your <b>Orders</b> page if you change your mind.</>
                  : <>Your order is on its way — hand over cash at the <b>counter</b> or to a <b>runner</b> when you collect.</>}
              </p>
            </div>
            {prepLine()}
            <div className="flex flex-col gap-2">
              {onlinePayments && (
                <Button variant="hero" className="w-full h-12" onClick={() => { setCashToken(false); setWaitingUpi(false); }}>
                  Pay Online Now
                </Button>
              )}
              <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => onOpenChange(false)}>
                Pay at counter later (Close)
              </Button>
            </div>
          </div>
        ) : waitingUpi ? (
          <div className="text-center py-8 space-y-3">
            <Loader2 className="w-10 h-10 animate-spin mx-auto text-muted-foreground" />
            <div>
              <p className="font-semibold">Waiting for payment confirmation…</p>
              <p className="text-xs text-muted-foreground mt-1">Complete the UPI flow on your phone. We'll detect it automatically.</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setWaitingUpi(false)}><X className="w-4 h-4 mr-1" /> Cancel & choose another method</Button>
          </div>
            ) : (
              <div className="space-y-3">
                {runnerMode ? (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-muted/50 p-4 text-center">
                      <p className="text-3xl font-bold">{fmtMoney(amount)}</p>
                      <p className="text-xs text-muted-foreground mt-1">Amount to collect from {customerName ?? "customer"}</p>
                    </div>

                    <Button
                      onClick={confirmCashCollected}
                      variant="default"
                      size="lg"
                      className="w-full gap-2 h-16 text-base"
                      disabled={busy}
                    >
                      <Banknote className="w-6 h-6" />
                      <div className="text-left flex-1">
                        <p className="font-bold">Collect {fmtMoney(amount)} Cash</p>
                        <p className="text-[11px] opacity-80 font-normal">Tap after receiving cash from customer</p>
                      </div>
                    </Button>

                    {/* Conditional RENDER, not `hidden`: Tailwind's inline-flex
                        on the button defeats the [hidden] attribute, which
                        showed the UPI option for cafes WITHOUT Razorpay
                        (owner report 2026-09-26). */}
                    {onlinePayments && (
                      <Button
                        onClick={payUpi}
                        variant="outline"
                        size="lg"
                        className="w-full gap-2 h-14"
                        disabled={busy}
                      >
                        <Smartphone className="w-5 h-5" />
                        <div className="text-left flex-1">
                          <p className="font-semibold">Show UPI QR to Customer</p>
                          <p className="text-[11px] opacity-80 font-normal">Customer scans and pays via GPay / PhonePe</p>
                        </div>
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {onlinePayments && (
                      <Button
                        onClick={payUpi}
                        data-testid="pay-upi"
                        variant="hero"
                        size="lg"
                        className="w-full gap-2 h-14"
                        disabled={busy}
                      >
                        <Smartphone className="w-5 h-5" />
                        <div className="text-left flex-1">
                          <p className="font-semibold">Pay with UPI</p>
                          <p className="text-[11px] opacity-80 font-normal">GPay · PhonePe · Paytm · any UPI app</p>
                        </div>
                      </Button>
                    )}

                    <Button
                      onClick={chooseCash}
                      data-testid="pay-counter"
                      variant={onlinePayments ? "outline" : "hero"}
                      size="lg"
                      className="w-full gap-2 h-14"
                      disabled={busy}
                    >
                      <Banknote className="w-5 h-5" />
                      <div className="text-left flex-1">
                        <p className="font-semibold">Pay at Counter</p>
                        <p className="text-[11px] opacity-80 font-normal">Order is sent now — pay when you collect</p>
                      </div>
                    </Button>

                    {!runnerMode && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full text-destructive/80 hover:text-destructive"
                        disabled={busy || cancelling}
                        onClick={cancelOrder}
                      >
                        {cancelling ? "Cancelling…" : "Cancel this order"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
      </DialogContent>
    </Dialog>
  );
}
