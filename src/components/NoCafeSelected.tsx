/**
 * NoCafeSelected — inline prompt shown inside customer app routes
 * when the user hasn't picked an active cafe yet.
 * Stays inside the customer layout so the bottom nav is visible.
 */
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { Coffee, MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { setActiveCafe } from "@/lib/cafeContext";

interface Cafe {
  id: string;
  name: string;
  slug: string;
  address: string | null;
}

export function NoCafeSelected({ message = "Pick a cafe to start ordering, booking, and earning rewards." }: { message?: string }) {
  const [cafes, setCafes] = useState<Cafe[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    supabase
      .from("cafes_safe")
      .select("id, name, slug, address, city")
      .eq("onboarding_completed", true)
      .eq("accept_online_orders", true)
      .limit(10)
      .then(({ data }) => {
        if (data) setCafes(data as Cafe[]);
      });
  }, []);

  const filtered = search
    ? cafes.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
    : cafes;

  return (
    <div className="max-w-xl mx-auto py-8 px-4 text-left">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent/10 grid place-items-center text-accent">
          <Coffee className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Find your cafe ☕</h1>
          <p className="text-sm text-muted-foreground font-medium mt-0.5">{message}</p>
        </div>
      </div>

      <div className="relative mt-5">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search cafes by name or area..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full pl-11 pr-4 py-3 bg-card border border-border/80 rounded-xl text-sm font-bold placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent shadow-soft"
        />
      </div>

      <div className="mt-4 space-y-2">
        {filtered.length === 0 ? (
          <div className="text-center text-sm text-muted-foreground py-6">
            {search.trim()
              ? <>No cafes match &ldquo;{search}&rdquo;. <Link to="/discover" className="text-accent font-bold underline">Browse all</Link></>
              : <Link to="/discover" className="text-accent font-bold underline">Browse all cafes →</Link>
            }
          </div>
        ) : (
          filtered.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => setActiveCafe(c)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveCafe(c); } }}
              className="w-full flex items-center justify-between gap-3 p-3 bg-card border border-border/60 rounded-xl hover:border-accent/40 hover:shadow-soft transition-all text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-accent-soft grid place-items-center text-sm shrink-0">☕</div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">{c.name}</p>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                    <MapPin className="w-3 h-3 text-accent" />
                    {c.address || "Local Cafe"}
                  </p>
                </div>
              </div>
              <Button size="sm" variant="hero" className="h-9 text-xs font-bold rounded-lg px-3 shrink-0">
                Open
              </Button>
            </div>
          ))
        )}
      </div>

      {filtered.length > 0 && (
        <div className="mt-5 text-center">
          <Link to="/discover" className="text-xs text-muted-foreground font-semibold hover:text-accent">
            See all cafes →
          </Link>
        </div>
      )}
    </div>
  );
}
