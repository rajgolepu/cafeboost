/**
 * The single source of truth for the owner-only "Open dashboard" control on
 * the neutral landing pages ("/" and "/for-cafes").
 *
 * There are two genuinely different situations, and conflating them is what
 * produced both halves of the reported bug:
 *
 *  1. THIS TAB IS THE OWNER. `useAuth` resolved an owner role for the
 *     identity this tab is authenticated as. Show the control; clicking it
 *     just routes to /dashboard.
 *
 *  2. THIS TAB IS NOT, BUT THE BROWSER HOLDS AN OWNER LOGIN. Side-scoped
 *     slot inheritance (sessionSlots.ts) deliberately stops a tab entering
 *     the customer side from silently adopting an operator identity, so an
 *     owner who opens the public site in a new tab lands anonymous. That is
 *     the correct security default — but with no way back it reads as "I
 *     got logged out / turned into a customer", which is exactly the
 *     complaint. So we offer an EXPLICIT control instead: nothing is adopted
 *     until the owner clicks it, and the click performs a deliberate,
 *     audited switch that the app then re-validates from scratch.
 *
 * The old code probed `mostRecentLiveUserId("operator")` — a raw
 * localStorage question about the browser profile — and rendered the control
 * from it, so a customer sharing the machine with an owner was shown an
 * owner-only button. Case 2 is only safe because the control is inert until
 * clicked; it must never be treated as evidence about the current visitor.
 */
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { crossWorkspaceNavigate } from "@/lib/workspace";
import { adoptSlotAndNavigate, peekRecentSlotId } from "@/integrations/supabase/sessionSlots";

export type OwnerDashboardEntry = {
  /** True once we KNOW this tab's identity is (or is not) an operator. */
  resolved: boolean;
  /** This tab is authenticated as an owner/super admin — show the control. */
  isOwnerHere: boolean;
  /** A live operator login exists in this browser but this tab is not it. */
  hasAdoptableOperatorSlot: boolean;
  /** Route (and, when adopting, deliberately re-bind) to the owner dashboard. */
  openDashboard: () => void;
};

export function useOwnerDashboardEntry(): OwnerDashboardEntry {
  const { hasRole, loading, rolesLoaded, user } = useAuth();
  const [adoptableSlotId, setAdoptableSlotId] = useState<string | null>(null);

  // `rolesLoaded` — NOT `loading` — is the gate. `loading` is already false
  // in the window where the session is known but the roles are still being
  // fetched, so gating on it let the control flash the wrong label (and,
  // before the stale-role fix, flash it to the previous user entirely).
  const resolved = !loading && rolesLoaded;
  const isOwnerHere = resolved && (hasRole("owner") || hasRole("super_admin"));

  // This tab has NO authenticated identity. This is the ONLY state in which a
  // handoff may even be offered.
  //
  // SECURITY (2026-09-29, production incident): a tab that is signed in as a
  // CUSTOMER was previously offered "Continue as owner" and, on click,
  // adopted the owner's session and landed on /dashboard — a real privilege
  // escalation. `!isOwnerHere` is true for a signed-in customer just as much
  // as for an anonymous visitor, so it was never a safe guard. Being signed in
  // as *someone* is a decision: that person is a customer, and the browser
  // holding an unrelated owner session is not their business.
  const isAnonymous = resolved && !user;

  // Re-check whenever the identity changes: a slot can appear (the owner
  // signs in in another tab) or disappear (that session is signed out).
  useEffect(() => {
    if (!isAnonymous || isOwnerHere) {
      setAdoptableSlotId(null);
      return;
    }
    setAdoptableSlotId(peekRecentSlotId("operator"));
  }, [isAnonymous, isOwnerHere, rolesLoaded]);

  const openDashboard = useCallback(() => {
    if (isOwnerHere) {
      crossWorkspaceNavigate("/dashboard");
      return;
    }
    // Defence in depth: never adopt while signed in as anyone. The UI should
    // already have hidden the control; this makes the invariant hold even if a
    // future caller reaches this function from somewhere else.
    if (isAnonymous && adoptableSlotId && adoptSlotAndNavigate(adoptableSlotId, "/dashboard")) return;
    window.location.hash = "#/for-cafes/auth";
  }, [isOwnerHere, isAnonymous, adoptableSlotId]);

  return {
    resolved,
    isOwnerHere,
    hasAdoptableOperatorSlot: isAnonymous && !isOwnerHere && adoptableSlotId !== null,
    openDashboard,
  };
}
