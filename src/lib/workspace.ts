/**
 * Workspace scoping — which SIDE of the product a tab is on.
 *
 * The product serves two audiences from one URL:
 *   customer  — the guest/customer PWA (/app, /auth, /cafe, /discover)
 *   operator  — owner/staff/admin dashboards (/dashboard, /owner,
 *               /staff, /admin, /for-cafes)
 *
 * Sessions are shared browser-wide (localStorage + BroadcastChannel):
 * the same signed-in user is instantly recognized in every tab — no
 * more forced re-login when opening a second tab. But per-tab UI
 * state must NOT leak across workspaces: an owner on /dashboard in
 * one tab and a customer flow in another tab would otherwise clobber
 * each other's active-cafe, cart hints, login-session id, etc.
 *
 * Each tab is pinned to a workspace the first time it visits a
 * workspace route (sessionStorage — survives reloads of that tab,
 * never shared with other tabs). Workspace-scoped state keys then
 * read/write under `cafeboost:<workspace>:<key>` so:
 *   - two tabs in the SAME workspace share state (two customer tabs
 *     see the same active cafe),
 *   - tabs in DIFFERENT workspaces are fully isolated (owner tab
 *     never touches the customer tab's cafe/cart),
 *   - a fresh tab with no pinned workspace inherits the customer
 *     workspace by default and picks up the customer state.
 */

export type Workspace = "customer" | "operator";

const WORKSPACE_KEY = "cafeboost:workspace";

/** Routes (hash router paths) that pin the tab to each workspace. */
const OPERATOR_PREFIXES = [
  "/dashboard",
  "/owner",
  "/staff",
  "/admin",
  "/for-cafes",
  "/kds",
];
const CUSTOMER_PREFIXES = ["/app", "/auth", "/cafe", "/discover", "/reset-password"];

export function workspaceForPath(pathname: string): Workspace | null {
  const p = pathname.replace(/^#/, "");
  if (OPERATOR_PREFIXES.some((x) => p === x || p.startsWith(x + "/") || p === x)) return "operator";
  if (CUSTOMER_PREFIXES.some((x) => p === x || p.startsWith(x + "/"))) return "customer";
  return null;
}

/** Pin THIS tab to a workspace (first workspace-route visit wins). */
export function pinWorkspace(ws: Workspace): void {
  try {
    // Only pin if not already pinned — a tab dragged between "sides"
    // keeps its original workspace until it navigates explicitly via
    // a cross-workspace link (unpinWorkspace below).
    if (!sessionStorage.getItem(WORKSPACE_KEY)) {
      sessionStorage.setItem(WORKSPACE_KEY, ws);
    }
  } catch { /* private mode — fall back to customer */ }
}

/** Explicitly re-pin (used by cross-workspace navigation links). */
export function unpinWorkspace(): void {
  try { sessionStorage.removeItem(WORKSPACE_KEY); } catch { /* ignore */ }
}

/** The workspace this tab is running. Defaults to "customer". */
export function currentWorkspace(): Workspace {
  try {
    const ws = sessionStorage.getItem(WORKSPACE_KEY);
    if (ws === "operator" || ws === "customer") return ws;
  } catch { /* ignore */ }
  return "customer";
}

/**
 * Storage scoped to the current tab's workspace. Backed by
 * localStorage (shared across ALL tabs of the same workspace) with a
 * workspace-prefixed key. Use exactly like the old raw keys, but
 * through these helpers so cross-workspace tabs never collide.
 */
function scopedKey(key: string): string {
  return `cafeboost:${currentWorkspace()}:${key.replace(/^cafeboost:/, "")}`;
}

/** Legacy (pre-2026-09-06) raw keys that carry over into the scoped
 *  world on first read. One-time migration: the value is re-stored
 *  under the scoped key and the legacy key removed. */
const LEGACY_KEYS: Record<string, string> = {
  "active-cafe": "cafeboost:active-cafe",
  "login-session": "cafeboost:login-session",
};
const LEGACY_CART_PREFIX = "cafeboost:cart:";

function migrateLegacy(key: string): string | null {
  try {
    if (key in LEGACY_KEYS) {
      const legacyKey = LEGACY_KEYS[key];
      const raw = localStorage.getItem(legacyKey);
      if (raw !== null) {
        localStorage.setItem(scopedKey(key), raw);
        localStorage.removeItem(legacyKey);
        return raw;
      }
    }
    if (key.startsWith("cart:")) {
      const legacyKey = LEGACY_CART_PREFIX + key.slice("cart:".length);
      const raw = localStorage.getItem(legacyKey);
      if (raw !== null) {
        localStorage.setItem(scopedKey(key), raw);
        localStorage.removeItem(legacyKey);
        return raw;
      }
    }
  } catch { /* ignore */ }
  return null;
}

export const workspaceStorage = {
  get(key: string): string | null {
    try {
      // Read own-workspace value first; fall back to the customer
      // workspace's value so a fresh operator tab doesn't start empty
      // when the owner had a customer-flow cafe selected earlier.
      const own = localStorage.getItem(scopedKey(key));
      if (own !== null) return own;
      if (currentWorkspace() !== "customer") {
        const customerScoped = localStorage.getItem(`cafeboost:customer:${key}`);
        if (customerScoped !== null) return customerScoped;
      }
      // No scoped value yet — maybe a legacy value from the old
      // shared-key world; adopt it once.
      return migrateLegacy(key);
    } catch { return null; }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(scopedKey(key), value); } catch { /* ignore */ }
  },
  remove(key: string): void {
    try { localStorage.removeItem(scopedKey(key)); } catch { /* ignore */ }
    if (currentWorkspace() !== "customer") {
      try { localStorage.removeItem(`cafeboost:customer:${key}`); } catch { /* ignore */ }
    }
    // Clear any straggling legacy key too.
    try {
      if (key in LEGACY_KEYS) localStorage.removeItem(LEGACY_KEYS[key]);
      if (key.startsWith("cart:")) localStorage.removeItem(LEGACY_CART_PREFIX + key.slice("cart:".length));
    } catch { /* ignore */ }
  },
  /** Subscribe a tab to changes made by ANY tab in the same workspace. */
  subscribe(key: string, listener: () => void): () => void {
    const handler = (e: StorageEvent) => {
      if (e.key === scopedKey(key) || (e.key === null && e.url)) listener();
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  },
};

/**
 * Explicit cross-side navigation (e.g. "Open your dashboard" from the customer
 * app): unpin this tab so the next route pins the right workspace, then
 * navigate.
 *
 * ROUTE ONLY — this does NOT rebind the tab's SESSION SLOT. Changing which
 * identity a tab is authenticated as is a security decision, not a routing
 * one: it must be an explicit, user-initiated act, applied BEFORE the
 * Supabase client is constructed. Callers that genuinely need to switch
 * identity use `adoptSlotAndNavigate` in sessionSlots.ts, which queues the
 * adoption and hard-reloads.
 *
 * WHY THIS FORCES A RELOAD (2026-09-29, production incident): a bare hash
 * change keeps the tab's existing slot binding, while a manual reload
 * re-derives it from the route's workspace. Crossing a workspace boundary
 * therefore produced DIFFERENT identities depending on how you got there —
 * "open the customer app from the dashboard" showed the owner as a customer,
 * and refreshing the same URL then showed a different (signed-out) state.
 * Reloading makes client-side navigation and a manual refresh resolve the
 * identity identically, by construction.
 */
export function crossWorkspaceNavigate(to: string): void {
  unpinWorkspace();
  window.location.hash = `#${to}`;
  window.location.reload();
}
