import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Unit tests for the session-slot allocator — the 2026-09-07 fix for the
 * multi-tab identity-corruption regression (a second identity's login
 * silently replaced another tab's user, because supabase-js persists one
 * session per browser and broadcasts foreign sessions to every tab).
 *
 * Exercises the allocator logic against an in-memory storage stand-in:
 * fresh-slot allocation for a different user, dead-slot non-reuse, registry
 * pruning on sign-out, and legacy-key adoption. The full cross-tab matrix
 * (owner+customer concurrently, reloads, same-user sharing, order
 * attribution) was verified live in the browser — see the commit message.
 */

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

const local = new MemStorage();
const sessionStore = new MemStorage();
// Stub window AND the bare globals: lib/workspace reads bare
// `sessionStorage` (identical to window.sessionStorage in real browsers,
// but distinct globals under vitest's jsdom environment).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).window = {
  localStorage: local,
  sessionStorage: sessionStore,
  // sessionSlots reads the route hash to decide which side a booting tab
  // is entering (available synchronously before any React effect runs).
  location: { hash: "" },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).localStorage = local;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).sessionStorage = sessionStore;

const OWNER = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const BASE = "sb-test-auth-token";

/** Point the booting tab at a route on one side of the product. */
function enterVia(hash: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).window.location.hash = hash;
  // sessionSlots caches the workspace from workspace.ts — same underlying
  // sessionStorage pin the real app sets via pinWorkspace().
  if (hash.startsWith("#/for-cafes") || hash.startsWith("#/dashboard") || hash.startsWith("#/owner")) {
    sessionStore.setItem("cafeboost:workspace", "operator");
  } else if (hash.startsWith("#/discover") || hash.startsWith("#/auth") || hash.startsWith("#/app")) {
    sessionStore.setItem("cafeboost:workspace", "customer");
  } else {
    sessionStore.removeItem("cafeboost:workspace");
  }
}

function sessionFor(userId: string): string {
  return JSON.stringify({
    access_token: "x",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Date.now() / 1000 + 3600,
    refresh_token: "r",
    user: { id: userId, email: `${userId.slice(0, 4)}@t.test`, aud: "authenticated" },
  });
}

type Slots = typeof import("@/integrations/supabase/sessionSlots");

async function freshModule(): Promise<Slots> {
  // Each scenario starts with pristine storage AND a pristine module
  // (sessionSlots caches its one-time bootstrap in module scope).
  vi.resetModules();
  return await import("@/integrations/supabase/sessionSlots");
}

/** Simulate opening a brand-new tab: fresh sessionStorage (no binding, no
 *  workspace pin — per-tab state), shared localStorage (shared slots). */
async function newTab(hash: string): Promise<Slots> {
  sessionStore.clear();
  enterVia(hash);
  return await freshModule();
}

describe("session slot allocator", () => {
  let mod: Slots;

  beforeEach(async () => {
    local.clear();
    sessionStore.clear();
    // Neutral route: no side pin (same as a fresh tab on the landing page).
    enterVia("");
    // The module derives BASE_STORAGE_KEY from the env; stub the env before import.
    vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co");
    mod = await freshModule();
  });

  /** Physical storage key of a registry slot (mirrors sessionSlots' scheme). */
  function physicalKeyOf(slotId: string): string {
    return slotId === "primary" ? BASE : `cafeboost:slot:${slotId}`;
  }

  it("a different user's sign-in allocates a FRESH slot and leaves the current identity untouched", () => {
    // Anonymous tab (no side pinned); owner signs in.
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    expect(mod.currentSlotUserId()).toBe(OWNER);
    expect(mod.ownSlotHasSession()).toBe(true);

    // Same tab, different user signs in → must NOT overwrite the owner's slot
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));

    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    // Seeded inert primary + exactly one slot per signed-in identity.
    expect(registry.filter((r: { userId: string | null }) => r.userId).length).toBe(2);
    expect(mod.currentSlotUserId()).toBe(CUSTOMER);
    // The owner's session still exists under its own slot's physical key
    const ownerSlotId = registry.find((r: { userId: string }) => r.userId === OWNER).id;
    const ownerSession = JSON.parse(local.getItem(physicalKeyOf(ownerSlotId)) || "null");
    expect(ownerSession?.user?.id).toBe(OWNER);
  });

  it("a DEAD slot id is never reused by a different identity", () => {
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    const slotBefore = mod.currentSlotId();

    // Sign out: removes the slot session + registry entry; binding stays dead.
    s.removeItem(mod.BASE_STORAGE_KEY);
    expect(mod.ownSlotHasSession()).toBe(false);

    // A DIFFERENT user signs in on this tab: must NOT resurrect the dead id
    // (another tab could still be bound to it and would silently adopt this
    // user on reload — the exact contamination found in live testing).
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));
    const slotAfter = mod.currentSlotId();
    expect(slotAfter).not.toBe(slotBefore);
    expect(mod.currentSlotUserId()).toBe(CUSTOMER);

    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    expect(registry.find((r: { id: string }) => r.id === slotBefore)).toBeUndefined();
    expect(registry.find((r: { id: string; userId: string }) => r.id === slotAfter)?.userId).toBe(CUSTOMER);
  });

  it("sign-out of one identity removes ONLY that slot from the registry", () => {
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    const ownerSlot = mod.currentSlotId();

    // Different user on the same tab → its own slot
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));
    const customerSlot = mod.currentSlotId();
    expect(customerSlot).not.toBe(ownerSlot);

    // Sign out the CURRENT (customer) identity
    s.removeItem(mod.BASE_STORAGE_KEY);
    expect(mod.ownSlotHasSession()).toBe(false);
    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    expect(registry.find((r: { userId: string }) => r.userId === CUSTOMER)).toBeUndefined();
    const ownerSlotId = registry.find((r: { userId: string }) => r.userId === OWNER).id;
    expect(ownerSlotId).toBeDefined();
    // The owner's session bytes are untouched
    const still = JSON.parse(local.getItem(physicalKeyOf(ownerSlotId)) || "null");
    expect(still?.user?.id).toBe(OWNER);
  });

  it("adopts a pre-fix legacy session as the primary slot on the OPERATOR side (zero-migration upgrade)", async () => {
    // Simulate an existing deployment: session under the legacy key, no registry.
    local.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    // A new OPERATOR tab boots and reads its slot identity without any sign-in.
    const op = await newTab("#/dashboard");
    expect(op.currentSlotUserId()).toBe(OWNER);
    expect(op.currentSlotId()).toBe("primary");
    expect(op.ownSlotHasSession()).toBe(true);
  });

  it("suffix keys (code-verifier) route to the bound slot's physical key", () => {
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    s.setItem(`${mod.BASE_STORAGE_KEY}-code-verifier`, "pkce123");
    // Reads back through the adapter…
    expect(s.getItem(`${mod.BASE_STORAGE_KEY}-code-verifier`)).toBe("pkce123");
    // …stored next to the session under the bound slot's physical key.
    expect(local.getItem(physicalKeyOf(mod.currentSlotId()) + "-code-verifier")).toBe("pkce123");
  });

  // ── Side-aware inheritance (the 2026-09-08 reported bug class) ──

  it("NEW TAB on the CUSTOMER side does NOT inherit an owner login (Find-cafes leak)", async () => {
    // Owner signs in on an operator tab (as in real life: /for-cafes/auth).
    enterVia("#/for-cafes/auth");
    mod = await newTab("#/for-cafes/auth");
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    expect(mod.currentSlotUserId()).toBe(OWNER);

    // A brand-new tab opens "Find cafes" (customer route). It must NOT
    // run as the owner — the reported bug: customer app greeted the
    // owner by name and showed their orders.
    const cust = await newTab("#/discover");
    expect(cust.currentSlotUserId()).toBeNull();
    expect(cust.ownSlotHasSession()).toBe(false);
    // And the anchor used by useAuth for broadcast adoption is empty too.
    expect(cust.mostRecentLiveUserId("customer")).toBeNull();

    // The owner's session is untouched, under its own slot's physical key.
    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    const ownerSlotId = registry.find((r: { userId: string }) => r.userId === OWNER).id;
    const still = JSON.parse(local.getItem(physicalKeyOf(ownerSlotId)) || "null");
    expect(still?.user?.id).toBe(OWNER);
  });

  it("a same-side login IS inherited (second operator tab recognizes the owner)", async () => {
    enterVia("#/for-cafes/auth");
    mod = await newTab("#/for-cafes/auth");
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));

    // Another OPERATOR tab (e.g. /owner/orders) inherits the owner login.
    const op2 = await newTab("#/owner/orders");
    expect(op2.currentSlotUserId()).toBe(OWNER);
    expect(op2.ownSlotHasSession()).toBe(true);
  });

  it("a customer login is inherited only by customer tabs, not operator tabs", async () => {
    // Customer signs in via phone OTP on /auth.
    enterVia("#/auth");
    mod = await newTab("#/auth");
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));
    expect(mod.currentSlotUserId()).toBe(CUSTOMER);

    // Another CUSTOMER tab (e.g. /app) recognizes the customer.
    const app2 = await newTab("#/app");
    expect(app2.currentSlotUserId()).toBe(CUSTOMER);

    // A fresh OPERATOR tab does NOT silently become the customer — it
    // starts anonymous and lands on the owner sign-in page via guards.
    const op = await newTab("#/for-cafes/auth");
    expect(op.currentSlotUserId()).toBeNull();
    expect(op.ownSlotHasSession()).toBe(false);
  });

  it("concurrent owner + customer: each side keeps its own identity", async () => {
    // Owner signs in on an operator tab.
    enterVia("#/for-cafes/auth");
    mod = await newTab("#/for-cafes/auth");
    mod.createSlotStorage().setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));

    // Customer signs in on a customer tab (its own slot).
    const cust = await newTab("#/auth");
    cust.createSlotStorage().setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));
    expect(cust.currentSlotUserId()).toBe(CUSTOMER);

    // Both sides are still live with their own identities.
    const opAgain = await newTab("#/owner/orders");
    expect(opAgain.currentSlotUserId()).toBe(OWNER);
    const custAgain = await newTab("#/app");
    expect(custAgain.currentSlotUserId()).toBe(CUSTOMER);
  });

  it("unstamped legacy slots inherit on the OPERATOR side only (no customer leak)", async () => {
    // Pre-2026-09-08 world: owner session under the legacy key, no workspace stamp.
    local.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    const registry = [{ id: "primary", userId: OWNER, lastActiveAt: Date.now() }];
    local.setItem("cafeboost:session-slots", JSON.stringify(registry));

    const op = await newTab("#/dashboard");
    expect(op.currentSlotUserId()).toBe(OWNER);

    const cust = await newTab("#/discover");
    expect(cust.currentSlotUserId()).toBeNull();
  });

  it("a customer login on a tab STALE-PINNED operator stamps CUSTOMER (route side wins over the pin)", async () => {
    // Reproduces the 2026-09-09 live bug: a tab first used on operator routes
    // (sessionStorage pin = operator, by design never re-pinned) later signs
    // in a CUSTOMER at /auth. The new slot used to be stamped with the stale
    // pin (operator), so on reload — which re-validates the binding by ROUTE
    // side — the login was rejected as "the other side's identity" and the
    // tab silently went anonymous. The stamp must follow the route.
    sessionStore.clear();
    enterVia("#/for-cafes/auth"); // operator pin from an earlier visit
    sessionStore.setItem("cafeboost:workspace", "operator");
    // Tab now navigates to the customer side and logs in there. The pin
    // STAYS operator (that is the bug scenario — first pin wins).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).window.location.hash = "#/auth";
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));
    expect(mod.currentSlotUserId()).toBe(CUSTOMER);

    // The slot was stamped by the ROUTE the login happened on, not the pin.
    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    const custSlot = registry.find((r: { userId: string | null }) => r.userId === CUSTOMER);
    expect(custSlot.workspace).toBe("customer");

    // The session survives (binding re-validated by ROUTE side on reload —
    // an operator-stamped customer login would have been dropped here).
    expect(mod.ownSlotHasSession()).toBe(true);

    // A fresh customer tab inherits it; an operator tab still doesn't.
    const app2 = await newTab("#/app");
    expect(app2.currentSlotUserId()).toBe(CUSTOMER);
    const op = await newTab("#/for-cafes/auth");
    expect(op.currentSlotUserId()).toBeNull();
  });

  void BASE;
});
