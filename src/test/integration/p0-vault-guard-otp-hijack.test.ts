/**
 * Integration regression tests for migration 20260930000004
 * (P0: anon-readable vault secret + phone-OTP account pre-hijack).
 *
 *   A. _get_push_auth / _push_edge_url guarded by otp_service_only() —
 *      the 20260927000001 guard keyed on request.jwt.claim.role never
 *      matched on this stack (PostgREST does not set that GUC — the v2.24
 *      lesson), so it admitted EVERY anonymous REST caller. These tests
 *      assert the guard DECISION (otp_service_only is false for browser
 *      roles) so they cannot pass vacuously the way the old suite did
 *      when the local vault happened to be empty.
 *
 *   B. export_my_data — the same dead-GUC idiom failing closed: DPDP s.11
 *      export returned "Access denied" for every real user. Must now
 *      return an export payload for an authenticated caller and
 *      "Not signed in" for anon.
 *
 *   C. Phone-OTP pre-hijack — 20260930000009 superseded the INSERT-time
 *      trigger (verified: gotrue mints random passwords on EVERY admin
 *      creation, so a password-bearing INSERT is what a legitimate first
 *      OTP login looks like). Defense is now verify-time: otp-verify
 *      rotates the password + revokes all sessions on login. The UPDATE
 *      trigger (no email moves onto the domain) and the guard RPC's
 *      has_password signal remain asserted here.
 *
 * Talks to a REAL local Supabase DB. Skips loudly (ctx.skip) when no DB
 * is reachable — never a silent pass.  Run it first: npm run supabase:start
 */
import { describe, it, expect, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

let reachable = true;
try {
  await pool.query('select 1');
} catch {
  reachable = false;
}

const OTP_DOMAIN = '@otp.cafeboost.app';
const SEED_EMAIL = `919999000001${OTP_DOMAIN}`;
const SEED_USER_ID = '00000000-0000-4000-8000-00000000e4a1';

async function withRole(role: string, claims: Record<string, unknown> | null, fn: (c: import('pg').PoolClient) => Promise<void>) {
  const client = await pool.connect();
  try {
    await client.query(`set role ${role}`);
    if (claims) {
      await client.query('select set_config($1, $2, false)', [
        'request.jwt.claims',
        JSON.stringify(claims),
      ]);
    }
    await fn(client);
  } finally {
    await client.query("select set_config('request.jwt.claims', '', false)");
    await client.query('reset role');
    client.release();
  }
}

afterAll(async () => {
  // Remove any users this suite created (profiles cascade via handle_new_user).
  if (reachable) {
    await pool
      .query('delete from auth.users where id = $1 or email = $2', [SEED_USER_ID, SEED_EMAIL])
      .catch(() => undefined);
  }
  await pool.end();
});

describe('20260930000004 — vault guard (A)', () => {
  it('otp_service_only() refuses anon and authenticated, admits service_role and internal sessions', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');

    await withRole('anon', null, async (c) => {
      const r = await c.query('select public.otp_service_only() as allowed');
      expect(r.rows[0].allowed, 'anon must be refused — this is the guard that keeps the vault closed').toBe(false);
    });

    await withRole('authenticated', { role: 'authenticated', sub: SEED_USER_ID }, async (c) => {
      const r = await c.query('select public.otp_service_only() as allowed');
      expect(r.rows[0].allowed, 'authenticated must be refused').toBe(false);
    });

    await withRole('service_role', { role: 'service_role', sub: '00000000-0000-0000-0000-000000000001' }, async (c) => {
      const r = await c.query('select public.otp_service_only() as allowed');
      expect(r.rows[0].allowed, 'service_role must be admitted (push path intact)').toBe(true);
    });

    // Internal session (trigger/cron shape): no SET ROLE, no claims — the
    // production shape for pg_net push triggers.
    const internal = await pool.connect();
    try {
      const r = await internal.query('select public.otp_service_only() as allowed');
      expect(r.rows[0].allowed, 'internal (role=none) must be admitted').toBe(true);
    } finally {
      internal.release();
    }
  });

  it('_get_push_auth returns NULL (never a secret) for anon and authenticated', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');

    await withRole('anon', null, async (c) => {
      const r = await c.query('select public._get_push_auth() as k');
      expect(r.rows[0].k).toBeNull();
    });
    await withRole('authenticated', { role: 'authenticated', sub: SEED_USER_ID }, async (c) => {
      const r = await c.query('select public._get_push_auth() as k');
      expect(r.rows[0].k).toBeNull();
    });
  });

  it('_get_push_auth stays reachable for service_role (no regression to hard error)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await withRole('service_role', { role: 'service_role', sub: '00000000-0000-0000-0000-000000000001' }, async (c) => {
      const r = await c.query('select public._get_push_auth() is null as is_null');
      expect(typeof r.rows[0].is_null).toBe('boolean');
    });
  });

  it('_push_edge_url returns NULL for anon, resolves for internal sessions', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');

    await withRole('anon', null, async (c) => {
      const r = await c.query('select public._push_edge_url() as u');
      expect(r.rows[0].u).toBeNull();
    });

    const internal = await pool.connect();
    try {
      const r = await internal.query('select public._push_edge_url() as u');
      // Resolves to a URL or NULL when unconfigured — but must NOT throw and
      // must not be an in-band refusal of an internal caller.
      expect(['string', 'object']).toContain(typeof r.rows[0].u);
    } finally {
      internal.release();
    }
  });
});

describe('20260930000004 — DPDP export un-broken (B)', () => {
  it('export_my_data returns "Not signed in" for anon (was: dead-guard "Access denied")', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await withRole('anon', null, async (c) => {
      const r = await c.query('select public.export_my_data() as out');
      expect(r.rows[0].out).toEqual({ error: 'Not signed in' });
    });
  });

  it('export_my_data returns a real payload for an authenticated caller', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await withRole('authenticated', { role: 'authenticated', sub: SEED_USER_ID }, async (c) => {
      const r = await c.query('select public.export_my_data() as out');
      const out = r.rows[0].out as Record<string, unknown>;
      expect(out.error, 'must not be an in-band error anymore').toBeUndefined();
      expect(out.exported_at).toBeTruthy();
      expect(out.orders).toEqual([]);
      expect(out.loyalty).toEqual([]);
    });
  });
});

describe('20260930000009 — OTP pre-hijack, verify-time defense (C)', () => {
  it('INSERT of a gotrue-minted (password-bearing) OTP account is allowed — the INSERT trigger was dropped', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const c = await pool.connect();
    try {
      await c.query('begin');
      const threw: string | null = await c
        .query(
          `insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at)
           values ($1, $2, 'x', 'authenticated', 'authenticated', now())`,
          [SEED_USER_ID, SEED_EMAIL],
        )
        .then(() => null)
        .catch((e: Error) => e.message);
      await c.query('rollback');
      expect(threw, 'gotrue mints passwords on generateLink/createUser — INSERT must NOT be blocked (take-2 design)').toBeNull();
    } finally {
      c.release();
    }
  });

  it('password-only UPDATE on an account already on the domain is allowed (rotation works), email MOVE onto the domain stays blocked', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set session_replication_role = replica');
      await c.query(
        `insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at)
         values ($1, $2, 'old', 'authenticated', 'authenticated', now())
         on conflict (id) do update set encrypted_password = 'old'`,
        [SEED_USER_ID, SEED_EMAIL],
      );
      await c.query('set session_replication_role = origin');

      // Rotation (password-only write): must pass — this IS the defense.
      const rotated: string | null = await c
        .query('update auth.users set encrypted_password = $2 where id = $1', [SEED_USER_ID, 'rotated'])
        .then(() => null)
        .catch((e: Error) => e.message);
      expect(rotated, 'verify-time password rotation must be allowed').toBeNull();

      // Email move onto the domain: must stay blocked.
      const moved: string | null = await c
        .query('update auth.users set email = $2 where id = $1', [SEED_USER_ID, 'moved-in' + OTP_DOMAIN])
        .then(() => null)
        .catch((e: Error) => e.message);
      expect(moved, 'email change onto the OTP domain must still be rejected')
        .toMatch(/Password signups on this email domain are not allowed/);
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('trigger refuses a later email change onto the domain by a password account', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const c = await pool.connect();
    try {
      await c.query('begin');
      // Seed a password account OUTSIDE the domain (attacker signup shape).
      await c.query(
        `insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at)
         values ($1, $2, 'x', 'authenticated', 'authenticated', now())
         on conflict (id) do nothing`,
        [SEED_USER_ID, 'attacker-normal@example.com'],
      );
      const threw: string | null = await c
        .query('update auth.users set email = $2 where id = $1', [SEED_USER_ID, SEED_EMAIL])
        .then(() => null)
        .catch((e: Error) => e.message);
      await c.query('rollback');
      expect(threw, 'email change onto the OTP domain must be rejected').toMatch(/Password signups on this email domain are not allowed/);
    } finally {
      c.release();
    }
  });

  it('otp_assert_otp_owned_account: signals has_password (never refuses service callers), refuses browser roles', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');

    // Existing-seed simulation: create a password account on the domain with
    // triggers suppressed for this transaction only (session_replication_role
    // = replica) — the trigger now prevents this via every API path, but prod
    // may still hold seeds created before this migration.
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set session_replication_role = replica');
      await c.query(
        `insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at)
         values ($1, $2, 'x', 'authenticated', 'authenticated', now())
         on conflict (id) do update set encrypted_password = 'x'`,
        [SEED_USER_ID, SEED_EMAIL],
      );
      // Back to normal trigger behavior for the assertions below.
      await c.query('set session_replication_role = origin');

      // Same-connection assertions: the seed is only visible inside this
      // open transaction, so the role switches are LOCAL to it too.
      await c.query("select set_config('role', 'service_role', true)");
      const seeded = await c.query('select public.otp_assert_otp_owned_account($1) as r', [SEED_EMAIL]);
      const seededOut = seeded.rows[0].r as { ok?: boolean; has_password?: boolean; user_id?: string };
      expect(seededOut.ok, 'service callers are never refused — the signal drives rotation').toBe(true);
      expect(seededOut.has_password, 'a password-bearing account must be flagged').toBe(true);
      expect(seededOut.user_id, 'the user id is returned so otp-verify can rotate BEFORE the token is minted').toBe(SEED_USER_ID);

      const clean = await c.query('select public.otp_assert_otp_owned_account($1) as r', [
        '919999000002' + OTP_DOMAIN,
      ]);
      const cleanOut = clean.rows[0].r as { ok?: boolean; has_password?: boolean; user_id?: string };
      expect(cleanOut.ok).toBe(true);
      expect(cleanOut.has_password).toBe(false);
      expect(cleanOut.user_id ?? null).toBeNull();

      await c.query("select set_config('role', 'anon', true)");
      const refused = await c.query('select public.otp_assert_otp_owned_account($1) as r', [SEED_EMAIL]);
      expect((refused.rows[0].r as { error?: string }).error).toBe('forbidden');
    } finally {
      await c.query('rollback');
      c.release();
    }
  });
});
