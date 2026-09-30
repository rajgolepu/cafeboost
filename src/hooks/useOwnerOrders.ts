import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type OrderItem = { id: string; name: string; price: number; quantity: number };
export type LiveOrder = {
  id: string; customer_name: string; table_no: string|null; source: string; status: string; payment_status: string; payment_method: string;
  total_amount: number; created_at: string; age_seconds: number; stuck_reason: string|null; cancellation_requested: boolean;
  assignee_name: string|null; assignee_role: string|null; wait_eta_minutes: number|null; order_items?: OrderItem[]; collector_name: string|null
};
type Staff = { user_id: string; role: string; name: string; on_shift: boolean; on_break: boolean; orders_today: number };
type Board = { orders: LiveOrder[]; staff: Staff[]; config: { stuck_unaccepted_minutes: number; stuck_kitchen_minutes: number; stuck_ready_minutes: number } };

export type OrderRow = Database["public"]["Tables"]["orders"]["Row"] & {
  order_items: OrderItem[];
  collector_name?: string | null;
  refunded_by_name?: string | null;
};

/**
 * Shape rendered by the owner Orders board.
 *
 * The "live" tab is served by the get_live_ops_board RPC and the other tabs by
 * a direct orders select, so the two sources agree on these fields and differ
 * on the rest — hence the index signature rather than a union of the two row
 * types (the generated Supabase row type is not safely indexable).
 */
export interface OwnerOrder {
  id: string;
  status: string;
  [key: string]: unknown;
}

const SELECT = "*, order_items(id, name, price, quantity)";

export function useOwnerOrders(cafeId: string | undefined, tab: "live" | "completed" | "cancelled") {
  return useQuery({
    queryKey: ["owner-orders", cafeId, tab],
    queryFn: async () => {
      if (!cafeId) return [];

      if (tab === "live") {
        const { data, error } = await supabase.rpc("get_live_ops_board", { _cafe_id: cafeId });
        if (error) throw error;
        const b = data as Board;

        const { data: items } = await supabase.from("order_items").select("id, order_id, name, price, quantity").in("order_id", b.orders.map(o => o.id));
        const itemMap: Record<string, OrderItem[]> = {};
        (items ?? []).forEach(i => (itemMap[i.order_id] ||= []).push(i));

        // NO client-side midnight filter (2026-09-26 review): "live" means
        // unresolved — the RPC already scopes to placed…served. The old
        // local-midnight filter silently hid still-open orders that crossed
        // midnight, desyncing this board from the staff board (which has no
        // filter) and making them impossible to complete from the owner UI.
        return b.orders
          .map(o => ({ ...o, order_items: itemMap[o.id] || [] }));
      } else {
        const statuses = tab === "completed" ? ["completed"] : ["cancelled"];
        const { data, error } = await supabase.from("orders").select(SELECT)
          .eq("cafe_id", cafeId)
          .in("status", statuses)
          .order("created_at", { ascending: false }).limit(150);

        if (error) throw error;

        const orderData = data as unknown as OrderRow[];
        const personIds = Array.from(new Set([
          ...(orderData?.map(o => o.paid_collected_by) ?? []),
          ...(orderData?.map(o => o.refunded_by) ?? [])
        ].filter(Boolean) as string[]));

        const personMap: Record<string, string> = {};
        if (personIds.length > 0) {
          const { data: profiles } = await supabase.from("profiles").select("user_id, full_name").in("user_id", personIds);
          profiles?.forEach(p => personMap[p.user_id] = p.full_name || "Staff");
        }

        return (orderData ?? []).map(o => ({
          ...o,
          order_items: o.order_items ?? [],
          collector_name: personMap[o.paid_collected_by] || null,
          refunded_by_name: personMap[o.refunded_by] || null
        }));
      }
    },
    enabled: !!cafeId,
    staleTime: 1000 * 15, // 15 seconds — realtime subscription invalidates on changes
    // Realtime is the primary live path, but a silently-dropped websocket
    // (backgrounded tab, laptop sleep, network hop) used to leave the board
    // stale until reload — refetchOnWindowFocus is off and staleTime is 5min
    // globally. A visible-only 20s poll is the cheap safety net (2026-09-26).
    refetchInterval: 20_000,
  });
}

/**
 * Orders the customer placed but never confirmed — no payment method chosen
 * (online abandoned or counter not tapped). Deliberately EXCLUDED from the
 * live board and KDS so ghosts don't fire new-order notifications; they live
 * here until a human cancels them (no auto-cancel by design).
 */
export function useUnconfirmedOrders(cafeId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["owner-orders-unconfirmed", cafeId],
    queryFn: async () => {
      if (!cafeId) return [];
      const { data, error } = await supabase.from("orders").select(SELECT)
        .eq("cafe_id", cafeId)
        .in("status", ["placed", "accepted"])
        .eq("payment_status", "pending")
        .is("payment_method", null)
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data as unknown as OrderRow[]) ?? [];
    },
    enabled: !!cafeId && enabled,
    staleTime: 1000 * 15,
    refetchInterval: 20_000,
  });
}

export function useOwnerOrderCounts(cafeId: string | undefined) {
  return useQuery({
    queryKey: ["owner-order-counts", cafeId],
    queryFn: async () => {
      if (!cafeId) return { live: 0, completed: 0, cancelled: 0, unconfirmed: 0 };

      const [
        { count: liveCount, error: liveError },
        { count: completedCount, error: completedError },
        { count: cancelledCount, error: cancelledError },
        { count: unconfirmedCount, error: unconfirmedError }
      ] = await Promise.all([
        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("cafe_id", cafeId)
          .in("status", ["placed", "accepted", "preparing", "ready", "served"])
          // Must match get_live_ops_board's payment-resolved filter: an order
          // whose customer never chose a method is NOT live work.
          .or("payment_status.neq.pending,payment_method.not.is.null"),
        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("cafe_id", cafeId)
          .eq("status", "completed"),
        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("cafe_id", cafeId)
          .eq("status", "cancelled"),
        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("cafe_id", cafeId)
          .in("status", ["placed", "accepted"])
          .eq("payment_status", "pending")
          .is("payment_method", null),
      ]);

      if (liveError) throw liveError;
      if (completedError) throw completedError;
      if (cancelledError) throw cancelledError;
      if (unconfirmedError) throw unconfirmedError;

      return {
        live: liveCount || 0,
        completed: completedCount || 0,
        cancelled: cancelledCount || 0,
        unconfirmed: unconfirmedCount || 0,
      };
    },
    enabled: !!cafeId,
    staleTime: 1000 * 30,
    refetchInterval: 20_000, // same dropped-socket safety net as the board
  });
}
