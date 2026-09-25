/**
 * Database RPC sanity tests for the analytics function family.
 *
 * Catches migration drift where an RPC goes missing or its signature
 * breaks (the "owner analytics permanently blank" failure mode from the
 * 2026-09 audit). Talks to a REAL local Supabase DB over the Postgres
 * wire; skips loudly (ctx.skip) when no DB is reachable — never a
 * silent pass. (The previous version of this file used a supabase-js
 * client with a cross-realm AbortSignal whose connection always failed,
 * then early-returned from every test: green tests, zero assertions.)
 *
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** RPC name → required argument list (order-insensitive, names matter). */
const ANALYTICS_RPCS: Record<string, string[]> = {
  get_owner_analytics: ['_cafe_id', '_start', '_end'],
  get_payments_dashboard: ['_cafe_id', '_start', '_end'],
  refresh_cafe_analytics: [],
};

describe('Database RPC Tests', () => {
  let reachable = false;
  let testCafeId: string | null = null;
  let testOwnerId: string | null = null;

  beforeAll(async () => {
    try {
      await pool.query('SELECT 1');
      reachable = true;
      const { rows } = await pool.query<{ id: string; owner_user_id: string }>(
        'SELECT id, owner_user_id FROM public.cafes ORDER BY created_at LIMIT 1'
      );
      testCafeId = rows[0]?.id ?? null;
      testOwnerId = rows[0]?.owner_user_id ?? null;
    } catch {
      reachable = false;
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it('analytics RPCs exist with their documented signatures', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');

    for (const [fn, args] of Object.entries(ANALYTICS_RPCS)) {
      const { rows } = await pool.query<{ arguments: string }>(
        `SELECT pg_get_function_arguments(p.oid) AS arguments
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE p.proname = $1 AND n.nspname = 'public'`,
        [fn]
      );
      if (rows.length === 0) {
        throw new Error(
          `public.${fn} is missing — the owner analytics surfaces will 404. ` +
            'Check the v2 analytics migration.'
        );
      }
      for (const arg of args) {
        const present = rows.some((r) => r.arguments.includes(arg));
        if (!present) {
          throw new Error(
            `public.${fn} no longer takes ${arg} (found: ${rows
              .map((r) => r.arguments)
              .join(' | ')}) — callers in src/ will fail.`
          );
        }
      }
    }
  });

  it('get_owner_analytics authorises the cafe owner and returns the kpis shape', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!testCafeId || !testOwnerId)
      return ctx.skip('no cafes seeded — run supabase/seed.sql');

    // Impersonate the cafe's owner the way PostgREST does: authenticated
    // role + request.jwt.claims. This exercises the real authorisation
    // path (is_cafe_owner(auth.uid(), _cafe_id)), not a superuser bypass.
    // SET LOCAL only holds inside a transaction, so run on one client.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL role authenticated');
      // SET cannot be parameterised — inline the uuid after asserting shape.
      if (!/^[0-9a-f-]{36}$/i.test(testOwnerId)) throw new Error('bad owner id shape');
      await client.query(
        `SET LOCAL request.jwt.claims = '${JSON.stringify({ sub: testOwnerId })}'`
      );
      const { rows } = await client.query<{ result: string }>(
        `SELECT public.get_owner_analytics($1::uuid, '2026-05-01'::date, '2026-05-31'::date)::text AS result`,
        [testCafeId]
      );
      await client.query('ROLLBACK');

      const parsed = JSON.parse(rows[0].result);
      expect(parsed.kpis).toBeDefined();
      expect(parsed.kpis.orders).toBeDefined();
      expect(parsed.kpis.revenue).toBeDefined();
    } finally {
      client.release();
    }
  });
});
