import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Check, ArrowRight, UtensilsCrossed, QrCode, Settings, Rocket, Sparkles, Loader2, Armchair } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";

/**
 * OnboardingChecklist
 *
 * Shown on the owner Dashboard when the cafe hasn't been marked as
 * onboarded yet. Walks the owner through the things they actually
 * need to do before customers can place a real order:
 *
 *   1. Add at least one menu item
 *   2. Review tables for bookings (new cafes start with 4 defaults they
 *      can rename or delete)
 *   3. Generate / share the cafe QR (always available, just nudges them)
 *   4. Configure cafe details (tax rate, opening hours via /owner/settings)
 *   5. Flip "accept_online_orders" on and mark onboarding complete
 *
 * Once all required items are checked, a "Go live" button completes
 * onboarding atomically.
 */
type Cafe = Tables<"cafes">;

type Props = {
  cafe: Cafe;
  onCompleted: () => void;
};

type StepState = {
  hasMenu: boolean;
  hasTables: boolean;
  hasContact: boolean;
  hasOpeningHours: boolean;
};

export function OnboardingChecklist({ cafe, onCompleted }: Props) {
  const [state, setState] = useState<StepState | null>(null);
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [{ count }, { count: tableCount }] = await Promise.all([
        supabase
          .from("menu_items")
          .select("id", { count: "exact", head: true })
          .eq("cafe_id", cafe.id),
        supabase
          .from("tables")
          .select("id", { count: "exact", head: true })
          .eq("cafe_id", cafe.id),
      ]);

      if (cancelled) return;
      const oh = (cafe.opening_hours ?? {}) as Record<string, unknown>;
      setState({
        hasMenu: (count ?? 0) > 0,
        // New cafes are seeded with 4 default tables (B1 fix), so this
        // usually starts done — the step surfaces that bookings are ready.
        hasTables: (tableCount ?? 0) > 0,
        hasContact: Boolean(cafe.phone || cafe.email || cafe.address),
        hasOpeningHours: Object.keys(oh).length > 0,
      });
    })();
    return () => { cancelled = true; };
  }, [cafe.id, cafe.phone, cafe.email, cafe.address, cafe.opening_hours]);

  const goLive = async () => {
    setCompleting(true);
    const { error } = await supabase
      .from("cafes")
      .update({ onboarding_completed: true, accept_online_orders: true })
      .eq("id", cafe.id);
    setCompleting(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("You're live! Customers can now place orders.");
    onCompleted();
  };

  if (!state) {
    return (
      <Card className="p-6 mb-6">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </Card>
    );
  }

  const steps = [
    {
      key: "menu",
      label: "Add at least one menu item",
      to: "/owner/menu",
      done: state.hasMenu,
      icon: UtensilsCrossed,
      cta: state.hasMenu ? "Edit menu" : "Add items",
      required: true,
    },
    {
      key: "contact",
      label: "Add cafe contact details",
      to: "/owner/settings",
      done: state.hasContact,
      icon: Settings,
      cta: state.hasContact ? "Edit details" : "Add details",
      required: false,
    },
    {
      key: "tables",
      label: "Review your tables for bookings",
      to: "/owner/tables",
      done: state.hasTables,
      icon: Armchair,
      cta: state.hasTables ? "View tables" : "Add tables",
      required: false,
    },
    {
      key: "qr",
      label: "Print or download your cafe QR",
      to: "/owner/qr",
      done: false, // QR is always there; this is just an unmissable nudge.
      icon: QrCode,
      cta: "Get QR",
      required: false,
    },
  ];

  const requiredCount = steps.filter((s) => s.required).length;
  const requiredDoneCount = steps.filter((s) => s.required && s.done).length;
  const requiredDone = requiredDoneCount === requiredCount;

  return (
    <Card className="p-6 mb-6 border-accent/30 bg-gradient-to-br from-accent-soft/40 to-card">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent-foreground bg-accent-soft px-2 py-0.5 rounded-full mb-2">
            <Sparkles className="w-3 h-3" /> Setup
          </div>
          <h2 className="text-xl font-bold">Get your cafe live in a few minutes</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Customers can't place orders until you complete the required steps.
          </p>
        </div>
        <span className="text-xs font-semibold text-muted-foreground bg-muted px-2 py-1 rounded-full shrink-0">
          {requiredDoneCount}/{requiredCount} required done
        </span>
      </div>

      <div className="space-y-2 mb-4">
        {steps.map(({ key, label, to, done, icon: Icon, cta, required }) => (
          <div
            key={key}
            className={`flex items-center gap-3 p-3 rounded-xl border transition-smooth ${
              done ? "border-success/30 bg-success/5" : "border-border bg-background"
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg grid place-items-center shrink-0 ${
                done ? "bg-success text-white" : "bg-muted text-muted-foreground"
              }`}
            >
              {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-semibold truncate ${done ? "" : ""}`}>
                {label}
                {required && <span className="text-destructive ml-1">*</span>}
              </p>
            </div>
            <Link to={to}>
              <Button variant={done ? "ghost" : "outline"} size="sm">
                {cta} <ArrowRight className="w-3 h-3 ml-1" />
              </Button>
            </Link>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap pt-3 border-t border-border/50">
        <p className="text-xs text-muted-foreground">
          {requiredDone
            ? <>All required steps done. Click <span className="font-semibold text-foreground">Go live</span> to start accepting orders.</>
            : <>Complete the steps marked with <span className="text-destructive font-semibold">*</span> to unlock <span className="font-semibold text-foreground">Go live</span>.</>
          }
        </p>
        <Button onClick={goLive} disabled={!requiredDone || completing} variant="hero" size="sm">
          {completing ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Rocket className="w-3.5 h-3.5 mr-1" /> Go live</>}
        </Button>
      </div>
    </Card>
  );
}
