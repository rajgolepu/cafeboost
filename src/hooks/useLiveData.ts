/**
 * useLiveData — Real-time hooks for landing pages.
 *
 * Fetches ACTUAL data from Supabase. No placeholder numbers.
 * Both customer and owner landing pages use these to stay consistent
 * and honest. Numbers update automatically when new orders/users arrive.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface LiveCafe {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  city: string | null;
}

export interface LiveStats {
  liveCafes: number;
  completedOrders: number;
  totalOrders: number;
  totalUsers: number;
  distinctCities: number;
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
        .select("id, name, slug, address, city")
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

/** Fetches live platform stats from the DB. All numbers are real. */
export function useLiveStats(): LiveStats {
  const [stats, setStats] = useState<LiveStats>({
    liveCafes: 0,
    completedOrders: 0,
    totalOrders: 0,
    totalUsers: 0,
    distinctCities: 0,
    isLoading: true,
    lastUpdated: "",
  });

  useEffect(() => {
    let cancelled = false;
    const fetchStats = async () => {
      // Use the local supabase client. These are aggregated counts only.
      const [cafesRes, ordersCompletedRes, ordersTotalRes, usersRes, citiesRes] =
        await Promise.all([
          supabase
            .from("cafes_safe")
            .select("id", { count: "exact", head: true }),
          supabase
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("status", "completed"),
          supabase
            .from("orders")
            .select("id", { count: "exact", head: true }),
          supabase
            .from("profiles")
            .select("user_id", { count: "exact", head: true }),
          supabase
            .from("cafes_safe")
            .select("city")
            .not("city", "is", null),
        ]);

      if (cancelled) return;
      const distinctCities = new Set(
        (citiesRes.data || []).map((c: { city: string }) => c.city).filter(Boolean)
      ).size;

      setStats({
        liveCafes: cafesRes.count || 0,
        completedOrders: ordersCompletedRes.count || 0,
        totalOrders: ordersTotalRes.count || 0,
        totalUsers: usersRes.count || 0,
        distinctCities,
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
