/**
 * Multi-identity session slots (2026-09-07 security/data-integrity fix).
 *
 * PROBLEM (reproduced live): supabase-js persists ONE session per browser
 * under one physical storage key and broadcasts every auth event — WITH the
 * foreign session payload — to every tab. So a customer signing in on Tab 2
 * instantly OVERWROTE the owner's stored session and re-authenticated the
 * owner's Tab 1 as the customer: identity, roles, and every downstream
 * action (orders, refunds) silently ran as the wrong user. Cross-tab
 * recognition of the SAME user only worked because there was exactly one
 * identity at a time.
 *
 * MODEL — "one session slot per login identity, one binding per tab":
 *   - Every login identity lives in its OWN physical localStorage slot
 *     (`cafeboost:slot:<id>`; the pre-fix single key is adopted as the
 *     "primary" slot so existing sessions survive with zero migration).
 *   - Each TAB is bound (sessionStorage) to exactly one slot; the supabase
 *     client's storage adapter reads/writes only the bound slot, so two
 *     identities in two tabs can never overwrite each other's session.
 *   - A NEW identity signing in on a tab allocates a FRESH slot and rebinds
 *     the tab (the previous identity's slot is left untouched).
 *   - A NEW TAB inherits the MOST RECENTLY ACTIVE live slot — the same user
 *     opening a second tab is recognized instantly, exactly like before.
 *   - The shared BroadcastChannel can't be disabled (no option in the
 *     installed supabase-js) and its messages carry foreign sessions, so
 *     useAuth GUARDS every event: a session whose user differs from this
 *     tab's slot identity is ignored, and a sign-out is only applied when
 *     THIS tab's own slot no longer holds a session.
 *
 * The registry (`cafeboost:session-slots`) holds only
 * { id, userId, lastActiveAt } — no tokens, no PII beyond the gotrue user id
 * (which the session keys already contain).
 */

export const BASE_STORAGE_KEY = (() => {
  const SUPABASE_URL =
    (typeof import.meta !== "undefined" && (import.meta as { env?: Record<string, string> }).env?.VITE_SUPABASE_URL) ||
    process.env.SUPABASE_URL ||
    "";
  try {
    const host = new URL(SUPABASE_URL).hostname.split(".")[0];
    return `sb-${host}-auth-token`;
  } catch {
    return "sb-auth-token";
  }
})();

const REGISTRY_KEY = "cafeboost:session-slots";
const TAB_BINDING_KEY = "cafeboost:tab-session-slot";
const SLOT_KEY_PREFIX = "cafeboost:slot:";

export type SessionSlot = { id: string; userId: string | null; lastActiveAt: number };

function local(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
function session(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

function readRegistry(): SessionSlot[] {
  const ls = local();
  if (!ls) return [];
  try {
    const raw = ls.getItem(REGISTRY_KEY);
    const parsed = raw ? (JSON.parse(raw) as SessionSlot[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRegistry(slots: SessionSlot[]): void {
  const ls = local();
  if (!ls) return;
  try { ls.setItem(REGISTRY_KEY, JSON.stringify(slots)); } catch { /* ignore */ }
}

/**
 * The physical localStorage key for a slot. "primary" keeps the legacy
 * single-session key, so sessions written before this fix are adopted
 * as-is — no migration, no forced re-login on deploy.
 */
function physicalKey(slotId: string, suffix = ""): string {
  return slotId === "primary"
    ? `${BASE_STORAGE_KEY}${suffix}`
    : `${SLOT_KEY_PREFIX}${slotId}${suffix}`;
}

/** Slots whose session JSON still exists in storage. */
function liveSlots(): SessionSlot[] {
  const ls = local();
  if (!ls) return [];
  return readRegistry().filter((s) => !!ls.getItem(physicalKey(s.id)));
}

/** Seed the registry from the legacy single-session key (first boot only). */
function bootstrapRegistry(): void {
  const ls = local();
  if (!ls) return;
  if (ls.getItem(REGISTRY_KEY) !== null) return;
  let userId: string | null = null;
  const legacyRaw = ls.getItem(BASE_STORAGE_KEY);
  if (legacyRaw) {
    try { userId = (JSON.parse(legacyRaw) as { user?: { id?: string } })?.user?.id ?? null; } catch { /* ignore */ }
  }
  writeRegistry([{ id: "primary", userId, lastActiveAt: 0 }]);
}

function bindTab(slotId: string): void {
  session()?.setItem(TAB_BINDING_KEY, slotId);
}

let bootstrapped = false;

/** Resolve this tab's slot binding (idempotent, synchronous). */
function ensureBootstrap(): void {
  if (bootstrapped) return;
  bootstrapped = true;
  bootstrapRegistry();
  const bound = session()?.getItem(TAB_BINDING_KEY);
  const live = liveSlots();
  if (bound && live.some((s) => s.id === bound)) return;
  // A new (or reset) tab inherits the most recently active live login —
  // the "same user recognized in every tab" behaviour.
  const mostRecent = [...live].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  bindTab(mostRecent?.id ?? "primary");
}

/** The session slot this tab is bound to. */
export function currentSlotId(): string {
  ensureBootstrap();
  return session()?.getItem(TAB_BINDING_KEY) ?? "primary";
}

/** The gotrue user id bound to THIS tab's slot (registry lookup, live). */
export function currentSlotUserId(): string | null {
  const id = currentSlotId();
  return readRegistry().find((s) => s.id === id)?.userId ?? null;
}

/**
 * The gotrue user id of the MOST RECENTLY ACTIVE LIVE login — what a fresh
 * tab would inherit. Anonymous tabs use this to decide whether a broadcast
 * sign-in event is "the login this tab is following" (adopt it — a second
 * tab of the same user) or a foreign identity on another tab (ignore it).
 */
export function mostRecentLiveUserId(): string | null {
  const live = liveSlots();
  const recent = [...live].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  return recent?.userId ?? null;
}

/** Does THIS tab's own slot still hold a session? (foreign sign-out check) */
export function ownSlotHasSession(): boolean {
  const ls = local();
  if (!ls) return false;
  return !!ls.getItem(physicalKey(currentSlotId()));
}

function newSlotId(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseSessionUserId(value: string): string | null {
  try {
    return (JSON.parse(value) as { user?: { id?: string } })?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Split a supabase storage key into (base, suffix) — suffix like "-code-verifier". */
function splitKey(key: string): { base: string; suffix: string } {
  if (key === BASE_STORAGE_KEY) return { base: BASE_STORAGE_KEY, suffix: "" };
  if (key.startsWith(BASE_STORAGE_KEY + "-")) {
    return { base: BASE_STORAGE_KEY, suffix: key.slice(BASE_STORAGE_KEY.length) };
  }
  return { base: key, suffix: "" };
}

/**
 * Storage adapter handed to supabase-js. Maps the client's fixed logical
 * storageKey onto the physical key of this tab's bound slot, and reroutes a
 * DIFFERENT user's sign-in to a fresh slot instead of overwriting the
 * current identity. Mapping is dynamic (re-reads the binding on every
 * call) so an in-flight sign-in that rebinds the tab is immediately
 * consistent for the already-created client instance.
 */
export function createSlotStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  return {
    getItem(key) {
      const ls = local();
      if (!ls) return null;
      const { base, suffix } = splitKey(key);
      if (base !== BASE_STORAGE_KEY) return ls.getItem(key);
      return ls.getItem(physicalKey(currentSlotId(), suffix));
    },

    setItem(key, value) {
      const ls = local();
      if (!ls) return;
      const { base, suffix } = splitKey(key);
      if (base !== BASE_STORAGE_KEY) { ls.setItem(key, value); return; }

      if (suffix === "") {
        // The session itself.
        const incomingUserId = parseSessionUserId(value);
        const slotId = currentSlotId();
        const registry = readRegistry();
        const slot = registry.find((s) => s.id === slotId);

        if (slot?.userId && incomingUserId && slot.userId !== incomingUserId) {
          // A DIFFERENT user is signing in on this tab. Never clobber the
          // existing identity's session: allocate a fresh slot, carry the
          // tab's in-flight code-verifier over, rebind, and persist there.
          const id = newSlotId();
          registry.push({ id, userId: incomingUserId, lastActiveAt: Date.now() });
          writeRegistry(registry);
          bindTab(id);
          ls.setItem(physicalKey(id), value);
          const verifier = ls.getItem(physicalKey(slotId, "-code-verifier"));
          if (verifier) ls.setItem(physicalKey(id, "-code-verifier"), verifier);
          return;
        }

        if (!slot && incomingUserId) {
          // The bound slot is DEAD (its registry entry was removed by a
          // sign-out). Never resurrect the id under a DIFFERENT identity —
          // other tabs may still be bound to it and would silently adopt
          // this user's session on reload. Fresh slot instead.
          const id = newSlotId();
          registry.push({ id, userId: incomingUserId, lastActiveAt: Date.now() });
          writeRegistry(registry);
          bindTab(id);
          ls.setItem(physicalKey(id), value);
          return;
        }

        ls.setItem(physicalKey(slotId), value);
        if (incomingUserId && slot) {
          // Empty (never-signed-in or seeded) slot adopting its first user.
          slot.userId = incomingUserId;
          slot.lastActiveAt = Date.now();
          writeRegistry(registry);
        }
        return;
      }

      // Suffix keys (code-verifier, etc.) map to the current slot.
      ls.setItem(physicalKey(currentSlotId(), suffix), value);
    },

    removeItem(key) {
      const ls = local();
      if (!ls) return;
      const { base, suffix } = splitKey(key);
      if (base !== BASE_STORAGE_KEY) { ls.removeItem(key); return; }
      const slotId = currentSlotId();
      ls.removeItem(physicalKey(slotId, suffix));
      if (suffix === "") {
        // The slot's session is gone (signed out / expired): drop the
        // registry entry so tab-inheritance skips the dead slot.
        writeRegistry(readRegistry().filter((s) => s.id !== slotId));
      }
    },
  };
}
