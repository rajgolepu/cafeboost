import { createClient } from '@supabase/supabase-js';
import type { SupabaseClientOptions } from '@supabase/supabase-js';
import type { Database } from './types';
import { createSlotStorage, BASE_STORAGE_KEY } from './sessionSlots';

function createSupabaseClient() {
  const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      'Missing Supabase environment variables. Ensure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or VITE_ prefixed versions) are set in your .env file.'
    );
  }

  /**
   * Multi-identity session model (2026-09-07 security fix; see
   * sessionSlots.ts for the full design).
   *
   * History: the 2026-09-06 rework moved from per-tab sessions to ONE
   * shared session so the same user is recognized across tabs. That made
   * a second identity's login (e.g. a customer OTP on Tab 2 while the
   * owner is on Tab 1) OVERWRITE the owner's session everywhere — the
   * owner's tab silently became the customer, and actions ran under the
   * wrong account. supabase-js also broadcasts auth events WITH the
   * foreign session payload, and that broadcast cannot be disabled in
   * this version (the old `listenToBroadcastChannel` option is not
   * honored — the channel is always created).
   *
   * Now: every login identity gets its own physical storage SLOT and
   * every tab binds to exactly one (sessionStorage). The adapter below
   * routes the client's fixed logical storageKey to the bound slot and
   * reroutes a different user's sign-in to a fresh slot — identities can
   * never overwrite each other. A new tab inherits the most recent live
   * slot, so same-user cross-tab recognition is preserved. useAuth
   * additionally ignores broadcast events whose session belongs to
   * another identity (see the guard in useAuth.tsx).
   */

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== 'undefined' ? createSlotStorage() : undefined,
      storageKey: BASE_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      // 2026-09-28: set EXPLICITLY rather than relying on the library default.
      //
      // gotrue-js serialises session refresh across tabs with the LockManager.
      // A timeout of 0 switches it to the `ifAvailable: true` path, which
      // THROWS the instant another tab holds the lock
      // ("Acquiring an exclusive Navigator LockManager lock ... immediately
      // failed") — and that throw is raised inside a fire-and-forget auth
      // path with no `.catch`, so it surfaces as an unhandled rejection.
      //
      // With a non-zero timeout it instead waits for the lock and, on expiry,
      // STEALS it. That is strictly better for launch: a tab that crashed
      // while holding the lock can no longer wedge auth for the whole browser,
      // and normal multi-tab contention resolves quietly instead of throwing.
      //
      // NOTE: @supabase/auth-js documents this option (lib/types.d.ts
      // "lockAcquireTimeout?: number") but supabase-js's `auth` type does not
      // re-export it, so an object literal here is an excess-property error
      // and — worse — fails the `createClient<Database>` overload, which
      // strips the Database generic and cascades into hundreds of unrelated
      // errors across the app. The cast keeps the generic intact and confines
      // the untyped surface to this one option.
      lockAcquireTimeout: 10_000,
    } as SupabaseClientOptions<Database>['auth'],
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
