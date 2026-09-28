import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * The deliberate cross-side identity switch — 2026-09-29.
 *
 * Side-scoped slot inheritance stops a tab entering the customer side from
 * silently adopting an operator identity (the 2026-09-08 "Find cafes tab ran
 * as the owner" leak). The cost, reproduced live, is that an OWNER who
 * opens the public site in a new tab lands completely anonymous with no way
 * back to their dashboard — which is what surfaced as "owners are becoming
 * customers".
 *
 * These tests pin the contract that resolves it WITHOUT re-opening the leak:
 *
 *  - Nothing is ever adopted implicitly. A new tab on the customer side is
 *    still anonymous.
 *  - Adoption happens only for an EXPLICIT, user-initiated request, and it
 *    beats the side heuristics.
 *  - Adoption is refused for a slot whose session is gone, so the caller
 *    can fall back to a real sign-in instead of binding to a dead slot.
 *  - A queued adoption is consumed exactly once, so a later reload of the
 *    same tab re-resolves by the normal side rules again.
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
(globalThis as any).window = {
  localStorage: local,
  sessionStorage: sessionStore,
  location: { hash: "", reload: () => { reloaded = true; } },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).localStorage = local;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).sessionStorage = sessionStore;

let reloaded = false;

const OWNER = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const BASE = "sb-test-auth-token";

function sessionFor(userId: string): string {
  return JSON.stringify({
    access_token: "x", token_type: "bearer", expires_in: 3600,
    expires_at: Date.now() / 1000 + 3600, refresh_token: "r",
    user: { id: userId, aud: "authenticated" },
  });
}

function physicalKeyOf(slotId: string): string {
  return slotId === "primary" ? BASE : `cafeboost:slot:${slotId}`;
}

function enterVia(hash: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).window.location.hash = hash;
  if (hash.startsWith("#/for-cafes") || hash.startsWith("#/dashboard") || hash.startsWith("#/owner")) {
    sessionStore.setItem("cafeboost:workspace", "operator");
  } else if (hash.startsWith("#/discover") || hash.startsWith("#/auth") || hash.startsWith("#/app")) {
    sessionStore.setItem("cafeboost:workspace", "customer");
  } else {
    sessionStore.removeItem("cafeboost:workspace");
  }
}

type Slots = typeof import("@/integrations/supabase/sessionSlots");

async function freshModule(): Promise<Slots> {
  vi.resetModules();
  return await import("@/integrations/supabase/sessionSlots");
}

async function newTab(hash: string): Promise<Slots> {
  sessionStore.clear();
  enterVia(hash);
  return await freshModule();
}

describe("deliberate cross-side slot adoption", () => {
  let mod: Slots;

  beforeEach(async () => {
    local.clear();
    sessionStore.clear();
    reloaded = false;
    enterVia("");
    vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co");
    mod = await freshModule();
  });

  /** Sign an identity in on one side, returning its registry slot id. */
  function seedLogin(userId: string, side: "customer" | "operator"): string {
    const id = `slot-${userId.slice(0, 4)}`;
    // Append — the registry is a list of every live login in the browser.
    const existing = JSON.parse(local.getItem(REG) || "[]");
    local.setItem(
      REG,
      JSON.stringify([...existing, { id, userId, lastActiveAt: Date.now(), workspace: side }]),
    );
    local.setItem(physicalKeyOf(id), sessionFor(userId));
    return id;
  }

  const REG = "cafeboost:session-slots";

  it("a new tab on the customer side is still ANONYMOUS when an owner is signed in (the leak stays closed)", async () => {
    seedLogin(OWNER, "operator");
    const m = await newTab("#/");

    expect(m.currentSlotUserId()).toBeNull();
    // The operator slot is discoverable for an explicit control, but the
    // tab itself has adopted nobody.
    expect(m.peekRecentSlotId("operator")).not.toBeNull();
    expect(m.currentSlotId()).not.toBe("slot-1111");
  });

  it("peek does not bind the tab: reading the operator slot leaves the tab anonymous", async () => {
    const ownerSlot = seedLogin(OWNER, "operator");
    const m = await newTab("#/discover");

    expect(m.peekRecentSlotId("operator")).toBe(ownerSlot);
    expect(m.currentSlotUserId()).toBeNull();
  });

  it("an explicit adoption overrides the side rules on the next load", async () => {
    const ownerSlot = seedLogin(OWNER, "operator");
    const m = await newTab("#/discover");

    expect(m.queueSlotAdoption(ownerSlot)).toBe(true);

    // Simulate the reload the app performs after queueing.
    const next = await newTab("#/dashboard");
    expect(next.currentSlotId()).toBe(ownerSlot);
    expect(next.currentSlotUserId()).toBe(OWNER);
  });

  it("a queued adoption is consumed EXACTLY ONCE (a later reload re-resolves normally)", async () => {
    const ownerSlot = seedLogin(OWNER, "operator");
    let m = await newTab("#/discover");
    expect(m.queueSlotAdoption(ownerSlot)).toBe(true);

    m = await newTab("#/dashboard");
    expect(m.currentSlotId()).toBe(ownerSlot);

    // The marker must not survive, or this tab would stay pinned to the
    // operator identity even after the user navigates back to the customer
    // side — re-opening the very leak this closes.
    m = await newTab("#/discover");
    expect(m.currentSlotUserId()).toBeNull();
  });

  it("refuses to adopt a slot whose session is gone, so the caller can fall back to sign-in", async () => {
    const ownerSlot = seedLogin(OWNER, "operator");
    const m = await newTab("#/discover");

    // Sign that session out between render and click.
    local.removeItem(physicalKeyOf(ownerSlot));

    expect(m.queueSlotAdoption(ownerSlot)).toBe(false);
    // And the pending marker was not left behind to bind a dead slot later.
    const next = await newTab("#/dashboard");
    expect(next.currentSlotId()).not.toBe(ownerSlot);
    expect(next.currentSlotUserId()).toBeNull();
  });

  it("adoptSlotAndNavigate queues, repoints the hash, and reloads so the client is rebuilt", async () => {
    const ownerSlot = seedLogin(OWNER, "operator");
    const m = await newTab("#/");

    expect(m.adoptSlotAndNavigate(ownerSlot, "/dashboard")).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((globalThis as any).window.location.hash).toBe("#/dashboard");
    expect(reloaded).toBe(true);
  });

  it("adoptSlotAndNavigate is a no-op (no reload) when the slot is not adoptable", async () => {
    const m = await newTab("#/");
    expect(m.adoptSlotAndNavigate("does-not-exist", "/dashboard")).toBe(false);
    expect(reloaded).toBe(false);
  });

  it("does not disturb a customer who is already signed in on this tab", async () => {
    seedLogin(CUSTOMER, "customer");
    seedLogin(OWNER, "operator");
    const m = await newTab("#/auth");

    // The customer tab is bound to the customer identity...
    const boundBefore = m.currentSlotUserId();
    expect(boundBefore).toBe(CUSTOMER);
    // ...and adopting the operator slot requires an explicit call, which
    // this test does not make. Nothing changed underneath it.
    expect(m.currentSlotUserId()).toBe(CUSTOMER);
    expect(m.peekRecentSlotId("operator")).not.toBeNull();
  });
});
