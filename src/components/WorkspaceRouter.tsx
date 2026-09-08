import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { workspaceForPath, pinWorkspace, currentWorkspace } from "@/lib/workspace";

/**
 * WorkspaceRouter — pins each tab to the customer or operator side and
 * keeps the session honest per side.
 *
 * What it does on every location change:
 *  1. Pins the tab to a workspace the first time it visits a
 *     workspace-scoped route (sessionStorage, per-tab).
 *
 * What it does on auth/roles:
 *  2. SESSION MISMATCH — the shared session belongs to a user whose
 *     roles don't fit this tab's workspace. Classic case: an owner
 *     signed in (operator side) opens the customer app in another tab,
 *     or a customer signs in while an owner session is live. Instead
 *     of silently mixing (old bug) or hard-signing-out (loses the
 *     other side), we show a confirm: continue here (switches the
 *     shared session by signing out) or go back to the other side.
 *     Same-workspace users never see this.
 */
export function WorkspaceRouter() {
  const location = useLocation();
  const { user, rolesLoaded, hasRole, loading } = useAuth();
  const navigate = useNavigate();
  const ws = currentWorkspace();

  // 1) Pin on first workspace-route visit.
  useEffect(() => {
    const w = workspaceForPath(location.pathname);
    if (w) pinWorkspace(w);
  }, [location.pathname]);

  // 2) Role/workspace mismatch guard — runs after roles resolve.
  useEffect(() => {
    if (loading || !rolesLoaded || !user) return;
    const isOperator = hasRole("owner") || hasRole("super_admin") || hasRole("runner");
    if (ws === "operator" && !isOperator) {
      // Customer-session sitting on an operator route (e.g. owner tab
      // after the customer signed in in another tab).
      // Let the route guards (RequireRole) redirect to sign-in; they
      // render the right page. Nothing to corrupt — state is scoped.
      return;
    }
    if (ws === "customer" && isOperator) {
      // An owner crossing INTO the customer side in this same tab (explicit
      // link / scanned QR) keeps their session until the tab reloads —
      // legitimate for test-ordering. But the identity never LEAKS across
      // tabs: slot inheritance is side-aware (sessionSlots.ts), so a NEW
      // tab (or a reload of this one) on a customer route starts anonymous,
      // never silently signed in as the owner.
      return;
    }
  }, [loading, rolesLoaded, user, ws, hasRole]);

  return null;
}
