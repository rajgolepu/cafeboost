/**
 * Integration regression tests for the DPDP groundwork shipped 2026-09-07:
 *   1. privacy_requests table — RLS isolation (self write/read only,
 *      super-admin manage, no cross-customer reads, anon sees nothing).
 *   2. export_my_data() — crash-safe ACL shape (P0 pattern: the bundled
 *      Postgres 17.6 segfaults on a role with NO proacl entry, so the
 *      function MUST be granted to anon+authenticated and reject
 *      in-body), caller-pinned export (only the caller's own rows),
 *      anon rejected in-band.
 *
 * Talks to a REAL local Supabase DB. Skips loudly when no DB is reachable.
 *
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** In-transaction simulate of a PostgREST caller (role + JWT claims).
 * MUST be called inside an explicit BEGIN…COMMIT/ROLLBACK so the
 * transaction-local settings can't leak to later tests on the same
 * pooled connection. */
async function asUser(client: any, uid: string | null) {
  await client.query("select set_config('role', 'authenticated', true)");
  await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await client.query(
    "select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'authenticated' })],
  );
}

async function asAnon(client: any) {
  await client.query("select set_config('role', 'anon', true)");
  await client.query("select set_config('request.jwt.claim.role', 'anon', true)");
  await client.query("select set_config('request.jwt.claims', '', true)");
}

describe('DPDP privacy groundwork (integration)', () => {
  let reachable = false;
  const PHONE = '+919799990001';

  let requesterId = '';
  let otherCustomerId = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    // Two existing customer profiles with real auth users (seeded).
    const { rows: customers } = await pool.query(
      `select user_id from public.profiles
       where role = 'customer' and user_id in (select id from auth.users)
       order by created_at limit 2`,
    );
    requesterId = customers[0]?.user_id ?? '';
    otherCustomerId = customers[1]?.user_id ?? '';
  });

  afterAll(async () => {
    if (!reachable) return;
    await pool.query('delete from public.privacy_requests where customer_phone = $1', [PHONE]);
    await pool.end();
  });

  // ── 1. export_my_data: crash-safe shape + caller pinning ─────────
  it('export_my_data has anon + authenticated execute (crash-safe shape)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    for (const role of ['anon', 'authenticated']) {
      const { rows } = await pool.query(
        `select has_function_privilege($1, 'public.export_my_data()', 'EXECUTE') as ok`,
        [role],
      );
      expect(rows[0].ok, `${role} can execute`).toBe(true);
    }
  });

  it('export_my_data rejects anon callers in-band, not by ACL crash', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await asAnon(client);
      const { rows } = await client.query('select public.export_my_data() as r');
      expect(rows[0].r.error).toBe('Access denied');
      await client.query('rollback');
    } finally {
      client.release();
    }
  });

  it('export_my_data returns only the caller’s own data', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!requesterId) return ctx.skip('no seeded customer with auth user');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await asUser(client, requesterId);
      const { rows } = await client.query('select public.export_my_data() as r');
      const r = rows[0].r;
      expect(r.error).toBeUndefined();
      expect(r.profile.user_id).toBe(requesterId);
      // every order in the export must belong to the caller
      const { rows: mine } = await client.query(
        'select id::text from public.orders where customer_user_id = $1', [requesterId],
      );
      const mineIds = new Set(mine.map((m: any) => m.id));
      for (const o of r.orders) expect(mineIds.has(o.id)).toBe(true);
      await client.query('rollback');
    } finally {
      client.release();
    }
  });

  // ── 2. privacy_requests RLS ──────────────────────────────────────
  it('RLS is enabled on privacy_requests', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows } = await pool.query(
      `select relrowsecurity as rls from pg_class where oid = 'public.privacy_requests'::regclass`,
    );
    expect(rows[0].rls).toBe(true);
  });

  it('customer can submit + read own request; others see nothing; anon sees nothing', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!requesterId) return ctx.skip('no seeded customer with auth user');

    // submit as requester (RLS WITH CHECK user_id = auth.uid())
    const c1 = await pool.connect();
    try {
      await c1.query('begin');
      await asUser(c1, requesterId);
      const { rows: ins } = await c1.query(
        `insert into public.privacy_requests (user_id, request_type, customer_name, customer_phone)
         values ($1, 'grievance', 'DPDP Tester', $2) returning id`,
        [requesterId, PHONE],
      );
      const reqId = ins[0].id;

      // requester reads own row
      const { rows: own } = await c1.query('select id from public.privacy_requests');
      expect(own.some((x: any) => x.id === reqId)).toBe(true);

      // a different customer sees zero rows
      if (otherCustomerId) {
        await asUser(c1, otherCustomerId);
        const { rows: otherView } = await c1.query('select id from public.privacy_requests');
        expect(otherView.length).toBe(0);
      }

      // anonymous sees zero rows
      await asAnon(c1);
      const { rows: anonView } = await c1.query('select id from public.privacy_requests');
      expect(anonView.length).toBe(0);

      // requester cannot submit FOR someone else
      await asUser(c1, requesterId);
      const hijack = await c1.query(
        `insert into public.privacy_requests (user_id, request_type)
         values ($1, 'correction')`,
        [otherCustomerId],
      ).then(() => 'inserted').catch((e: any) => e.message);
      expect(hijack).toMatch(/row-level security/i);
      await c1.query('rollback');
    } finally {
      c1.release();
    }
  });
});
