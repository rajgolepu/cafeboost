import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { MotionContainer } from "@/components/design-system/MotionContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { Plus, Minus, Search, UtensilsCrossed, Heart } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useCart } from "@/lib/cartContext";
import { useQuery } from "@tanstack/react-query";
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
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    document.title = "Menu · CafeBoost";
  }, []);

  // Fetch favorites for this cafe
  useEffect(() => {
    if (!user || !cafe) return;
    void supabase.from("customer_favorites").select("menu_item_id").eq("customer_id", user.id).eq("cafe_id", cafe.id)
      .then(({ data }) => { if (data) setFavoriteIds(new Set(data.map(f => f.menu_item_id))); });
  }, [user, cafe]);

  const toggleFavorite = async (itemId: string) => {
    if (!user || !cafe) {
      toast.error("Please sign in to favorite items");
      return;
    }
    const isFav = favoriteIds.has(itemId);
    if (isFav) {
      const { error } = await supabase.from("customer_favorites").delete().eq("customer_id", user.id).eq("cafe_id", cafe.id).eq("menu_item_id", itemId);
      if (error) {
        toast.error("Failed to update favorites");
        return;
      }
      setFavoriteIds(prev => { const next = new Set(prev); next.delete(itemId); return next; });
      toast.success("Removed from favorites");
    } else {
      const { error } = await supabase.from("customer_favorites").insert({ customer_id: user.id, cafe_id: cafe.id, menu_item_id: itemId });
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
            <p className="font-display text-lg font-bold">No Menu Items Yet</p>
            <p className="text-xs text-muted-foreground mt-1">This cafe hasn't populated their digital menu.</p>
          </SurfaceCard>
        ) : Array.from(grouped.entries()).map(([cat, list]) => (
          <div key={cat} className="space-y-3.5">
            <h3 className="font-display text-base font-extrabold tracking-tight text-foreground/90 pl-1 mt-6 first:mt-2">
              {cat}
            </h3>
            
            <div className="space-y-3">
              <AnimatePresence>
                {list.map(item => {
                  const inCart = cart.find(c => c.id === item.id);
                  return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                    >
                      <SurfaceCard
                        className={`p-3.5 flex items-center gap-3.5 border-border/60 transition-all duration-200 hover:border-accent/40 hover:shadow-soft ${
                          !item.available ? "opacity-40" : ""
                        }`}
                      >
                        {/* Image overlay */}
                        {item.image_url ? (
                          <img 
                            src={item.image_url} 
                            alt={item.name} 
                            className="w-16 h-16 rounded-xl object-cover shrink-0 shadow-soft border border-border/40" 
                            loading="lazy" 
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-xl bg-accent-soft/20 border border-accent-soft/30 flex items-center justify-center shrink-0">
                            <UtensilsCrossed className="w-6 h-6 text-accent/60" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-extrabold text-foreground truncate">{item.name}</p>
                            {!item.available && (
                              <span className="text-[8px] font-black uppercase tracking-wider bg-destructive/15 text-destructive border border-destructive/10 px-1.5 py-0.5 rounded-full shrink-0">
                                Sold Out
                              </span>
                            )}
                          </div>
                          {item.description && (
                            <p className="text-[10px] text-muted-foreground font-medium mt-0.5 line-clamp-2 leading-relaxed">
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col items-end justify-between gap-3 shrink-0 self-stretch py-0.5 pl-2">
                          <div className="flex items-center gap-1.5">
                            {user && (
                              <button 
                                type="button"
                                className="p-1.5 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-swift active:scale-90"
                                onClick={() => toggleFavorite(item.id)} 
                                aria-label={favoriteIds.has(item.id) ? "Remove from favorites" : "Add to favorites"}
                              >
                                <Heart className={`w-3.5 h-3.5 ${
                                  favoriteIds.has(item.id) ? "fill-destructive text-destructive" : "text-muted-foreground"
                                }`} />
                              </button>
                            )}
                            <span className="font-mono-numbers text-xs font-black text-foreground">
                              {currencySymbol(cafe?.currency)}{Number(item.price).toFixed(0)}
                            </span>
                          </div>

                          {/* Spring controls */}
                          {inCart ? (
                            <div className="flex items-center gap-2 bg-muted p-1 rounded-xl border border-border/40">
                              <button 
                                onClick={() => dec(item.id)} 
                                className="w-11 h-11 rounded-lg bg-background text-foreground font-bold hover:bg-muted text-sm shadow-soft transition-swift active:scale-90 flex items-center justify-center"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <span className="text-sm font-extrabold px-1 font-mono-numbers min-w-[24px] text-center">{inCart.qty}</span>
                              <button 
                                onClick={() => inc(item.id)} 
                                disabled={!item.available}
                                className="w-11 h-11 rounded-lg bg-background text-foreground font-bold hover:bg-muted text-sm shadow-soft transition-swift active:scale-90 flex items-center justify-center"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-11 text-xs font-black rounded-xl uppercase tracking-wider border-border/80 px-5 hover:bg-accent hover:text-accent-foreground hover:border-accent active:scale-95 transition-transform"
                              onClick={() => handleAdd(item)}
                              disabled={!item.available}
                            >
                              Add
                            </Button>
                          )}
                        </div>
                      </SurfaceCard>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
