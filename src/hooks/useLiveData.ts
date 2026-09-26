/**
 * useLiveData — Real-time hooks for landing pages.
 *
 * Fetches ACTUAL data from Supabase. No placeholder numbers.
 * Both customer and owner landing pages use these to stay consistent
 * and honest. Numbers update automatically when new orders/users arrive.
 *
 * NOTE on stats: aggregate counts (orders, users) live behind RLS, so
 * we call the public `get_public_platform_stats()` RPC (SECURITY DEFINER,
 * returns aggregate scalars only — no PII). Cafe count + distinct
 * cities still come from the public `cafes_safe` view since the
 * landing page renders them via a one-shot query.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface LiveCafe {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  city: string | null;
  currency?: string | null;
}

export interface LiveStats {
  liveCafes: number;
  completedOrders: number;
  totalOrders: number;
  totalUsers: number;
  distinctCities: number;
  menuItems: number;
  isLoading: boolean;
  lastUpdated: string;
}

/** Fetches live cafes (only those accepting online orders + onboarded). */
export function useLiveCafes(limit = 12): { cafes: LiveCafe[]; isLoading: boolean } {
  const [cafes, setCafes] = useState<LiveCafe[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const fetchCafes = async () => {
      const { data, error } = await supabase
        .from("cafes_safe")
        .select("id, name, slug, address, city, currency")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (!cancelled) {
        if (!error && data) setCafes(data as LiveCafe[]);
        setIsLoading(false);
      }
    };
    void fetchCafes();

    // Refresh every 60s so the marquee stays fresh
    const interval = setInterval(fetchCafes, 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [limit]);

  return { cafes, isLoading };
}

/** Fetches live platform stats from the DB. All numbers are real.
 *  Uses `get_public_platform_stats()` RPC — aggregate-only, anon-safe.
 *  Falls back to cafes_safe for cafe count + city count if the RPC
 *  isn't installed (e.g. on a branch with an older migration set). */
export function useLiveStats(): LiveStats {
  const [stats, setStats] = useState<LiveStats>({
    liveCafes: 0,
    completedOrders: 0,
    totalOrders: 0,
    totalUsers: 0,
    distinctCities: 0,
    menuItems: 0,
    isLoading: true,
    lastUpdated: "",
  });

  useEffect(() => {
    let cancelled = false;
    const fetchStats = async () => {
      // 1) Try the public RPC first (single round-trip, all stats).
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        "get_public_platform_stats"
      );

      if (!cancelled && !rpcErr && rpcData) {
        const r = rpcData as Record<string, number>;
        setStats({
          liveCafes: r.liveCafes ?? 0,
          completedOrders: r.completedOrders ?? 0,
          totalOrders: r.totalOrders ?? 0,
          totalUsers: r.totalUsers ?? 0,
          distinctCities: r.distinctCities ?? 0,
          menuItems: r.menuItems ?? 0,
          isLoading: false,
          lastUpdated: new Date().toISOString(),
        });
        return;
      }

      // 2) Fallback: cafe count + city count from the public view.
      //    Order / user / completed counts will be 0 (RLS-blocked)
      //    if the RPC isn't installed — better than crashing.
      const [cafesRes, citiesRes] = await Promise.all([
        supabase
          .from("cafes_safe")
          .select("id", { count: "exact", head: true }),
        supabase
          .from("cafes_safe")
          .select("city")
          .not("city", "is", null),
      ]);

      if (cancelled) return;
      const distinctCities = new Set(
        (citiesRes.data || [])
          .map((c: { city: string }) => c.city)
          .filter(Boolean)
      ).size;

      setStats({
        liveCafes: cafesRes.count || 0,
        completedOrders: 0,
        totalOrders: 0,
        totalUsers: 0,
        distinctCities,
        menuItems: 0,
        isLoading: false,
        lastUpdated: new Date().toISOString(),
      });
    };
    void fetchStats();

    // Refresh every 5 min
    const interval = setInterval(fetchStats, 5 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return stats;
}
