import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type CafePaymentOptions = { online_payments: boolean };

/**
 * Whether the cafe accepts ONLINE payment for food orders.
 *
 * True only when the cafe has configured its own Razorpay account
 * (`cafes.online_payments_enabled`, trigger-maintained from
 * cafe_payment_accounts). When false the customer sees Pay-at-Counter only —
 * the platform no longer collects food money on any cafe's behalf.
 */
export function useCafePaymentOptions(cafeId: string | undefined) {
  return useQuery({
    queryKey: ["cafe-payment-options", cafeId],
    queryFn: async (): Promise<CafePaymentOptions> => {
      if (!cafeId) return { online_payments: false };
      const { data, error } = await supabase.rpc("get_cafe_payment_options", { _cafe_id: cafeId });
      if (error) throw error;
      const opts = data as CafePaymentOptions | null;
      return { online_payments: opts?.online_payments === true };
    },
    enabled: !!cafeId,
    staleTime: 60_000, // re-checked on next mount / invalidate; accounts change rarely
    retry: 1,
  });
}
