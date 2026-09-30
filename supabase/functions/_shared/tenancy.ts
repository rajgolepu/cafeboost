// ═══════════════════════════════════════════════════════════════════════
// Shared: caller authentication + tenancy helpers for edge functions.
//
// v1 had three hand-rolled copies of "authenticate the caller, then check
// they own this cafe" with subtle differences (one missed the staff case,
// one let any signed-in user through). This module is the single source:
//
//   - getUserFromRequest(req): auth.uid() via the caller's own JWT
//   - userOwnsCafe / userIsCafeStaff: ownership & staff checks against the
//     canonical v2 model (cafes.owner_user_id / cafe_staff status='active')
//   - canManageOrdersFor: owner or manager/cashier-level staff
// ═══════════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

/** Client that carries the caller's own JWT (RLS applies). */
export function callerClient(authHeader: string): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
}

/** Service-role client (RLS bypass — callers MUST authorize explicitly). */
export function adminClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

/** The signed-in user id, or null (not signed in / invalid token). */
export async function callerUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get("Authorization") ?? "";
  const supabase = callerClient(authHeader);
  const { data: userRes } = await supabase.auth.getUser();
  return userRes?.user?.id ?? null;
}

/** True when the user is the owner of the cafe (canonical: cafes.owner_user_id). */
export async function userOwnsCafe(
  admin: SupabaseClient,
  userId: string,
  cafeId: string,
): Promise<boolean> {
  const { data: cafe } = await admin
    .from("cafes")
    .select("owner_user_id")
    .eq("id", cafeId)
    .maybeSingle();
  return cafe?.owner_user_id === userId;
}

/** Active staff role for the user at the cafe, or null. */
export async function staffRoleAtCafe(
  admin: SupabaseClient,
  userId: string,
  cafeId: string,
): Promise<string | null> {
  const { data: staff } = await admin
    .from("cafe_staff")
    .select("role")
    .eq("cafe_id", cafeId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  return (staff?.role as string) ?? null;
}

/**
 * Owner, manager, or cashier-level active staff. The bar for order/payment
 * management flows (refunds etc.).
 *
 * NOTE: cashier is included because the DB's can_user_act_on grants cashier
 * the 'payment' action — the edge function must match the DB's permission
 * model or cashiers get a 403 when trying to process refunds they're
 * supposed to be able to do.
 *
 * Platform super_admins pass too (Tier-1 admin override, audited by the
 * caller) — canonical authority stays user_roles.
 */
export async function canManageOrdersFor(
  admin: SupabaseClient,
  userId: string,
  cafeId: string,
): Promise<boolean> {
  if (await userOwnsCafe(admin, userId, cafeId)) return true;
  const role = await staffRoleAtCafe(admin, userId, cafeId);
  if (role === "manager" || role === "owner" || role === "cashier") return true;
  const { data: adminRole } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "super_admin")
    .maybeSingle();
  return !!adminRole;
}
