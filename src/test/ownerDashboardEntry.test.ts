import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

/**
 * Regression tests for the post-deploy production incident.
 *
 *   - A SIGNED-IN CUSTOMER was shown the owner-only "Continue as owner"
 *     control, and clicking it adopted the owner's session and landed on
 *     /dashboard. That is a privilege escalation: `!isOwnerHere` is equally
 *     true for a signed-in customer and for an anonymous visitor, so it was
 *     never a valid guard. The only safe precondition for offering a handoff
 *     is that this tab has NO authenticated identity.
 *   - Client-side cross-workspace navigation preserved the tab's slot binding
 *     while a manual reload re-derived it, so the resolved identity depended
 *     on how the user got there.
 */

const authState = {
  hasRole: (_role: string): boolean => false,
  loading: false,
  rolesLoaded: true,
  user: null as null | { id: string },
};
const peek = vi.fn<(side: "customer" | "operator") => string | null>(() => null);
const adopt = vi.fn<(slot: string, to: string) => boolean>(() => true);
const crossNav = vi.fn<(to: string) => void>(() => {});

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => authState }));
vi.mock("@/integrations/supabase/sessionSlots", () => ({
  peekRecentSlotId: (side: "customer" | "operator") => peek(side),
  adoptSlotAndNavigate: (slot: string, to: string) => adopt(slot, to),
}));
vi.mock("@/lib/workspace", () => ({
  crossWorkspaceNavigate: (to: string) => crossNav(to),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadHook(): Promise<any> {
  const mod = await import("@/hooks/useOwnerDashboardEntry");
  return mod.useOwnerDashboardEntry;
}

const OWNER_SLOT = "slot-owner";

describe("useOwnerDashboardEntry — who may be offered an owner handoff", () => {
  beforeEach(() => {
    authState.hasRole = (_role: string) => false;
    authState.loading = false;
    authState.rolesLoaded = true;
    authState.user = null;
    peek.mockReset().mockReturnValue(OWNER_SLOT);
    adopt.mockReset().mockReturnValue(true);
    crossNav.mockReset();
  });
  afterEach(() => vi.resetModules());

  it("offers the handoff to an ANONYMOUS tab that has a live owner session", async () => {
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    await waitFor(() => expect(result.current.hasAdoptableOperatorSlot).toBe(true));
    expect(result.current.isOwnerHere).toBe(false);
  });

  it("REGRESSION: a SIGNED-IN CUSTOMER is never offered an owner control", async () => {
    authState.user = { id: "customer-1" };
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    await waitFor(() => expect(result.current.resolved).toBe(true));
    expect(result.current.isOwnerHere).toBe(false);
    // The customer is signed in, so no handoff is available regardless of
    // what else the browser profile happens to hold.
    expect(result.current.hasAdoptableOperatorSlot).toBe(false);
    // ...and we must not even probe for an adoptable owner slot.
    expect(peek).not.toHaveBeenCalled();
  });

  it("REGRESSION: a signed-in customer cannot adopt the owner by invoking openDashboard", async () => {
    authState.user = { id: "customer-1" };
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    await waitFor(() => expect(result.current.resolved).toBe(true));
    await act(async () => { result.current.openDashboard(); });
    expect(adopt).not.toHaveBeenCalled();
    expect(crossNav).not.toHaveBeenCalled();
  });

  it("an anonymous tab that clicks the control DOES adopt and navigate", async () => {
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    await waitFor(() => expect(result.current.hasAdoptableOperatorSlot).toBe(true));
    await act(async () => { result.current.openDashboard(); });
    expect(adopt).toHaveBeenCalledWith(OWNER_SLOT, "/dashboard");
  });

  it("an owner tab routes to the dashboard without adopting", async () => {
    authState.user = { id: "owner-1" };
    authState.hasRole = (r: string) => r === "owner";
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    await waitFor(() => expect(result.current.isOwnerHere).toBe(true));
    expect(result.current.hasAdoptableOperatorSlot).toBe(false);
    await act(async () => { result.current.openDashboard(); });
    expect(crossNav).toHaveBeenCalledWith("/dashboard");
    expect(adopt).not.toHaveBeenCalled();
  });

  it("offers nothing while roles are still resolving (fails closed)", async () => {
    authState.rolesLoaded = false;
    authState.user = null;
    const useEntry = await loadHook();
    const { result } = renderHook(() => useEntry());
    expect(result.current.hasAdoptableOperatorSlot).toBe(false);
    expect(result.current.isOwnerHere).toBe(false);
  });
});

describe("crossWorkspaceNavigate — route change only", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => { /* restore location below */ });

  it("moves the route and clears the pin WITHOUT reloading", async () => {
    // Side crossings are re-derived centrally by WorkspaceRouter, which
    // detects the route's workspace changing. Reloading here as well would
    // only double-reload.
    const reload = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, "location", {
      value: { hash: "", reload }, configurable: true, writable: true,
    });
    try {
      const { crossWorkspaceNavigate } = await vi.importActual<typeof import("@/lib/workspace")>(
        "@/lib/workspace",
      );
      window.sessionStorage.setItem("cafeboost:workspace", "customer");
      crossWorkspaceNavigate("/dashboard");
      expect(window.location.hash).toBe("#/dashboard");
      // The pin is cleared so the next render/reload re-derives the side.
      expect(window.sessionStorage.getItem("cafeboost:workspace")).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", {
        value: realLocation, configurable: true, writable: true,
      });
    }
  });

  it("peekWorkspace reports an unpinned tab as null (not 'customer')", async () => {
    const { peekWorkspace, pinWorkspace, currentWorkspace } = await vi.importActual<
      typeof import("@/lib/workspace")
    >("@/lib/workspace");
    window.sessionStorage.removeItem("cafeboost:workspace");
    // currentWorkspace() has a UI-facing default; peekWorkspace() must not,
    // or WorkspaceRouter cannot tell "never pinned" from "pinned elsewhere"
    // and would reload in a loop.
    expect(peekWorkspace()).toBeNull();
    expect(currentWorkspace()).toBe("customer");
    pinWorkspace("operator");
    expect(peekWorkspace()).toBe("operator");
  });
});
