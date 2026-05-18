import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import type { Tables } from "@/integrations/supabase/types";

export type OwnerCafe = Tables<"cafes">;

/**
 * useOwnerCafe — loads the cafe owned by the current authenticated user.
 * Uses React Query for caching to prevent redundant loads on navigation.
 */
export function useOwnerCafe() {
  const { user, loading: authLoading } = useAuth();

  const { data: cafe, isLoading, refetch } = useQuery({
    queryKey: ["owner-cafe", user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from("cafes")
        .select("*")
        .eq("owner_user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!user,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  return { 
    cafe: cafe ?? null, 
    loading: authLoading || (isLoading && !!user), 
    refresh: refetch 
  };
}
