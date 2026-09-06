import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

function createSupabaseClient() {
  const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      'Missing Supabase environment variables. Ensure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or VITE_ prefixed versions) are set in your .env file.'
    );
  }

  /**
   * Shared session storage (2026-09-06 rework).
   *
   * History: this app previously gave every tab its own UUID-keyed
   * sessionStorage bucket with BroadcastChannel DISABLED, to stop an
   * owner + a customer in the same browser from clobbering each other.
   * Cost: a new tab never saw the existing login — the SAME user was
   * forced to sign in again on every tab/PWA launch, and cafe
   * selection was wiped on top (see useAuth cafe-clear bug).
   *
   * New model — "shared session, scoped workflows":
   *   - ONE session in localStorage (default gotrue behaviour), so
   *     the same user is recognized instantly in every tab.
   *   - BroadcastChannel ENABLED so sign-in/out/refresh propagates
   *     to all tabs live.
   *   - Different users/workflows in one browser no longer fight over
   *     auth state; instead they're separated by WORKSPACE
   *     (src/lib/workspace.ts): each tab is pinned to the customer or
   *     operator side, and per-workspace UI state (active cafe, cart
   *     hints, login-session id) is storage-scoped per workspace —
   *     tabs in the same workspace share it, cross-workspace tabs
   *     can't see or overwrite each other's.
   *   - An operator signing IN on a customer-pinned tab (or vice
   *     versa) is a deliberate session switch, handled by
   *     SessionSwitchGuard in the app shell.
   *
   * Storage key: the canonical `sb-<project-ref>-auth-token` shape so
   * tokens from previous deployments under the default key keep
   * working where the ref matches; derived from the URL host.
   */

  const storageKey = (() => {
    try {
      const host = new URL(SUPABASE_URL).hostname.split('.')[0];
      return `sb-${host}-auth-token`;
    } catch {
      return 'sb-auth-token';
    }
  })();

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== 'undefined' ? window.localStorage : undefined,
      storageKey,
      persistSession: true,
      autoRefreshToken: true,
      // Keep all tabs in sync: sign-in/out/refresh in one tab fires
      // SIGNED_IN/SIGNED_OUT in every tab at the same time.
      listenToBroadcastChannel: true,
    },
    realtime: {
      // Explicit heartbeat to detect connection issues faster
      heartbeatIntervalMs: 15_000,
      // Reconnect with linear backoff (max 10s) instead of aggressive defaults
      reconnectAfterMs: (tries: number) => Math.min(tries * 1_000, 10_000),
    },
    global: {
      // The publishable (anon) key is sent by supabase-js as the `apikey`
      // header on every request, and a user's session JWT is sent as the
      // `Authorization: Bearer <jwt>` header when signed in. Local PostgREST
      // MUST receive the user JWT so Row-Level Security (auth.uid()) works —
      // without it, every REST write (e.g. owner creating a cafe) fails with
      // 42501 "permission denied". We therefore do NOT strip Authorization.
      // Anon reads work fine with the header present (PostgREST accepts the
      // publishable key as a valid JWT locally), so there is no local quirk
      // that requires removing it. Cloud Supabase registers the publishable
      // key as JWKS, so this is correct there too.
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
