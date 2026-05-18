import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDebouncedCallback } from "@/lib/utils";

/**
 * Subscribes to realtime order changes for the current customer.
 * Mounted at the CustomerAppRoutes level so it persists across page navigation.
 * Invalidates the customer-orders query so any page showing orders stays fresh.
 */
export function useCustomerOrderSubscription() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const invalidate = useDebouncedCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["customer-orders", user?.id] });
  }, 500);

  useEffect(() => {
    if (!user) return;
    const channel = supabase.channel(`customer_orders:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `customer_user_id=eq.${user.id}` }, () => {
        invalidate();
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user, invalidate]);
}
