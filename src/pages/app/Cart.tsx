import { useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useCart } from "@/lib/cartContext";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { realName } from "@/lib/profileDisplay";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Trash2, ShoppingBag, X } from "lucide-react";
import { PaymentDialog } from "@/components/PaymentDialog";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { currencySymbol } from "@/lib/currency";
import { useState } from "react";
import { placeOrder } from "@/services/orderService";
import { useCafePaymentOptions } from "@/hooks/useCafePaymentOptions";

/**
 * Full-page cart view at /app/cart.
 *
 * Gives the cart a real URL so share-links and the browser back button
 * behave correctly, and always renders contents inline rather than
 * behind a bottom sheet.
 */
export default function Cart() {
  const { cart, total, count, inc, dec, remove, clear } = useCart();
  const cafe = useActiveCafe();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [placing, setPlacing] = useState(false);
  const [paidOrder, setPaidOrder] = useState<{ id: string; total: number } | null>(null);
  const { data: paymentOpts } = useCafePaymentOptions(cafe?.id);
  const onlinePayments = paymentOpts?.online_payments === true;

  useEffect(() => { document.title = "Cart · CafeBoost"; }, []);

  // Auto-open the cart on entry if we got here via the "View cart" sheet link.
  useEffect(() => {
    if (location.state && (location.state as { autoOpen?: boolean }).autoOpen) {
      // No-op — the page itself IS the open cart.
    }
  }, [location.state]);

  if (!cafe) {
    return <><PageHeader title="Cart" /><NoCafeSelected message="Pick a cafe to view your cart." /></>;
  }

  if (cart.length === 0 && !paidOrder) {
    return (
      <>
        <PageHeader title="Cart" subtitle={cafe.name} />
        <div className="max-w-xl mx-auto px-4 pb-16">
          <SurfaceCard className="p-10 text-center border-dashed">
            <div className="w-16 h-16 rounded-2xl bg-muted/60 grid place-items-center mx-auto mb-3">
              <ShoppingBag className="w-7 h-7 text-muted-foreground/50" />
            </div>
            <p className="text-lg font-bold">Your cart is empty</p>
            <p className="text-xs text-muted-foreground mt-1">Add some coffee or snacks to get started</p>
            <Button variant="hero" size="lg" className="mt-5" onClick={() => navigate("/app/menu")}>
              <ArrowLeft className="w-4 h-4 mr-1" /> Browse menu
            </Button>
          </SurfaceCard>
        </div>
      </>
    );
  }

  const handleCheckout = async () => {
    if (!user) {
      toast.error("Please sign in to place an order");
      navigate("/auth?returnTo=/app/cart");
      return;
    }
    if (placing) return;
    setPlacing(true);
    try {
      const result = await placeOrder({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName: realName(profile?.full_name, profile?.phone) ?? "Guest",
        customerPhone: profile?.phone ?? null,
        cart: cart.map(c => ({ id: c.id, qty: c.qty })),
        source: "app",
        tableNo: null,
      });
      if (result) {
        setPaidOrder({ id: result.id, total: result.totalAmount });
        clear();
      }
    } catch (e: unknown) {
      toast.error((e as Error).message || "Could not place order");
    } finally {
      setPlacing(false);
    }
  };

  return (
    <>
      <PageHeader title="Cart" subtitle={cafe.name} />
      <div className="max-w-xl mx-auto px-4 pb-24">
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs text-muted-foreground font-semibold">
            {count} {count === 1 ? "item" : "items"}
          </p>
          {count > 0 && (
            <button
              onClick={clear}
              className="text-[11px] font-bold text-muted-foreground hover:text-destructive transition-colors px-2 py-1"
            >
              Clear all
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-border/60 bg-card overflow-hidden divide-y divide-border/40 mb-4">
          {cart.map(c => (
            <div key={c.id} className="flex items-center justify-between py-3 px-3 hover:bg-muted/40">
              <div className="min-w-0 flex-1 mr-3">
                <p className="text-sm font-bold text-foreground truncate">{c.name}</p>
                <p className="text-[11px] text-muted-foreground font-semibold mt-0.5 tabular-nums">
                  {currencySymbol(cafe.currency)}{Number(c.price).toFixed(2)} each
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => dec(c.id)}
                  className="w-8 h-8 rounded-full bg-muted hover:bg-muted/70 grid place-items-center"
                  aria-label="Decrease"
                >
                  <X className="w-3 h-3" />
                </button>
                <span className="text-sm font-bold w-6 text-center tabular-nums">{c.qty}</span>
                <button
                  onClick={() => inc(c.id)}
                  className="w-8 h-8 rounded-full bg-accent text-accent-foreground grid place-items-center"
                  aria-label="Increase"
                >
                  +
                </button>
              </div>
              <span className="text-sm font-bold min-w-[64px] text-right tabular-nums ml-2">
                {currencySymbol(cafe.currency)}{(Number(c.price) * c.qty).toFixed(2)}
              </span>
              <button
                onClick={() => remove(c.id)}
                className="w-7 h-7 rounded-full hover:bg-destructive/10 grid place-items-center text-muted-foreground hover:text-destructive ml-1"
                aria-label="Remove"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {/* Sticky footer with total + Pay button */}
        <div className="sticky bottom-24 bg-card/90 backdrop-blur-md rounded-2xl border border-border/60 p-4 shadow-elegant">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Total</span>
            <span className="text-2xl font-bold text-foreground tabular-nums">
              {currencySymbol(cafe.currency)}{total.toFixed(2)}
            </span>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="lg"
              className="flex-1 h-12 text-xs font-bold rounded-xl"
              onClick={() => navigate("/app/menu")}
            >
              + Add more
            </Button>
            <Button
              variant="hero"
              size="lg"
              className="flex-[1.5] h-12 text-xs font-bold rounded-xl"
              onClick={handleCheckout}
              disabled={placing}
            >
              {placing ? "Placing…" : `Pay ${currencySymbol(cafe.currency)}${total.toFixed(2)}`}
            </Button>
          </div>
        </div>

        {paidOrder && (
          <PaymentDialog
            open={!!paidOrder}
            onOpenChange={(v) => {
              if (!v) { setPaidOrder(null); navigate("/app/orders"); }
            }}
            orderId={paidOrder.id}
            cafeId={cafe.id}
            cafeName={cafe.name}
            amount={paidOrder.total}
            customerName={realName(profile?.full_name, profile?.phone) ?? "Guest"}
            customerPhone={profile?.phone}
            onlinePayments={onlinePayments}
            onPaid={() => { setPaidOrder(null); navigate("/app/orders"); }}
          />
        )}
      </div>
    </>
  );
}
