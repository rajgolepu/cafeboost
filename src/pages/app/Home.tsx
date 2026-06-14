import { useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { AnimatedCounter } from "@/components/design-system/AnimatedCounter";
import { MotionContainer } from "@/components/design-system/MotionContainer";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { Gift, ShoppingBag, UtensilsCrossed, CalendarCheck, Star, Award, QrCode, ArrowRight } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/lib/cartContext";
import { useQuery } from "@tanstack/react-query";
import type { Database } from "@/integrations/supabase/types";
import { currencySymbol } from "@/lib/currency";

type MenuItem = Database["public"]["Tables"]["menu_items"]["Row"];
type Featured = { id: string; name: string; price: number; description: string | null; category: string };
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
  });

  const { data: featured = [], isLoading: featuredLoading } = useQuery({
    queryKey: ["customer-favorites", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return [];
      const { data } = await supabase.from("customer_favorites").select("menu_items(id, name, price, description, category)")
        .eq("cafe_id", cafe.id).eq("customer_id", user.id).limit(6);
      return (data?.map(d => d.menu_items).filter(Boolean) as Featured[]) || [];
    },
    enabled: !!cafe && !!user,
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

  const firstName = profile?.full_name?.split(" ")[0];

  const handleAdd = (f: Featured) => {
    add({ id: f.id, category: f.category, name: f.name, description: f.description, price: f.price, available: true } as MenuItem);
  };

  return (
    <>
      <div className="space-y-6 max-w-xl mx-auto pb-12">
        {/* Welcome Section */}
        <div className="px-1.5 pt-2">
          <p className="text-xs font-bold text-accent uppercase tracking-wider">{timeGreeting}</p>
          <h1 className="font-display text-3xl font-extrabold tracking-tight mt-1 text-foreground">
            {firstName ? `${firstName} ☕` : `${cafe.name}`}
          </h1>
          <p className="text-xs text-muted-foreground font-semibold mt-1">
            {user ? "Ready for a fresh cup of coffee?" : "Sign in to track orders, earn rewards, and book a table."}
          </p>
        </div>

        {/* Apple Wallet Style Virtual Cafe Pass */}
        {user && loyalty ? (
          <SurfaceCard 
            glow
            glowColor="rgba(249, 115, 22, 0.12)"
            className="p-5 text-white bg-gradient-accent border-0 relative overflow-hidden flex flex-col justify-between h-44 rounded-2xl shadow-glow"
          >
            {/* Design accents */}
            <div className="absolute -right-8 -bottom-8 w-32 h-32 bg-white/5 rounded-full border border-white/10" />
            <div className="absolute right-12 bottom-6 w-20 h-20 bg-white/5 rounded-full border border-white/10" />

            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-white" />
                <span className="text-[10px] font-black tracking-widest uppercase text-white/90">
                  {cafe.name} Rewards
                </span>
              </div>
            </div>

            <div className="mt-2.5">
              <p className="text-[9px] font-black uppercase text-white/70 tracking-wider">Loyalty Balance</p>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="font-mono-numbers text-4xl font-extrabold tracking-tighter">
                  <AnimatedCounter value={loyalty.loyalty_points} />
                </span>
                <span className="text-xs font-black uppercase tracking-wider text-white/90">points</span>
              </div>
            </div>

            <div className="flex items-end justify-between border-t border-white/15 pt-3.5 mt-2">
              <div className="flex items-center gap-5">
                <div className="w-full text-right">
                  <p className="text-[8px] font-bold text-white/60 uppercase tracking-wider">Visits</p>
                  <p className="font-mono-numbers text-sm font-extrabold mt-0.5">
                    {loyalty.total_visits}
                  </p>
                </div>
              </div>
              <Link to="/app/rewards">
                <Button size="sm" className="bg-white text-accent hover:bg-white/95 rounded-xl h-7 px-3 text-[10px] font-black tracking-wider uppercase flex items-center gap-1 shadow-soft">
                  <QrCode className="w-3 h-3" /> Scan Pass
                </Button>
              </Link>
            </div>
          </SurfaceCard>
        ) : !user && (
          <SurfaceCard elevation="interactive" className="p-4 flex items-center justify-between border-border/80" onClick={() => navigate("/auth?mode=signin&returnTo=/app")}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-accent-soft flex items-center justify-center shrink-0">
                <Gift className="w-5 h-5 text-accent" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black text-foreground">Collect Cafe Rewards</p>
                <p className="text-[10px] text-muted-foreground font-medium mt-0.5">Sign in to earn points on every purchase</p>
              </div>
            </div>
            <Button size="sm" variant="ghost" className="h-8 w-8 text-muted-foreground p-0">
              <ArrowRight className="w-4 h-4" />
            </Button>
          </SurfaceCard>
        )}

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
                  <p className="font-extrabold text-sm text-foreground">{t.label}</p>
                  <p className="text-[10px] text-muted-foreground font-semibold mt-0.5">{t.sub}</p>
                </div>
              </SurfaceCard>
            </Link>
          ))}
        </div>

        {/* Popular Featured Items */}
        {featured.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-lg font-bold flex items-center gap-1.5 text-foreground">
                <Star className="w-4 h-4 text-accent fill-accent" /> Customer Favorites
              </h2>
              <Link to="/app/menu" className="text-xs text-accent font-extrabold hover:underline">
                View All
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {featured.map(f => {
                const inCart = cart.find(c => c.id === f.id);
                return (
                  <SurfaceCard key={f.id} className="p-3.5 flex flex-col justify-between h-48 border-border/60">
                    <div className="min-w-0">
                      <span className="text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                        {f.category}
                      </span>
                      <h3 className="text-xs font-extrabold text-foreground mt-1 truncate">
                        {f.name}
                      </h3>
                      {f.description && (
                        <p className="text-[10px] text-muted-foreground font-medium mt-0.5 line-clamp-2 leading-relaxed">
                          {f.description}
                        </p>
                      )}
                    </div>
                    
                    <div className="mt-3 pt-2.5 border-t border-border/40 flex items-center justify-between">
                      <span className="font-mono-numbers text-xs font-black text-foreground">
                        {currencySymbol(cafe?.currency)}{Number(f.price).toFixed(0)}
                      </span>
                      {inCart ? (
                        <div className="flex items-center gap-1.5 bg-muted p-0.5 rounded-xl border border-border/40 shrink-0">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={(e) => { e.stopPropagation(); dec(f.id); }}
                            className="w-11 h-11 rounded-lg bg-background text-foreground font-bold hover:bg-muted text-sm shadow-soft active:scale-90 transition-transform inline-flex items-center justify-center"
                          >
                            −
                          </button>
                          <span className="text-sm font-extrabold px-1 min-w-[20px] text-center font-mono-numbers">{inCart.qty}</span>
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={(e) => { e.stopPropagation(); inc(f.id); }}
                            className="w-11 h-11 rounded-lg bg-background text-foreground font-bold hover:bg-muted text-sm shadow-soft active:scale-90 transition-transform inline-flex items-center justify-center"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-11 min-w-[44px] text-xs font-black rounded-lg uppercase tracking-wider border-border/80 px-4 hover:bg-accent hover:text-accent-foreground hover:border-accent active:scale-95 transition-transform shrink-0"
                          onClick={() => handleAdd(f)}
                        >
                          Add
                        </Button>
                      )}
                    </div>
                  </SurfaceCard>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent Order History */}
        {recent.length > 0 && (
          <div className="space-y-3">
            <h2 className="font-display text-lg font-bold px-1 text-foreground">Order History</h2>
            <div className="space-y-2">
              {recent.map(r => (
                <Link to="/app/orders" key={r.id} className="block">
                  <SurfaceCard elevation="interactive" className="p-3.5 flex items-center justify-between border-border/60 hover:border-accent/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-soft">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-accent-soft flex items-center justify-center">
                        <ShoppingBag className="w-5 h-5 text-accent" />
                      </div>
                      <div>
                        <p className="text-xs font-black text-foreground uppercase">
                          #{r.id.slice(0, 6)}
                        </p>
                        <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
                          {new Date(r.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-black text-foreground">
                        {currencySymbol(cafe?.currency)}{Number(r.total_amount).toFixed(2)}
                      </p>
                      <span className={`inline-block text-[9px] font-black uppercase tracking-wider mt-1 px-2 py-0.5 rounded-full ${
                        r.status === "completed" 
                          ? "bg-success/15 text-success" 
                          : r.status === "cancelled" 
                          ? "bg-destructive/15 text-destructive" 
                          : "bg-amber-500/15 text-amber-500"
                      }`}>
                        {r.status}
                      </span>
                    </div>
                  </SurfaceCard>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
