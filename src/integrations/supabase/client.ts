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
   * Tab-scoped session storage.
   *
   * Problem: Supabase's default storage key ("supabase-auth-token") is shared
   * across ALL tabs in the same browser profile. This means:
   *   - Owner in Tab A + Guest in Tab B → localStorage is the same key → clobber.
   *   - Token refresh failure in Tab A → clears shared key → Tab B loses session.
   *   - BroadcastChannel syncing (when enabled) propagates events across tabs.
   *
   * Solution: Each tab gets its own UUID-keyed storage bucket. Only that tab's
   * bucket is used. Other tabs' buckets are never touched.
   *
   * Mechanism:
   *   1. Each tab gets a unique TAB_ID (UUID) stored in sessionStorage.
   *   2. A registry lives in localStorage: { tabId -> session }.
   *   3. Each tab only reads/writes its own tabId entry.
   *   4. On sign-in: write to own bucket.
   *   5. On sign-out: clear own bucket (no effect on other tabs).
   *   6. On reload: read own bucket from sessionStorage (persists on refresh).
   *   7. BroadcastChannel is DISABLED — other tabs' events never interfere.
   */

  const TAB_ID_KEY = 'cafeboost:auth:tabid';
  const STORE_VERSION = 'v1';

  function getMyTabId(): string {
    try {
      let id = sessionStorage.getItem(TAB_ID_KEY);
      if (!id) {
        id = `${STORE_VERSION}:${Date.now()}:${crypto.randomUUID?.() ?? Math.random()}`;
        sessionStorage.setItem(TAB_ID_KEY, id);
      }
      return id;
    } catch {
      return `${STORE_VERSION}:ssr:${Date.now()}`;
    }
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
      storageKey: `sb-${getMyTabId()}-auth-token`,
      persistSession: true,
      autoRefreshToken: true,
      // CRITICAL: disable BroadcastChannel so sign-in/sign-out in one tab
      // NEVER fires events in other tabs.
      listenToBroadcastChannel: false,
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
      // must receive the user JWT so Row-Level Security (auth.uid()) works —
      // without it, every REST write (e.g. owner creating a cafe) fails with
      // 42501 "permission denied".
      //
      // We therefore do NOT strip Authorization. The only quirk on a local
      // stack is that supabase-js may also attach the publishable key as a
      // Bearer token on unauthenticated calls; PostgREST accepts the anon key
      // as a valid JWT locally, so that is harmless. (Cloud Supabase registers
      // the publishable key as JWKS and also accepts it.)
      fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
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
