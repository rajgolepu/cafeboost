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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).window = { localStorage: local, sessionStorage: sessionStore };

const OWNER = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const BASE = "sb-test-auth-token";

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

describe("session slot allocator", () => {
  let mod: Slots;

  beforeEach(async () => {
    local.clear();
    sessionStore.clear();
    // The module derives BASE_STORAGE_KEY from the env; stub the env before import.
    vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co");
    mod = await freshModule();
  });

  it("a different user's sign-in allocates a FRESH slot and leaves the current identity untouched", () => {
    // Tab adopts the (empty) primary slot; owner signs in.
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    expect(mod.currentSlotUserId()).toBe(OWNER);
    expect(mod.ownSlotHasSession()).toBe(true);

    // Same tab, different user signs in → must NOT overwrite the owner's slot
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(CUSTOMER));

    const registry = JSON.parse(local.getItem("cafeboost:session-slots") || "[]");
    expect(registry.length).toBe(2);
    expect(mod.currentSlotUserId()).toBe(CUSTOMER);
    // The owner's session still exists under the legacy/primary key
    const ownerSession = JSON.parse(local.getItem(mod.BASE_STORAGE_KEY) || "null");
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
    expect(registry.find((r: { userId: string }) => r.userId === OWNER)).toBeDefined();
    // The owner's session bytes are untouched
    const still = JSON.parse(local.getItem(mod.BASE_STORAGE_KEY) || "null");
    expect(still?.user?.id).toBe(OWNER);
  });

  it("adopts a pre-fix legacy session as the primary slot (zero-migration upgrade)", () => {
    // Simulate an existing deployment: session under the legacy key, no registry.
    local.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    // A new tab boots and reads its slot identity without any sign-in.
    expect(mod.currentSlotUserId()).toBe(OWNER);
    expect(mod.currentSlotId()).toBe("primary");
    expect(mod.ownSlotHasSession()).toBe(true);
  });

  it("suffix keys (code-verifier) route to the bound slot's physical key", () => {
    const s = mod.createSlotStorage();
    s.setItem(mod.BASE_STORAGE_KEY, sessionFor(OWNER));
    s.setItem(`${mod.BASE_STORAGE_KEY}-code-verifier`, "pkce123");
    // Reads back through the adapter…
    expect(s.getItem(`${mod.BASE_STORAGE_KEY}-code-verifier`)).toBe("pkce123");
    // …stored next to the primary session under the primary physical key.
    expect(local.getItem(`${mod.BASE_STORAGE_KEY}-code-verifier`)).toBe("pkce123");
  });

  void BASE;
});
