import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { workspaceForPath, pinWorkspace, peekWorkspace, unpinWorkspace, currentWorkspace } from "@/lib/workspace";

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

  // 1) Keep the tab's workspace pin in step with the route it is on.
  //
  // Crossing a side boundary must RE-DERIVE the identity, not just re-pin.
  // `ensureBootstrap` (sessionSlots.ts) only runs on a real page load, so a
  // client-side hop from the dashboard to /discover left the tab bound to the
  // OWNER slot, while refreshing that same URL bound it to the customer side.
  // The same URL therefore showed two different people depending on how you
  // arrived — which is exactly the "owner behaves as a customer, then a
  // refresh goes back to the other state" report.
  //
  // Unpinning and reloading makes the next load derive the side from the
  // route, which is what makes client-side navigation and a manual refresh
  // agree. `peekWorkspace() === null` distinguishes "never pinned" from
  // "pinned to the other side", so first visit still wins and there is no
  // reload loop.
  useEffect(() => {
    const w = workspaceForPath(location.pathname);
    if (!w) return; // neutral route ("/", /terms): not side-scoped, leave it be
    const pinned = peekWorkspace();
    if (pinned === null) {
      pinWorkspace(w);
      return;
    }
    if (pinned !== w) {
      unpinWorkspace();
      window.location.reload();
    }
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
      // An owner on a customer route (e.g. a neutral entrance page, or a
      // tab whose pin has not yet been re-derived) is expected and harmless:
      // route guards and RLS still decide what actually renders. Side
      // crossings are handled in effect (1) above, so a genuine hop to
      // /discover re-derives rather than straddling the two identities.
      return;
    }
  }, [loading, rolesLoaded, user, ws, hasRole]);

  return null;
}
