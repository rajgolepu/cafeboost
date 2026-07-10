import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { setActiveCafe } from "@/lib/cafeContext";
import { CalendarCheck, UtensilsCrossed, Loader2 } from "lucide-react";

/**
 * Public cafe entry — the single QR landing page.
 * - Table-QR scans (path includes /table/:tableNo) auto-redirect to /app/menu
 *   so the customer lands directly on ordering for their seat.
 * - Share-link visits (no tableNo) show a choice: Order now / Book a table.
 *   This is the BUG-3 fix — previously the page silently redirected customers
 *   to /app or /app/menu with no discoverable booking CTA.
 * - Owners are always redirected to their dashboard.
 * - Customers and anonymous users land on /app/* routes.
 */
export default function CafePublic() {
  const { slug, tableNo } = useParams<{ slug: string; tableNo?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [cafeData, setCafeData] = useState<{
    id: string; slug: string; name: string; currency: string;
    accept_online_orders: boolean; accept_reservations: boolean;
  } | null>(null);
  const [resolved, setResolved] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    void (async () => {
      const { data: cafe } = await supabase
        .from("cafes_safe")
        .select("id, slug, name, currency, onboarding_completed, accept_online_orders, accept_reservations")
        .eq("slug", slug)
        .maybeSingle();

      if (cancelled) return;
      if (!cafe) { setError("Cafe not found."); setResolved(true); return; }
      if (!cafe.onboarding_completed) {
        setError("This cafe isn't ready for orders yet. Please check back later.");
        setResolved(true);
        return;
      }

      setCafeData({
        id: cafe.id, slug: cafe.slug, name: cafe.name, currency: cafe.currency,
        accept_online_orders: !!cafe.accept_online_orders,
        accept_reservations: !!cafe.accept_reservations,
      });

      // If this is a TABLE QR scan, keep the old auto-redirect behavior.
      if (tableNo) {
        const { data: canAccept } = await supabase.rpc("can_accept_orders", { _cafe_id: cafe.id });
        if (cancelled) return;
        if (canAccept === false) {
          setError("This cafe is temporarily not accepting orders. Please check back later.");
          setResolved(true);
          return;
        }
        setActiveCafe({
          id: cafe.id, slug: cafe.slug, name: cafe.name,
          table: (() => { try { return decodeURIComponent(tableNo); } catch { return null; } })(),
          currency: cafe.currency,
        });
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (session?.user) {
          const { data: hasOwner } = await supabase.rpc("has_role", {
            _user_id: session.user.id, _role: "owner",
          });
          if (cancelled) return;
          if (hasOwner) { navigate("/dashboard", { replace: true }); return; }
        }
        const dest = cafe.accept_online_orders ? "/app/menu" : "/app";
        navigate(dest, { replace: true });
        return;
      }

      // Share-link visit (no tableNo) → show the choice screen below.
      setResolved(true);
    })();

    return () => { cancelled = true; };
  }, [slug, tableNo, navigate]);

  const chooseAction = (dest: string) => {
    if (!cafeData) return;
    setActiveCafe({
      id: cafeData.id, slug: cafeData.slug, name: cafeData.name,
      table: null, currency: cafeData.currency,
    });
    navigate(`/auth?returnTo=${encodeURIComponent(dest)}`, { replace: true });
  };

  if (error) {
    return (
      <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
        <Card className="p-10 text-center max-w-md">
          <Logo />
          <p className="mt-6 font-display text-2xl font-bold">{error}</p>
          <p className="text-sm text-muted-foreground mt-2">Check the QR code or link and try again.</p>
          <Button variant="outline" className="mt-6" onClick={() => navigate("/discover")}>Browse cafes</Button>
        </Card>
      </div>
    );
  }

  if (!resolved || !cafeData) {
    return (
      <div className="min-h-screen grid place-items-center bg-gradient-hero">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // BUG-3 FIX: share-link landing now shows Order/Book choice.
  return (
    <div className="min-h-screen bg-gradient-hero px-4 py-10 flex flex-col items-center">
      <div className="w-full max-w-md">
        <Logo />
        <Card className="mt-8 p-8 text-center shadow-elegant">
          <div className="w-20 h-20 rounded-2xl bg-accent-soft grid place-items-center text-3xl mx-auto mb-4">☕</div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">Welcome to</p>
          <h1 className="font-display text-3xl font-bold mt-1">{cafeData.name}</h1>
          <p className="text-sm text-muted-foreground mt-2">What would you like to do?</p>

          <div className="mt-6 space-y-3">
            {cafeData.accept_online_orders && (
              <Button
                variant="hero"
                size="lg"
                className="w-full h-14 text-base gap-2"
                onClick={() => chooseAction("/app/menu")}
              >
                <UtensilsCrossed className="w-5 h-5" /> Order now
              </Button>
            )}
            {cafeData.accept_reservations && (
              <Button
                variant="outline"
                size="lg"
                className="w-full h-14 text-base gap-2"
                onClick={() => chooseAction("/app/book")}
              >
                <CalendarCheck className="w-5 h-5" /> Book a table
              </Button>
            )}
            {!cafeData.accept_online_orders && !cafeData.accept_reservations && (
              <p className="text-sm text-muted-foreground italic py-4">
                This cafe is not currently accepting orders or reservations.
              </p>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground mt-5">
            You'll be asked to sign in or create a free account to continue.
          </p>
        </Card>
      </div>
    </div>
  );
}

/**
 * CafeLanding — BUG-3 fix: shown when an unauthenticated visitor hits
 * /cafe/:slug via a share link (not a table QR scan). They get a clear
 * "Order now" or "Book a table" choice instead of a silent redirect that
 * buries the booking CTA. Table-QR scans still go straight to /app/menu.
 */
export function CafeLanding() {
  const { slug } = useParams<{ slug: string }>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [cafe, setCafe] = useState<{
    id: string; name: string; slug: string; currency: string;
    accept_online_orders: boolean; accept_reservations: boolean;
  } | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    void (async () => {
      const { data: row } = await supabase
        .from("cafes_safe")
        .select("id, slug, name, currency, onboarding_completed, accept_online_orders, accept_reservations")
        .eq("slug", slug)
        .maybeSingle();
      if (cancelled) return;
      if (!row) { setError("Cafe not found."); setLoading(false); return; }
      if (!row.onboarding_completed) { setError("This cafe isn't ready for orders yet. Please check back later."); setLoading(false); return; }
      setCafe(row as typeof cafe extends infer T ? T : never);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [slug]);

  const goAuthThen = (mode: "signin" | "signup", dest: string) => {
    setActiveCafe({
      id: cafe!.id, slug: cafe!.slug, name: cafe!.name, currency: cafe!.currency, table: null,
    });
    navigate(`/auth?mode=${mode}&returnTo=${encodeURIComponent(dest)}`, { replace: true });
  };

  const goMenu = () => {
    if (!cafe) return;
    setActiveCafe({ id: cafe.id, slug: cafe.slug, name: cafe.name, currency: cafe.currency, table: null });
    navigate("/auth?returnTo=/app/menu", { replace: true });
  };

  const goBook = () => {
    if (!cafe) return;
    setActiveCafe({ id: cafe.id, slug: cafe.slug, name: cafe.name, currency: cafe.currency, table: null });
    navigate("/auth?returnTo=/app/book", { replace: true });
  };

  if (error) {
    return (
      <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
        <Card className="p-10 text-center max-w-md">
          <Logo />
          <p className="mt-6 font-display text-2xl font-bold">{error}</p>
          <Button variant="outline" className="mt-6" onClick={() => navigate("/discover")}>Browse cafes</Button>
        </Card>
      </div>
    );
  }

  if (loading || !cafe) {
    return (
      <div className="min-h-screen grid place-items-center bg-gradient-hero">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-hero px-4 py-10 flex flex-col items-center">
      <div className="w-full max-w-md">
        <Logo />
        <Card className="mt-8 p-8 text-center shadow-elegant">
          <div className="w-20 h-20 rounded-2xl bg-accent-soft grid place-items-center text-3xl mx-auto mb-4">☕</div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">Welcome to</p>
          <h1 className="font-display text-3xl font-bold mt-1">{cafe.name}</h1>
          <p className="text-sm text-muted-foreground mt-2">What would you like to do?</p>

          <div className="mt-6 space-y-3">
            {cafe.accept_online_orders && (
              <Button
                variant="hero"
                size="lg"
                className="w-full h-14 text-base"
                onClick={goMenu}
              >
                🍽️ Order now
              </Button>
            )}
            {cafe.accept_reservations && (
              <Button
                variant="outline"
                size="lg"
                className="w-full h-14 text-base"
                onClick={goBook}
              >
                🪑 Book a table
              </Button>
            )}
            {!cafe.accept_online_orders && !cafe.accept_reservations && (
              <p className="text-sm text-muted-foreground italic">
                This cafe is not currently accepting orders or reservations.
              </p>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground mt-5">
            You'll be asked to sign in or create a free account to continue.
          </p>
        </Card>
      </div>
    </div>
  );
}