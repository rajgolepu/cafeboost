import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

interface KdsItem { name: string; quantity: number; price: number }
interface KdsOrder {
  id: string; customer_name: string; table_no: string | null; source: string; status: "placed"|"accepted"|"preparing"|"ready";
  payment_status: string; total_amount: number; notes: string | null; created_at: string;
  accepted_at: string | null; preparing_at: string | null; ready_at: string | null;
  wait_eta_minutes: number | null; eta_updated_at: string | null;
  items: KdsItem[] | null;
}
interface KdsBoard {
  cafe: { id: string; name: string; currency: string | null; eta_presets: number[] };
  orders: KdsOrder[];
  device: { id: string; label: string | null };
}

export function useKdsBoard(token: string | null) {
  return useQuery({
    queryKey: ["kds-board", token],
    queryFn: async () => {
      if (!token) return null;
      const { data, error } = await supabase.rpc("kds_get_orders", { _token: token });
      if (error) throw error;
      return data as KdsBoard;
    },
    enabled: !!token,
    staleTime: 1000 * 30,
  });
}
