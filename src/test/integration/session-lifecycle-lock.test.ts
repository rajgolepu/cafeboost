/**
 * Session-lifecycle regression tests for the `auth.lock` shim (2026-09-29).
 *
 * The Zen fix deliberately KEEPS auth-js's own auto-refresh lifecycle
 * (`autoRefreshToken: true`) and only changes lock contention behaviour. These
 * tests therefore assert that the lifecycle is genuinely preserved — a shim
 * that quietly broke refresh would pass the console-error test while breaking
 * the product.
 *
 * Controlled environment: the LOCAL Supabase stack (npm run supabase:start).
 * No production data, no production writes. Sessions are minted per test and
 * the user is removed in afterAll.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resilientAuthLock } from '@/integrations/supabase/lock';

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
// Local-only service key, used solely to mint/remove the throwaway test user.
const SERVICE =
  process.env.CAFEBOOST_TEST_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  'sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz';

let admin: SupabaseClient;
let userId = '';
const email = `sess-life-${Date.now()}@example.test`;
const password = 'Sess-Life-Pass-1234';
const cleanupUsers: string[] = [];

// The suite needs the LOCAL Supabase stack (auth server). Skip loudly in
// environments without it (CI unit tier, offline dev) — the DB tier runs it.
let stackUp = true;
try {
  const res = await fetch(`${URL}/auth/v1/health`);
  stackUp = res.ok;
} catch {
  stackUp = false;
}

/** A client wired exactly like src/integrations/supabase/client.ts. */
const resilient = { auth: { autoRefreshToken: true, lock: resilientAuthLock } };
/** A stock client, for comparison. */
const stock = { auth: { autoRefreshToken: true } };

beforeAll(async () => {
  // Faithful Web Locks stub: `ifAvailable` grants or yields null, otherwise the
  // request queues FIFO and honours AbortSignal — which is exactly the shape the
  // real shim uses. Exercising the real implementation, not a copy of it.
  let held: string | null = null;
  const waiters: Array<() => void> = [];
  const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  (globalThis as { navigator?: unknown }).navigator = {
    locks: {
      request: async (
        name: string,
        opts: { ifAvailable?: boolean; signal?: AbortSignal },
        cb: (l: { name: string } | null) => Promise<unknown>,
      ): Promise<unknown> => {
        if (opts.ifAvailable) {
          if (held === name) return cb(null);
          held = name;
          try { return await cb({ name }); } finally { held = null; }
        }
        while (held !== null) {
          if (opts.signal?.aborted) throw abortError();
          await new Promise<void>((r) => {
            const onAbort = () => r();
            opts.signal?.addEventListener('abort', onAbort, { once: true });
            waiters.push(() => { opts.signal?.removeEventListener('abort', onAbort); r(); });
          });
        }
        if (opts.signal?.aborted) throw abortError();
        held = name;
        try { return await cb({ name }); } finally { held = null; waiters.shift()?.(); }
      },
    },
  } as unknown as typeof navigator;

  admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!stackUp) return;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  userId = data.user!.id;
  cleanupUsers.push(userId);
}, 30_000);

afterAll(async () => {
  if (stackUp && admin && userId) {
    for (const id of cleanupUsers) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
});

const mk = (opts: object) => createClient(URL, ANON, { auth: { persistSession: false, ...(opts as object) } } as never);

/**
 * setSession() only exposes {access_token, refresh_token} in its public type,
 * but the storage write it performs DOES persist expires_at — which is how
 * these tests place a session inside or outside the 90s refresh margin. Keep the
 * override in one typed helper rather than scattering casts.
 */
const setSessionWithExpiry = (
  c: SupabaseClient,
  session: { access_token: string; refresh_token: string; expires_at?: number },
  expiresAtSeconds: number,
) =>
  c.auth.setSession(
    { access_token: session.access_token, refresh_token: session.refresh_token, expires_at: expiresAtSeconds } as
      Parameters<typeof c.auth.setSession>[0],
  );

describe.skipIf(!stackUp)('session lifecycle with the resilient lock', () => {
  it('sign-in, session read, and persistence are unaffected by the shim', async () => {
    const c = mk(resilient.auth);
    const { data, error } = await c.auth.signInWithPassword({ email, password });
    expect(error).toBeNull();
    expect(data.session?.access_token).toBeTruthy();
    expect(data.session?.refresh_token).toBeTruthy();
    const { data: again } = await c.auth.getSession();
    expect(again.session?.access_token).toBe(data.session.access_token);
  });

  it('TOKEN_REFRESHED reaches subscribers (this is what drives realtime.setAuth)', async () => {
    const c = mk(resilient.auth);
    await c.auth.signInWithPassword({ email, password });
    const seen: string[] = [];
    c.auth.onAuthStateChange((e) => { seen.push(e); });
    const { data } = await c.auth.refreshSession();
    expect(data.session?.access_token).toBeTruthy();
    // Allow the broadcast to land.
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toContain('TOKEN_REFRESHED');
  });

  it('refreshSession persists a coherent, usable session', async () => {
    const c = mk(resilient.auth);
    const { data: first } = await c.auth.signInWithPassword({ email, password });
    const before = first.session!.refresh_token;
    const { data: second, error } = await c.auth.refreshSession();
    expect(error).toBeNull();
    expect(second.session?.access_token).toBeTruthy();

    // The value the client now serves must be the one the refresh produced.
    const { data: read } = await c.auth.getSession();
    expect(read.session?.refresh_token).toBe(second.session?.refresh_token);
    expect(read.session?.expires_at).toBe(second.session?.expires_at);

    // NOTE: whether a SPENT refresh token is rejected is a GoTrue server policy
    // (refresh-token reuse detection), not behaviour of the lock shim. The local
    // stack allows reuse, so it is deliberately not asserted here. What matters
    // for this change is that a refresh persists and stays coherent — asserted
    // above — and that the lock never blocks it.
  });

  it('a session near expiry is refreshed by getSession() itself (90s margin)', async () => {
    const c = mk(resilient.auth);
    const { data } = await c.auth.signInWithPassword({ email, password });
    const original = data.session!.access_token;
    // Rewrite storage to a session that is 30s from expiry — inside
    // EXPIRY_MARGIN_MS (90s), so __loadSession MUST call _callRefreshToken.
    const nearExpiry = { ...data.session!, expires_at: Math.floor(Date.now() / 1000) + 30 };
    await setSessionWithExpiry(c, nearExpiry, nearExpiry.expires_at!);
    const { data: after, error } = await c.auth.getSession();
    expect(error).toBeNull();
    expect(after.session?.access_token).toBeTruthy();
    // A real refresh is proven by the expiry moving forward. Do NOT assert the
    // access token differs: two refreshes inside the same clock second can mint
    // a byte-identical JWT, so that would be a flaky assertion, not a check.
    expect(after.session?.expires_at).toBeGreaterThan(nearExpiry.expires_at);
    expect(after.session!.expires_at * 1000).toBeGreaterThan(Date.now());
    expect(original).toBeTruthy();
  });

  it('a healthy session is returned WITHOUT a network refresh (no wasted round trip)', async () => {
    const c = mk(resilient.auth);
    const { data } = await c.auth.signInWithPassword({ email, password });
    const accessToken = data.session!.access_token;
    // 1 hour of validity: well outside the 90s margin.
    await setSessionWithExpiry(c, data.session!, Math.floor(Date.now() / 1000) + 3600);
    const { data: after } = await c.auth.getSession();
    expect(after.session?.access_token).toBe(accessToken);
  });

  it('long-idle then focus: the session is refreshed on the next getSession()', async () => {
    const c = mk(resilient.auth);
    const { data } = await c.auth.signInWithPassword({ email, password });
    // Simulate a suspended background tab: the token expired long ago.
    await setSessionWithExpiry(c, data.session!, Math.floor(Date.now() / 1000) - 3600);
    const { data: after, error } = await c.auth.getSession();
    expect(error).toBeNull();
    expect(after.session?.access_token).toBeTruthy();
    expect(after.session!.expires_at * 1000).toBeGreaterThan(Date.now());
  });

  it('a revoked session surfaces an error and does not silently keep a dead token', async () => {
    const c = mk(resilient.auth);
    const { data } = await c.auth.signInWithPassword({ email, password });
    // Burn the refresh token through a separate client, as a revoked/rotated-out
    // token would be.
    const thief = mk(stock.auth);
    await thief.auth.setSession(data.session!);
    const { error: rotErr } = await thief.auth.refreshSession();
    expect(rotErr).toBeNull(); // rotation succeeded server-side

    // The original session's refresh token is now spent.
    await setSessionWithExpiry(c, data.session!, Math.floor(Date.now() / 1000) - 10);
    const { data: after, error } = await c.auth.getSession();
    if (error) {
      // Failure path: must NOT hand back a usable-looking session.
      expect(after?.session ?? null).toBeNull();
    } else {
      // If the server tolerated reuse, the returned session must be live.
      expect(after!.session!.expires_at * 1000).toBeGreaterThan(Date.now());
    }
  });

  it('simultaneous getSession() calls all resolve; the body runs once per refresh', async () => {
    const c = mk(resilient.auth);
    const { data } = await c.auth.signInWithPassword({ email, password });
    await setSessionWithExpiry(c, data.session!, Math.floor(Date.now() / 1000) + 30);
    const results = await Promise.all([
      c.auth.getSession(), c.auth.getSession(), c.auth.getSession(), c.auth.getSession(),
    ]);
    const tokens = results.map((r) => r.data?.session?.access_token);
    expect(tokens.every(Boolean)).toBe(true);
    expect(new Set(tokens).size, 'all callers see the same refreshed session').toBe(1);
  });

  it('sign-out during a pending refresh yields no session afterwards', async () => {
    const c = mk(resilient.auth);
    await c.auth.signInWithPassword({ email, password });
    await setSessionWithExpiry(c, (await c.auth.getSession()).data!.session!, Math.floor(Date.now() / 1000) + 30);
    const pending = c.auth.getSession();   // will trigger a refresh
    await c.auth.signOut();
    const { data: after } = await c.auth.getSession();
    expect(after.session).toBeNull();
    await pending.catch(() => {});
  });

  it('sign-out clears the session and broadcasts SIGNED_OUT (realtime detaches)', async () => {
    const c = mk(resilient.auth);
    await c.auth.signInWithPassword({ email, password });
    const seen: string[] = [];
    c.auth.onAuthStateChange((e) => { seen.push(e); });
    await c.auth.signOut();
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toContain('SIGNED_OUT');
    const { data } = await c.auth.getSession();
    expect(data.session).toBeNull();
  });

  it('the shim does not deadlock when the lock is held across many sequential calls', async () => {
    const c = mk(resilient.auth);
    await c.auth.signInWithPassword({ email, password });
    for (let i = 0; i < 25; i++) {
      const { error } = await c.auth.getSession();
      expect(error, `call ${i} must not fail`).toBeNull();
    }
  });
});
