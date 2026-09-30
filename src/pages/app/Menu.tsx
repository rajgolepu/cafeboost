import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { MotionContainer } from "@/components/design-system/MotionContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { Plus, Minus, Search, UtensilsCrossed } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useCart } from "@/lib/cartContext";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { currencySymbol } from "@/lib/currency";
import { motion, AnimatePresence } from "framer-motion";

type MenuItem = { id: string; category: string; name: string; description: string | null; price: number; tags: string[] | null; available: boolean; image_url: string | null };

export default function CustomerMenu() {
  const cafe = useActiveCafe();
  const { user } = useAuth();
  const { cart, add, inc, dec } = useCart();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [activeCat, setActiveCat] = useState<string>("All");
  // Reset the category filter when the active cafe changes — a stale filter
  // rendered a blank menu with a dead highlighted chip (2026-09-26 review).
  useEffect(() => { setActiveCat("All"); }, [cafe?.id]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    document.title = "Menu · CafeBoost";
  }, []);

  // Fetch favorites for this cafe.
  // Ownership guard (2026-09-12): clear on cafe change and ignore late
  // responses — otherwise the previous cafe's favourites stayed filled in on
  // the new cafe's menu (and a slow response could re-apply them).
  useEffect(() => {
    if (!user || !cafe) { setFavoriteIds(new Set()); return; }
    let cancelled = false;
    setFavoriteIds(new Set());
    void supabase.from("customer_favorites").select("menu_item_id").eq("customer_user_id", user.id).eq("cafe_id", cafe.id)
      .then(({ data }) => { if (!cancelled && data) setFavoriteIds(new Set(data.map(f => f.menu_item_id))); });
    return () => { cancelled = true; };
  }, [user, cafe]);

  const toggleFavorite = async (itemId: string) => {
    if (!user || !cafe) {
      toast.error("Please sign in to favorite items");
      return;
    }
    const isFav = favoriteIds.has(itemId);
    if (isFav) {
      const { error } = await supabase.from("customer_favorites").delete().eq("customer_user_id", user.id).eq("cafe_id", cafe.id).eq("menu_item_id", itemId);
      if (error) {
        toast.error("Failed to update favorites");
        return;
      }
      setFavoriteIds(prev => { const next = new Set(prev); next.delete(itemId); return next; });
      toast.success("Removed from favorites");
    } else {
      const { error } = await supabase.from("customer_favorites").insert({ customer_user_id: user.id, cafe_id: cafe.id, menu_item_id: itemId });
      if (error) {
        toast.error("Failed to update favorites");
        return;
      }
      setFavoriteIds(prev => new Set(prev).add(itemId));
      toast.success("Added to favorites");
    }
  };

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["menu-items", cafe?.id],
    queryFn: async () => {
      if (!cafe) return [];
      const { data, error } = await supabase.from("menu_items")
        .select("id, category, name, description, price, tags, available, image_url")
        .eq("cafe_id", cafe.id).order("category").order("name");
      if (error) throw error;
      return (data as MenuItem[]) || [];
    },
    enabled: !!cafe,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  // Live 86: the kitchen sells out mid-rush and flips availability — the
  // customer menu should follow without a pull-to-refresh. menu_items is in
  // the realtime publication; invalidate refetches the whole menu (cheap,
  // cached 5 min otherwise).
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!cafe) return;
    const ch = supabase
      .channel(`menu:${cafe.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items", filter: `cafe_id=eq.${cafe.id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ["menu-items", cafe.id] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [cafe, queryClient]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return items.filter(i => (activeCat === "All" || i.category === activeCat) && (!q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)));
  }, [items, search, activeCat]);

  const cats = useMemo(() => ["All", ...Array.from(new Set(items.map(i => i.category)))], [items]);

  const grouped = useMemo(() => {
    const g = new Map<string, MenuItem[]>();
    filtered.forEach(i => {
      if (!g.has(i.category)) g.set(i.category, []);
      g.get(i.category)!.push(i);
    });
    return g;
  }, [filtered]);

  const handleAdd = (item: MenuItem) => {
    if (!item.available) { toast.error(`${item.name} is unavailable`); return; }
    add(item as unknown as Parameters<typeof add>[0]);
  };

  if (isLoading && !items.length) {
    return (
      <>
        <PageSkeleton variant="menu" rows={5} />
      </>
    );
  }

  if (!cafe) {
    return (
      <>
        <NoCafeSelected message="Pick a cafe to view its menu, customize drinks, and add to your cart." />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Menu" subtitle={cafe?.name} />
      <div className="space-y-4 max-w-xl mx-auto pb-16">
        {/* Sleek Search Input */}
        <div className="relative group px-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground transition-colors group-focus-within:text-accent" />
          <Input
            placeholder="Search our coffee, snacks..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="pl-11 pr-4 py-6 rounded-2xl border-border/80 focus-visible:ring-accent bg-card/60 backdrop-blur-md transition-swift shadow-soft"
          />
        </div>

        {/* Glidable Category Carousel — horizontal scroll, momentum + snap */}
        {items.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-3 mb-2 -mx-4 px-4 snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {cats.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setActiveCat(c)}
                className={`shrink-0 px-4 py-2 rounded-xl text-xs font-bold transition-spring snap-start ${
                  activeCat === c
                    ? "bg-accent text-accent-foreground shadow-glow border border-accent/10"
                    : "bg-card border border-border/80 text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {/* Menu Items Render */}
        {items.length === 0 ? (
          <SurfaceCard className="p-10 text-center border-dashed">
            <UtensilsCrossed className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-lg font-bold">No Menu Items Yet</p>
            <p className="text-xs text-muted-foreground mt-1">This cafe hasn't populated their digital menu.</p>
          </SurfaceCard>
        ) : filtered.length === 0 ? (
          <SurfaceCard className="p-10 text-center border-dashed">
            <UtensilsCrossed className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-lg font-bold">Nothing in "{activeCat}"</p>
            <p className="text-xs text-muted-foreground mt-1">Try another category or clear the search.</p>
          </SurfaceCard>
        ) : (
          <div className="rounded-2xl border border-border/60 bg-card overflow-hidden divide-y divide-border/40">
            {Array.from(grouped.entries()).flatMap(([cat, list]) =>
              list.map(item => {
                const inCart = cart.find(c => c.id === item.id);
                return (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                    className={`flex items-center gap-3 p-3 hover:bg-muted/30 transition-colors ${!item.available ? "opacity-40" : ""}`}
                  >
                    {/* Photo when the owner uploaded one; category emoji
                        thumb otherwise (favorites-row pattern). */}
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={item.name}
                        loading="lazy"
                        className="w-11 h-11 shrink-0 rounded-xl object-cover border border-accent/20"
                      />
                    ) : (
                      <div className="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-accent/15 to-accent/5 border border-accent/20 grid place-items-center text-lg">
                        {item.category.toLowerCase().includes("coffee") ? "☕" :
                         item.category.toLowerCase().includes("bakery") || item.category.toLowerCase().includes("food") ? "🥐" :
                         item.category.toLowerCase().includes("drink") ? "🥤" : "🍽️"}
                      </div>
                    )}

                    {/* Name + category + price (price moves up next to name) */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <p className="text-sm font-bold text-foreground truncate leading-tight">{item.name}</p>
                        {!item.available && (
                          <span className="text-[11px] font-bold uppercase tracking-wider bg-destructive/15 text-destructive border border-destructive/10 px-1.5 py-0.5 rounded-full shrink-0">
                            Sold Out
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider mt-0.5 truncate">
                        {item.category}{item.description ? ` · ${item.description}` : ""}
                      </p>
                    </div>

                    {/* Price + Add button — tight group, right-aligned */}
                    <div className="flex flex-col items-end gap-1 shrink-0 pl-2">
                      <span className="font-mono-numbers text-sm font-bold text-foreground">
                        {currencySymbol(cafe?.currency)}{Number(item.price).toFixed(0)}
                      </span>

                      {inCart ? (
                        <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg border border-border/40">
                          <button
                            type="button"
                            aria-label="Decrease"
                            onClick={() => dec(item.id)}
                            className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center"
                          >
                            −
                          </button>
                          <span className="text-xs font-bold px-1 min-w-[16px] text-center font-mono-numbers">{inCart.qty}</span>
                          <button
                            type="button"
                            aria-label="Increase"
                            onClick={() => inc(item.id)}
                            disabled={!item.available}
                            className="w-7 h-7 rounded-md bg-background text-foreground font-bold hover:bg-muted text-xs active:scale-90 transition-transform inline-flex items-center justify-center"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid="menu-add"
                          onClick={() => handleAdd(item)}
                          disabled={!item.available}
                          className="h-8 px-3 text-[11px] font-bold rounded-lg uppercase tracking-wider border-border/80 hover:bg-accent hover:text-accent-foreground hover:border-accent active:scale-95 transition-transform shrink-0"
                        >
                          Add
                        </Button>
                      )}
                    </div>
                  </motion.div>
                );
              })
            )}
          </div>
        )}
      </div>
    </>
  );
}
