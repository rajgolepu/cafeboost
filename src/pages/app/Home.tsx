import { useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { MotionContainer } from "@/components/design-system/MotionContainer";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { Gift, ShoppingBag, UtensilsCrossed, CalendarCheck, Star, Sparkles } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { realName } from "@/lib/profileDisplay";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/lib/cartContext";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Database } from "@/integrations/supabase/types";
import { currencySymbol } from "@/lib/currency";

type MenuItem = Database["public"]["Tables"]["menu_items"]["Row"];
type Featured = { id: string; name: string; price: number; description: string | null; category: string; available?: boolean | null };
type RecentOrder = { id: string; total_amount: number; status: string; created_at: string };

export default function CustomerHome() {
  const cafe = useActiveCafe();
  const { user, profile } = useAuth();
  const { cart, add, inc, dec } = useCart();
  const navigate = useNavigate();

  useEffect(() => {
    document.title = "Home · CafeBoost";
  }, []);

  const { data: loyalty, isLoading: loyaltyLoading } = useQuery({
    queryKey: ["loyalty", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return null;
      const { data } = await supabase.from("loyalty_memberships").select("loyalty_points, total_visits")
        .eq("cafe_id", cafe.id).eq("customer_user_id", user.id).maybeSingle();
      return data;
    },
    enabled: !!cafe && !!user,
    staleTime: 1000 * 60 * 2, // 2 min — points update after orders complete
  });

  const { data: featured = [], isLoading: featuredLoading } = useQuery({
    queryKey: ["customer-favorites", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return [];
      const { data } = await supabase.from("customer_favorites").select("menu_items(id, name, price, description, category, available)")
        .eq("cafe_id", cafe.id).eq("customer_user_id", user.id).limit(6);
      return (data?.map(d => d.menu_items).filter(Boolean) as Featured[]) || [];
    },
    enabled: !!cafe && !!user,
    staleTime: 1000 * 60 * 5, // 5 min — favorites rarely change
  });

  // Public discovery feed — anonymous-safe (menu_items RLS public-readable).
  // Shows up for new users (no favorites yet) so the home page never feels empty.
  const { data: popular = [] } = useQuery({
    queryKey: ["popular-menu", cafe?.id],
    queryFn: async () => {
      if (!cafe) return [];
      const { data } = await supabase.from("menu_items")
        .select("id, name, price, description, category")
        .eq("cafe_id", cafe.id).eq("available", true)
        .order("category").order("name").limit(6);
      return (data as Featured[]) || [];
    },
    enabled: !!cafe,
    staleTime: 1000 * 60 * 5,
  });

  const { data: recent = [], isLoading: recentLoading } = useQuery({
    queryKey: ["recent-orders", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return [];
      const { data } = await supabase.from("orders").select("id, total_amount, status, created_at")
        .eq("customer_user_id", user.id).eq("cafe_id", cafe.id)
        .order("created_at", { ascending: false }).limit(3);
      return (data as RecentOrder[]) || [];
    },
    enabled: !!cafe && !!user,
    staleTime: 1000 * 60 * 1, // 1 min — recent orders change during active sessions
    // Same dropped-socket safety net as the Orders page (2026-09-26): the
    // home card has no realtime channel of its own, so poll visibly.
    refetchInterval: 20_000,
  });

  const timeGreeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }, []);

  const loading = loyaltyLoading || featuredLoading || recentLoading;

  if (!cafe) {
    return (
      <>
        <NoCafeSelected message="Pick a cafe to see your loyalty pass, featured items, and recent orders." />
      </>
    );
  }
  if (loading && !featured.length) {
    return (
      <>
        <PageSkeleton variant="list" rows={4} />
      </>
    );
  }

  const firstName = realName(profile?.full_name, profile?.phone)?.split(" ")[0];

  const handleAdd = (f: Featured) => {
    if (f.available === false) { toast.error(`${f.name} is sold out`); return; }
    add({ id: f.id, category: f.category, name: f.name, description: f.description, price: f.price, available: true } as MenuItem);
  };

  return (
    <>
      <div className="space-y-6 max-w-xl mx-auto pb-12">
        {/* Welcome Section — with avatar circle (iOS-accurate) */}
        <div className="px-1.5 pt-2 flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-full bg-gradient-accent grid place-items-center text-accent-foreground font-bold text-base shrink-0 shadow-soft">
            {(firstName || cafe.name || "C").charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-accent uppercase tracking-wider">{timeGreeting}</p>
            <h1 className="text-2xl font-bold tracking-tight mt-0.5 text-foreground leading-tight truncate">
              {firstName ? `${firstName} ☕` : `${cafe.name}`}
            </h1>
            <p className="text-xs text-muted-foreground font-semibold mt-0.5 truncate">
              {user ? "Ready for a fresh cup of coffee?" : "Sign in to track orders, earn rewards, and book a table."}
            </p>
          </div>
        </div>

        {/* Quick Action Navigation Grid — unified editorial style */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { to: "/app/menu", label: "Browse Menu", sub: "Hot coffee & food", icon: UtensilsCrossed },
            { to: "/app/book", label: "Book Table", sub: "Save a cozy spot", icon: CalendarCheck },
            { to: "/app/rewards", label: "Rewards", sub: "Redeem free drinks", icon: Gift },
            { to: "/app/orders", label: "My Orders", sub: "Track live preparation", icon: ShoppingBag },
          ].map(t => (
            <Link key={t.to} to={t.to} className="block group">
              <SurfaceCard elevation="interactive" className="p-4 h-full border border-border/60 hover:border-accent/40 bg-card/80 backdrop-blur-sm flex flex-col justify-between items-start text-left transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-soft">
                <div className="w-11 h-11 rounded-xl bg-accent-soft border border-accent/15 flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                  <t.icon className="w-5 h-5 text-accent" />
                </div>
                <div className="mt-4">
                  <p className="font-bold text-sm text-foreground">{t.label}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold mt-0.5">{t.sub}</p>
                </div>
              </SurfaceCard>
            </Link>
          ))}
        </div>

        {/* Popular at {cafe} — default discovery feed for new users */}
        {featured.length === 0 && popular.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-lg font-bold flex items-center gap-1.5 text-foreground">
                <Sparkles className="w-4 h-4 text-accent" /> Popular at {cafe.name}
              </h2>
              <Link to="/app/menu" className="text-xs text-accent font-bold hover:underline">
                See Menu
              </Link>
            </div>
            <div className="rounded-2xl border border-border/60 bg-card overflow-hidden divide-y divide-border/40">
              {popular.slice(0, 5).map(f => {
                const inCart = cart.find(c => c.id === f.id);
                return (
                  <div key={f.id} className="flex items-center gap-3 p-3 hover:bg-muted/30 transition-colors">
                    <div className="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-accent/15 to-accent/5 border border-accent/20 grid place-items-center text-lg">
                      {f.category.toLowerCase().includes("coffee") ? "☕" :
                       f.category.toLowerCase().includes("bakery") || f.category.toLowerCase().includes("food") ? "🥐" :
                       f.category.toLowerCase().includes("drink") ? "🥤" : "🍽️"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-foreground truncate leading-tight">{f.name}</p>
                      <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider mt-0.5">
                        {f.category}
                      </p>
                    </div>
                    <span className="font-mono-numbers text-sm font-bold text-foreground shrink-0">
                      {currencySymbol(cafe?.currency)}{Number(f.price).toFixed(0)}
                    </span>
                    {inCart ? (
                      <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg border border-border/40 shrink-0">
                        <button type="button" aria-label="Decrease" onClick={() => dec(f.id)}
                          className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center">−</button>
                        <span className="text-xs font-bold px-1 min-w-[16px] text-center font-mono-numbers">{inCart.qty}</span>
                        <button type="button" aria-label="Increase" onClick={() => inc(f.id)}
                          className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center">+</button>
                      </div>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => handleAdd(f)}
                        className="h-8 px-3 text-[11px] font-bold rounded-lg uppercase tracking-wider border-border/80 hover:bg-accent hover:text-accent-foreground hover:border-accent active:scale-95 transition-transform shrink-0">
                        Add
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Customer Favorites — compact list rows, no large square cards */}
        {featured.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-lg font-bold flex items-center gap-1.5 text-foreground">
                <Star className="w-4 h-4 text-accent fill-accent" /> Your Favorites
              </h2>
              <Link to="/app/favorites" className="text-xs text-accent font-bold hover:underline">
                View All
              </Link>
            </div>
            {/* Compact list rows — small thumb + name + price + add button */}
            <div className="rounded-2xl border border-border/60 bg-card overflow-hidden divide-y divide-border/40">
              {featured.slice(0, 5).map(f => {
                const inCart = cart.find(c => c.id === f.id);
                return (
                  <div key={f.id} className="flex items-center gap-3 p-3 hover:bg-muted/30 transition-colors">
                    {/* Small circular thumb with category emoji */}
                    <div className="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-accent/15 to-accent/5 border border-accent/20 grid place-items-center text-lg">
                      {f.category.toLowerCase().includes("coffee") ? "☕" :
                       f.category.toLowerCase().includes("bakery") || f.category.toLowerCase().includes("food") ? "🥐" :
                       f.category.toLowerCase().includes("drink") ? "🥤" : "🍽️"}
                    </div>
                    {/* Name + category + price */}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-foreground truncate leading-tight">{f.name}</p>
                      <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider mt-0.5">
                        {f.category}
                      </p>
                    </div>
                    <span className="font-mono-numbers text-sm font-bold text-foreground shrink-0">
                      {currencySymbol(cafe?.currency)}{Number(f.price).toFixed(0)}
                    </span>
                    {inCart ? (
                      <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg border border-border/40 shrink-0">
                        <button
                          type="button"
                          aria-label="Decrease"
                          onClick={() => dec(f.id)}
                          className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center"
                        >
                          −
                        </button>
                        <span className="text-xs font-bold px-1 min-w-[16px] text-center font-mono-numbers">{inCart.qty}</span>
                        <button
                          type="button"
                          aria-label="Increase"
                          onClick={() => inc(f.id)}
                          className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleAdd(f)}
                        className="h-8 px-3 text-[11px] font-bold rounded-lg uppercase tracking-wider border-border/80 hover:bg-accent hover:text-accent-foreground hover:border-accent active:scale-95 transition-transform shrink-0"
                      >
                        Add
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent Order History — friendly date formatting */}
        {recent.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-lg font-bold text-foreground">Recent Orders</h2>
              <Link to="/app/orders" className="text-xs text-accent font-bold hover:underline">
                View All
              </Link>
            </div>
            <div className="space-y-2">
              {recent.map(r => {
                // Friendly relative date: "Today", "Yesterday", "2 days ago", or full date
                const orderDate = new Date(r.created_at);
                const now = new Date();
                const diffMs = now.getTime() - orderDate.getTime();
                const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
                const friendlyDate = diffDays === 0
                  ? "Today"
                  : diffDays === 1
                  ? "Yesterday"
                  : diffDays < 7
                  ? `${diffDays} days ago`
                  : orderDate.toLocaleDateString(undefined, { month: "short", day: "numeric" });
                return (
                  <Link to="/app/orders" key={r.id} className="block">
                    <SurfaceCard elevation="interactive" className="p-3.5 flex items-center justify-between border-border/60 hover:border-accent/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-soft">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-accent-soft flex items-center justify-center shrink-0">
                          <ShoppingBag className="w-5 h-5 text-accent" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-foreground truncate">
                            Order #{r.id.slice(0, 6).toUpperCase()}
                          </p>
                          <p className="text-[11px] text-muted-foreground font-medium mt-0.5">
                            {friendlyDate}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 ml-3">
                        <p className="text-xs font-bold text-foreground">
                          {currencySymbol(cafe?.currency)}{Number(r.total_amount).toFixed(0)}
                        </p>
                        <span className={`inline-block text-[11px] font-bold uppercase tracking-wider mt-1 px-2 py-0.5 rounded-full ${
                          r.status === "completed"
                            ? "bg-success/15 text-success"
                            : r.status === "cancelled"
                            ? "bg-destructive/15 text-destructive"
                            : "bg-amber-500/15 text-warning dark:text-amber-400"
                        }`}>
                          {r.status}
                        </span>
                      </div>
                    </SurfaceCard>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
