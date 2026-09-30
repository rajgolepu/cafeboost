import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import type { Tables } from "@/integrations/supabase/types";

export type OwnerCafe = Tables<"cafes">;

const SELECTION_KEY = "cb_owner_cafe_id";

/**
 * useOwnerCafe — loads the cafe(s) owned by the current authenticated user.
 * Uses React Query for caching to prevent redundant loads on navigation.
 *
 * Multi-cafe guard (2026-09-30 audit): the old query used .maybeSingle(),
 * which hard-fails (PGRST116) the moment an owner has TWO cafes — "add
 * location" is the most likely upsell, so a second cafe silently bricked the
 * entire owner dashboard. Now the query fetches all owned cafes, the active
 * one is remembered per browser (localStorage), and callers can offer a
 * switcher via `cafes` + `switchCafe`.
 */
export function useOwnerCafe() {
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    try { return localStorage.getItem(SELECTION_KEY); } catch { return null; }
  });

  const { data: cafes, isLoading, refetch } = useQuery({
    queryKey: ["owner-cafes", user?.id],
    queryFn: async () => {
      if (!user) return [] as OwnerCafe[];
      const { data, error } = await supabase
        .from("cafes")
        .select("*")
        .eq("owner_user_id", user.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as OwnerCafe[];
    },
    enabled: !!user,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  const cafe = useMemo(() => {
    if (!cafes?.length) return null;
    return cafes.find((c) => c.id === selectedId) ?? cafes[0];
  }, [cafes, selectedId]);

  const switchCafe = (id: string) => {
    try { localStorage.setItem(SELECTION_KEY, id); } catch { /* private mode */ }
    setSelectedId(id);
    // Everything scoped by cafe id lives under per-cafe query keys — dropping
    // the owner cache makes the new cafe's data load fresh.
    void queryClient.invalidateQueries({ queryKey: ["owner-orders"] });
    void queryClient.invalidateQueries({ queryKey: ["owner-analytics"] });
    void queryClient.invalidateQueries({ queryKey: ["owner-cafe"] });
  };

  return {
    cafe: cafe ?? null,
    cafes: cafes ?? [],
    switchCafe,
    loading: authLoading || (isLoading && !!user),
    refresh: refetch,
  };
}
