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
import type { PoolClient, QueryResultRow } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

type Row = Record<string, unknown>;

/**
 * Run queries as a simulated PostgREST caller. Role + JWT claims are
 * set transaction-local inside an explicit BEGIN so they can never leak
 * to later tests reusing the same pooled connection.
 */
async function asCaller<T>(client: PoolClient, fn: () => Promise<T>): Promise<T> {
  await client.query('begin');
  try {
    const out = await fn();
    await client.query('rollback');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  }
}

async function setAuthenticated(client: PoolClient, uid: string | null) {
  await client.query("select set_config('role', 'authenticated', true)");
  await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await client.query(
    "select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'authenticated' })],
  );
}

async function setAnon(client: PoolClient) {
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
    requesterId = (customers[0] as Row).user_id as string;
    otherCustomerId = (customers[1] as Row)?.user_id as string;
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
      expect((rows[0] as Row).ok, `${role} can execute`).toBe(true);
    }
  });

  it('export_my_data rejects anon callers in-band, not by ACL crash', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const client = await pool.connect();
    try {
      const rows = await asCaller(client, async () => {
        await setAnon(client);
        const r = await client.query('select public.export_my_data() as r');
        return r.rows;
      });
      // 20260930000004: the old dead-GUC guard returned 'Access denied' for
      // EVERY caller (DPDP export silently broken). The auth.uid() refusal
      // for anon is now the only in-band error, and real callers get data.
      expect((rows[0] as { r: { error?: string } }).r.error).toBe('Not signed in');
    } finally {
      client.release();
    }
  });

  it('export_my_data returns only the caller’s own data', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!requesterId) return ctx.skip('no seeded customer with auth user');
    const client = await pool.connect();
    try {
      const result = await asCaller(client, async () => {
        await setAuthenticated(client, requesterId);
        const r = await client.query('select public.export_my_data() as r');
        const mine = await client.query<QueryResultRow>(
          'select id::text from public.orders where customer_user_id = $1', [requesterId],
        );
        return { export: (r.rows[0] as { r: Row }).r, mine: mine.rows as Row[] };
      });
      const r = result.export;
      expect(r.error).toBeUndefined();
      const profile = r.profile as { user_id: string } | null;
      expect(profile?.user_id).toBe(requesterId);
      // every order in the export must belong to the caller
      const mineIds = new Set(result.mine.map((m) => m.id as string));
      for (const o of (r.orders ?? []) as { id: string }[]) {
        expect(mineIds.has(o.id)).toBe(true);
      }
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
    expect((rows[0] as Row).rls).toBe(true);
  });

  it('customer can submit + read own request; others/anon see nothing; no submitting for others', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!requesterId) return ctx.skip('no seeded customer with auth user');

    const client = await pool.connect();
    try {
      // submit as requester (RLS WITH CHECK user_id = auth.uid())
      await client.query('begin');
      await setAuthenticated(client, requesterId);
      const { rows: ins } = await client.query(
        `insert into public.privacy_requests (user_id, request_type, customer_name, customer_phone)
         values ($1, 'grievance', 'DPDP Tester', $2) returning id`,
        [requesterId, PHONE],
      );
      const reqId = (ins[0] as Row).id as string;
      await client.query('commit');

      // requester reads own row; a different customer and anon see zero;
      // requester cannot submit a request for someone else.
      const checks = await asCaller(client, async () => {
        await setAuthenticated(client, requesterId);
        const own = await client.query('select id from public.privacy_requests');
        const ownVisible = (own.rows as Row[]).some((x) => x.id === reqId);

        let otherVisible: number | null = null;
        if (otherCustomerId) {
          await setAuthenticated(client, otherCustomerId);
          const otherView = await client.query('select id from public.privacy_requests');
          otherVisible = otherView.rows.length;
        }

        await setAnon(client);
        const anonView = await client.query('select id from public.privacy_requests');
        const anonVisible = anonView.rows.length;

        await setAuthenticated(client, requesterId);
        let hijack: string = 'inserted';
        try {
          await client.query(
            `insert into public.privacy_requests (user_id, request_type) values ($1, 'correction')`,
            [otherCustomerId],
          );
        } catch (e) {
          hijack = (e as Error).message;
        }
        return { ownVisible, otherVisible, anonVisible, hijack };
      });

      expect(checks.ownVisible).toBe(true);
      if (checks.otherVisible !== null) expect(checks.otherVisible).toBe(0);
      expect(checks.anonVisible).toBe(0);
      expect(checks.hijack).toMatch(/row-level security/i);
    } finally {
      client.release();
    }
  });
});
