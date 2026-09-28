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
 *   - A NEW TAB inherits the most recently active live login ON THE SIDE OF
 *     THE PRODUCT IT ENTERS (customer routes vs operator routes — the slot
 *     registry stamps each login with the workspace it was created on).
 *     Inheritance used to be browser-wide "most recent", which silently
 *     authenticated a fresh "Find cafes" tab as the OWNER: the customer app
 *     greeted "Demo ☕" and showed the owner's orders (reproduced 2026-09-08).
 *     With no live login on its side, a new tab starts ANONYMOUS (fresh empty
 *     slot) — never the other side's identity.
 *   - The shared BroadcastChannel can't be disabled (no option in the
 *     installed supabase-js) and its messages carry foreign sessions, so
 *     useAuth GUARDS every event: a session whose user differs from this
 *     tab's slot identity is ignored, and a sign-out is only applied when
 *     THIS tab's own slot no longer holds a session.
 *
 * The registry (`cafeboost:session-slots`) holds only
 * { id, userId, lastActiveAt, workspace } — no tokens, no PII beyond the
 * gotrue user id (which the session keys already contain).
 */

import {
  currentWorkspace,
  workspaceForPath,
  unpinWorkspace,
  type Workspace,
} from "@/lib/workspace";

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

/**
 * A deliberate, user-initiated cross-side identity switch queued for the
 * next page load (see `queueSlotAdoption`).
 *
 * WHY A PENDING MARKER + RELOAD instead of rebinding in place: the Supabase
 * client keeps the active session in MEMORY as well as in the storage
 * adapter. Rebinding the tab to another slot under a live client would leave
 * that client still authenticated as the previous identity, so the very next
 * `user_roles` read would be answered for the WRONG user. A reload rebuilds
 * the client from scratch against the newly bound slot, which is the only
 * way to make the switch atomic.
 */
const PENDING_ADOPT_KEY = "cafeboost:pending-adopt-slot";

export type SessionSlot = { id: string; userId: string | null; lastActiveAt: number; workspace?: Workspace };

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

/**
 * Can a slot be inherited by a tab entering `side`?
 * Unstamped slots are sessions written before 2026-09-08 (one shared
 * session world) — treat them as operator logins: a customer-side tab must
 * NEVER silently adopt one (that is the reported bug class: an owner signed
 * in on /for-cafes/auth, and a new "Find cafes" tab ran as that owner).
 */
function slotFitsSide(slot: SessionSlot, side: Workspace): boolean {
  if (slot.workspace === side) return true;
  return slot.workspace == null && side === "operator";
}

function currentRouteHash(): string {
  try { return window.location?.hash ?? ""; } catch { return ""; }
}

/**
 * Which SIDE a login performed right now belongs to. MUST match the side
 * resolution in ensureBootstrap (route hash first, workspace pin second) —
 * the inheritance check on reload re-validates the binding by ROUTE side, so
 * a login stamped with the tab's STALE pin (e.g. a tab first used on operator
 * routes, then signing in at /auth) would be rejected as "the other side's
 * identity" and the session silently dropped on reload (reproduced 2026-09-09).
 */
function loginWorkspace(): Workspace {
  return workspaceForPath(currentRouteHash()) ?? currentWorkspace();
}

let bootstrapped = false;

/** Resolve this tab's slot binding (idempotent, synchronous). */
function ensureBootstrap(): void {
  if (bootstrapped) return;
  bootstrapped = true;
  bootstrapRegistry();

  // A queued deliberate adoption WINS over every side rule below: the user
  // explicitly asked to continue as that identity (the "Open dashboard"
  // control on a neutral landing page, or a cross-side dashboard link), and
  // that intent must not be second-guessed by route-side heuristics.
  const pending = session()?.getItem(PENDING_ADOPT_KEY) ?? null;
  if (pending && liveSlots().some((s) => s.id === pending)) {
    session()?.removeItem(PENDING_ADOPT_KEY);
    bindTab(pending);
    return;
  }

  const bound = session()?.getItem(TAB_BINDING_KEY) ?? null;
  const live = liveSlots();

  // Which SIDE of the product is this tab entering? Read from the URL hash
  // (available synchronously at the client's first storage access — the
  // workspace-pin effect may not have run yet). Neutral routes (the landing
  // page "/") keep whatever binding exists and otherwise default to customer.
  const hashSide = workspaceForPath(currentRouteHash());
  const side: Workspace = hashSide ?? currentWorkspace();

  const boundSlot = bound ? live.find((s) => s.id === bound) : undefined;
  if (boundSlot) {
    // Keep an existing binding — but on a definite-side route, RE-VALIDATE
    // it: a binding to the other side's identity (e.g. a pre-fix customer
    // tab still bound to the owner's slot) must be released on reload, or
    // the owner's details keep rendering on the customer side forever.
    if (hashSide === null || slotFitsSide(boundSlot, side)) return;
  }

  // Inherit the most recent live login FROM THIS SIDE ONLY. The old
  // browser-wide rule is what auto-logged a fresh customer tab in as the
  // owner (reproduced 2026-09-08): customer tabs inherit customer logins,
  // operator tabs inherit operator logins.
  const candidates = live.filter((s) => slotFitsSide(s, side));
  const mostRecent = [...candidates].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  if (mostRecent) {
    bindTab(mostRecent.id);
    return;
  }

  // No live login on this side: start anonymous. Bind a FRESH registry-less
  // slot id so the storage adapter reads NO session — never the other
  // side's. A later sign-in on this tab allocates a real slot as usual.
  bindTab(newSlotId());
}

/** The session slot this tab is bound to. */
export function currentSlotId(): string {
  ensureBootstrap();
  return session()?.getItem(TAB_BINDING_KEY) ?? "primary";
}

/**
 * The most recent live login on a side of the product, WITHOUT this tab
 * adopting it. This is a factual statement about the browser profile
 * ("there is an owner session available here"), never an authorization
 * signal — nothing about the current visitor changes because of it. It is
 * only safe to render as an explicit control whose click performs a
 * deliberate adoption, never as a privilege grant.
 */
export function peekRecentSlotId(side: Workspace): string | null {
  const candidates = liveSlots().filter((s) => slotFitsSide(s, side));
  const mostRecent = [...candidates].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  return mostRecent?.id ?? null;
}

/**
 * Queue a deliberate adoption of `slotId`, to be consumed by
 * `ensureBootstrap` on the next page load. Returns false when that slot no
 * longer holds a live session, so the caller can fall back to an ordinary
 * sign-in instead of adopting nothing.
 *
 * This does NOT reload by itself — see `adoptSlotAndNavigate` for the
 * adopt-and-navigate convenience wrapper that does.
 *
 * This is the ONLY supported way for a tab to change which identity it is
 * authenticated as, and it always originates from an explicit user action.
 * It is not a privilege escalation path: it can only ever adopt a session
 * that already exists in THIS browser profile (which the user could reach
 * anyway through the normal sign-in pages), it is stored per-tab, it is
 * consumed exactly once, and after the reload `useAuth` resolves roles from
 * `user_roles` for the adopted identity under RLS while every route guard
 * and database policy re-checks from scratch.
 */
export function queueSlotAdoption(slotId: string): boolean {
  const s = session();
  if (!s) return false;
  if (!liveSlots().some((x) => x.id === slotId)) return false;
  try {
    s.setItem(PENDING_ADOPT_KEY, slotId);
  } catch {
    return false;
  }
  return true;
}

/**
 * The one-call version of "adopt this identity and go there": queue the
 * adoption, unpin the tab's workspace, point the router at `to`, then hard
 * reload so the next page load constructs the Supabase client against the
 * adopted slot.
 *
 * Lives here rather than in workspace.ts because sessionSlots already
 * depends on workspace; importing back the other way would be a cycle.
 */
export function adoptSlotAndNavigate(slotId: string, to: string): boolean {
  if (!queueSlotAdoption(slotId)) return false;
  unpinWorkspace();
  window.location.hash = `#${to}`;
  window.location.reload();
  return true;
}

/** The gotrue user id bound to THIS tab's slot (registry lookup, live). */
export function currentSlotUserId(): string | null {
  const id = currentSlotId();
  return readRegistry().find((s) => s.id === id)?.userId ?? null;
}

/**
 * The gotrue user id of the MOST RECENTLY ACTIVE LIVE login on a side of
 * the product. Anonymous tabs use this to decide whether a broadcast
 * sign-in event is "the login this tab is following" (adopt it — a second
 * tab of the same user on the same side) or a foreign login (ignore it).
 * SIDE-SCOPED since 2026-09-08: with no live login on this tab's side it
 * returns null — an anonymous customer tab must adopt NO ONE, never the
 * browser-wide most recent (that fallback is how an owner's broadcast
 * session leaked into a fresh customer tab).
 */
export function mostRecentLiveUserId(side?: Workspace): string | null {
  const live = liveSlots().filter((s) => side == null || slotFitsSide(s, side));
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
          registry.push({ id, userId: incomingUserId, lastActiveAt: Date.now(), workspace: loginWorkspace() });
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
          registry.push({ id, userId: incomingUserId, lastActiveAt: Date.now(), workspace: loginWorkspace() });
          writeRegistry(registry);
          bindTab(id);
          ls.setItem(physicalKey(id), value);
          return;
        }

        ls.setItem(physicalKey(slotId), value);
        if (incomingUserId && slot) {
          // Empty (never-signed-in or seeded) slot adopting its first user.
          // Stamp the side too — unstamped slots inherit as operator-only
          // (see slotFitsSide); a first-ever customer login must be marked.
          slot.userId = incomingUserId;
          slot.lastActiveAt = Date.now();
          if (!slot.workspace) slot.workspace = loginWorkspace();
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
