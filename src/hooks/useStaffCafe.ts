import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, type AppRole } from "./useAuth";
import type { Tables } from "@/integrations/supabase/types";

export type StaffCafe = Pick<Tables<"cafes">, "id" | "slug" | "name" | "currency" | "sound_alerts_enabled" | "eta_presets">;

export type StaffAssignment = {
  id: string;
  cafe_id: string;
  user_id: string;
  role: Extract<AppRole, "chef" | "runner">;
  status: string;
  on_break: boolean;
  joined_at: string;
  has_open_shift: boolean;
};

/**
 * useStaffCafe — loads the cafe and staff assignment for the current user.
 * Uses React Query for caching to ensure fast navigation across staff pages.
 */
export function useStaffCafe() {
  const { user, loading: authLoading } = useAuth();

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["staff-cafe", user?.id],
    queryFn: async () => {
      if (!user) return null;

      const { data: staff, error } = await supabase
        .from("cafe_staff")
        .select("id, cafe_id, user_id, role, status, on_break, joined_at")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      if (error) throw error;
      if (!staff) return null;

      // Check for open shift
      const { data: openShift } = await supabase
        .from("staff_shifts")
        .select("id")
        .eq("user_id", user.id)
        .is("clock_out_at", null)
        .maybeSingle();

      const { data: cafeRow } = await supabase
        .from("cafes_safe")
        .select("id, slug, name, currency, sound_alerts_enabled, eta_presets")
        .eq("id", staff.cafe_id)
        .maybeSingle();

      return {
        assignment: { ...staff, has_open_shift: !!openShift } as StaffAssignment,
        cafe: (cafeRow ?? null) as StaffCafe | null,
      };
    },
    enabled: !!user,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  return { 
    assignment: data?.assignment ?? null,
    cafe: data?.cafe ?? null,
    loading: authLoading || (isLoading && !!user), 
    refresh: refetch 
  };
}
