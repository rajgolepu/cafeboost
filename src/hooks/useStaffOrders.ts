import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type OrderItem = { id: string; name: string; price: number; quantity: number };
type OrderRow = Database["public"]["Tables"]["orders"]["Row"] & {
  order_items: OrderItem[];
  collector_name?: string | null;
};

const SELECT = "*, order_items(id, name, price, quantity)";

export function useStaffOrders(cafeId: string | undefined, isCheckedIn: boolean) {
  return useQuery({
    queryKey: ["staff-orders", cafeId, isCheckedIn],
    queryFn: async () => {
      if (!cafeId || !isCheckedIn) return [];

      const { data, error } = await supabase.from("orders").select(SELECT).eq("cafe_id", cafeId)
        .in("status", ["placed", "accepted", "preparing", "ready"])
        .order("created_at", { ascending: false }).limit(150);

      if (error) throw error;

      const orderData = data as unknown as OrderRow[];
      // Resolve collector names manually
      const collectorIds = Array.from(new Set(orderData?.map(o => o.paid_collected_by).filter(Boolean) as string[]));
      const collectorMap: Record<string, string> = {};
      if (collectorIds.length > 0) {
        const { data: profiles } = await supabase.from("profiles").select("user_id, full_name").in("user_id", collectorIds);
        profiles?.forEach(p => collectorMap[p.user_id] = p.full_name || "Staff");
      }

      return (orderData ?? []).map((o) => ({
        ...o,
        order_items: o.order_items ?? [],
        collector_name: collectorMap[o.paid_collected_by] || null
      }));
    },
    enabled: !!cafeId && isCheckedIn,
    staleTime: 1000 * 10,
    // Realtime subscription in Staff Dashboard invalidates this query;
    // the visible-only poll covers a silently-dropped realtime socket
    // (the KDS must never show a stale board, 2026-09-26).
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
  });
}
