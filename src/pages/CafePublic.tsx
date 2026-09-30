import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { setActiveCafe } from "@/lib/cafeContext";
import { getTableSessionState, joinTableSession, type TableSessionState } from "@/services/tableSessionService";
import { CalendarCheck, UtensilsCrossed, Loader2, Users, Lock } from "lucide-react";
import { toast } from "sonner";

/**
 * Public cafe entry — the single QR landing page.
 * - Table-QR scans (path includes /table/:tableNo) validate the table
 *   against the cafe's REAL tables first. Non-existent tables are
 *   rejected here AND at order time (DB-enforced). Occupied tables with
 *   an open dining session offer joining via the shared code.
 * - Share-link visits (no tableNo) show a choice: Order now / Book a table.
 * - Owners are always redirected to their dashboard.
 * - Customers and anonymous users land on /app/* routes.
 */
export default function CafePublic() {
  const { slug, tableNo } = useParams<{ slug: string; tableNo?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [cafeData, setCafeData] = useState<{
    id: string; slug: string; name: string; currency: string; prep_minutes: number | null;
    accept_online_orders: boolean; accept_reservations: boolean;
  } | null>(null);
  const [resolved, setResolved] = useState(false);
  const navigate = useNavigate();

  // Table-QR occupancy flow states
  const [tableState, setTableState] = useState<TableSessionState | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joining, setJoining] = useState(false);

  // Funnel: cafe_view (QR scan / directory entry). Includes the table and
  // the campaign slug from the hash query (?c=…) when present.
  useEffect(() => {
    if (!cafeData) return;
    const hashQuery = window.location.hash.split("?")[1] ?? "";
    const campaign = new URLSearchParams(hashQuery).get("c") ?? undefined;
    track("cafe_view", { cafeId: cafeData.id, props: { table: tableNo ?? null, campaign } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cafeData?.id]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    void (async () => {
      const { data: cafe } = await supabase
        .from("cafes_safe")
        .select("id, slug, name, currency, prep_minutes, onboarding_completed, accept_online_orders, accept_reservations")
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
        prep_minutes: cafe.prep_minutes,
        accept_online_orders: !!cafe.accept_online_orders,
        accept_reservations: !!cafe.accept_reservations,
      });

      // If this is a TABLE QR scan, validate the table exists before
      // anything else. A QR for "5" at a 4-table cafe stops here.
      if (tableNo) {
        let decoded: string | null = null;
        try { decoded = decodeURIComponent(tableNo); } catch { decoded = null; }
        if (!decoded) { setError("That QR code looks damaged. Ask the cafe for help."); setResolved(true); return; }

        const { data: session } = await supabase.rpc("get_table_session_state", {
          _cafe_id: cafe.id, _table_no: decoded,
        });
        if (cancelled) return;
        if (!session || (session as TableSessionState).exists !== true) {
          setError(`Table ${decoded} isn't one of this cafe's tables.`);
          setResolved(true);
          return;
        }
        const ts = session as TableSessionState;
        if (ts.status === "out_of_service") {
          setError(`Table ${decoded} is currently out of service. Please use another table.`);
          setResolved(true);
          return;
        }
        setTableState(ts);

        const { data: canAccept } = await supabase.rpc("can_accept_orders", { _cafe_id: cafe.id });
        if (cancelled) return;
        if (canAccept === false) {
          setError("This cafe is temporarily not accepting orders. Please check back later.");
          setResolved(true);
          return;
        }
        setActiveCafe({
          id: cafe.id, slug: cafe.slug, name: cafe.name,
          table: decoded,
          currency: cafe.currency,
          prepMinutes: cafe.prep_minutes,
        });

        // An open dining session → show the occupied/join screen below
        // instead of silently ordering onto someone else's table.
        if (ts.session_open) {
          setResolved(true);
          return;
        }

        const { data: { session: authSession } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (authSession?.user) {
          const { data: hasOwner } = await supabase.rpc("has_role", {
            _user_id: authSession.user.id, _role: "owner",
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
      table: null, currency: cafeData.currency, prepMinutes: cafeData.prep_minutes,
    });
    navigate(`/auth?returnTo=${encodeURIComponent(dest)}`, { replace: true });
  };

  if (error) {
    return (
      <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
        <Card className="p-10 text-center max-w-md">
          <Logo />
          <p className="mt-6 text-2xl font-bold">{error}</p>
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

  const onJoin = async () => {
    if (!cafeData || !tableState?.table_no) return;
    if (!/^\d{6}$/.test(joinCode.trim())) {
      toast.error("Enter the 6-digit code shown at the table");
      return;
    }
    setJoining(true);
    try {
      await joinTableSession(cafeData.id, joinCode);
      toast.success(`Joined Table ${tableState.table_no} — order away!`);
      navigate(cafeData.accept_online_orders ? "/app/menu" : "/app", { replace: true });
    } catch (e) {
      toast.error((e as Error).message || "Couldn't join the table");
    } finally {
      setJoining(false);
    }
  };

  // ── Occupied-table screen ──────────────────────────────────────
  // The table has an open dining session. Members (join_code present)
  // came back — send them to the menu with their code visible to share.
  // Friends join with the code; others are told the table is busy.
  if (tableNo && tableState?.session_open) {
    const isMember = Boolean(tableState.join_code);
    return (
      <div className="min-h-screen bg-gradient-hero px-4 py-10 flex flex-col items-center">
        <div className="w-full max-w-md">
          <Logo />
          <Card className="mt-8 p-8 text-center shadow-elegant">
            <div className="w-20 h-20 rounded-2xl bg-accent-soft grid place-items-center text-3xl mx-auto mb-4">🪑</div>
            <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">Welcome to</p>
            <h1 className="text-2xl font-bold mt-1">{cafeData.name}</h1>
            <p className="text-sm font-semibold text-foreground mt-3">
              Table {tableState.table_no} is occupied right now
            </p>
            <p className="text-xs text-muted-foreground mt-1.5">
              {tableState.members_count ?? 0} {tableState.members_count === 1 ? "person is" : "people are"} dining ·{" "}
              {tableState.live_orders ?? 0} live {tableState.live_orders === 1 ? "order" : "orders"}
            </p>

            {isMember ? (
              <>
                <p className="text-sm text-muted-foreground mt-4">
                  You're part of this table. Your join code is{" "}
                  <span className="font-mono font-bold text-foreground tracking-[0.2em]">{tableState.join_code}</span>{" "}
                  — share it with friends so they can order too.
                </p>
                <Button
                  variant="hero" size="lg" className="w-full h-14 text-base gap-2 mt-5"
                  onClick={() => navigate(cafeData.accept_online_orders ? "/app/menu" : "/app", { replace: true })}
                >
                  <UtensilsCrossed className="w-5 h-5" /> Continue ordering
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground mt-4">
                  Sitting at this table with friends? Ask whoever started the order for their{" "}
                  <strong className="text-foreground">table code</strong> and join to order from your own phone.
                </p>
                <form
                  className="mt-5 flex gap-2"
                  onSubmit={(e) => { e.preventDefault(); void onJoin(); }}
                >
                  <div className="relative flex-1">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                      placeholder="6-digit code"
                      inputMode="numeric"
                      autoFocus
                      className="w-full h-14 pl-10 pr-3 rounded-xl border border-input bg-background text-center text-xl font-bold tracking-[0.35em] placeholder:tracking-normal placeholder:text-sm placeholder:font-normal focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                  </div>
                  <Button type="submit" variant="hero" className="h-14 px-6" disabled={joining}>
                    {joining ? <Loader2 className="w-5 h-5 animate-spin" /> : "Join"}
                  </Button>
                </form>
                <Button
                  variant="ghost" size="sm" className="mt-4 text-muted-foreground gap-1.5"
                  onClick={() => navigate("/discover")}
                >
                  <Users className="w-4 h-4" /> I'm at another table
                </Button>
              </>
            )}
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-hero px-4 py-10 flex flex-col items-center">
      <div className="w-full max-w-md">
        <Logo />
        <Card className="mt-8 p-8 text-center shadow-elegant">
          <div className="w-20 h-20 rounded-2xl bg-accent-soft grid place-items-center text-3xl mx-auto mb-4">☕</div>
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">Welcome to</p>
          <h1 className="text-3xl font-bold mt-1">{cafeData.name}</h1>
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
 * CafeLanding — shown when an unauthenticated visitor hits /cafe/:slug via a
 * share link (not a table QR scan). Presents an explicit "Order now" or
 * "Book a table" choice. Table-QR scans go straight to /app/menu instead.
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
          <p className="mt-6 text-2xl font-bold">{error}</p>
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
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">Welcome to</p>
          <h1 className="text-3xl font-bold mt-1">{cafe.name}</h1>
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
