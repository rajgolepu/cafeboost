import { useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PaymentDialog } from "./PaymentDialog";
import { useCafePaymentOptions } from "@/hooks/useCafePaymentOptions";
import { fmtMoney } from "@/lib/currency";

type Props = {
  orderId: string;
  cafeId: string;
  cafeName?: string;
  customerName?: string;
  customerPhone?: string | null;
  amount: number;
  onPaid?: () => void;
  size?: "sm" | "default" | "lg";
  variant?: "hero" | "outline" | "default";
  runnerMode?: boolean;
  label?: string;
};

/** Thin trigger button → PaymentDialog. Resolves per-cafe online payment availability. */
export function PayWithUpiButton({ orderId, cafeId, cafeName, customerName, customerPhone, amount, onPaid, size = "default", variant = "hero", runnerMode, label }: Props) {
  const [open, setOpen] = useState(false);
  const { data: opts } = useCafePaymentOptions(cafeId);
  const onlinePayments = opts?.online_payments === true;
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)} className="gap-2">
        <Smartphone className="w-4 h-4" />
        {label ?? `Pay ${fmtMoney(amount)}`}
      </Button>
      <PaymentDialog
        open={open}
        onOpenChange={setOpen}
        orderId={orderId}
        cafeId={cafeId}
        cafeName={cafeName}
        amount={amount}
        customerName={customerName}
        customerPhone={customerPhone}
        runnerMode={runnerMode}
        onlinePayments={onlinePayments}
        onPaid={onPaid}
      />
    </>
  );
}
