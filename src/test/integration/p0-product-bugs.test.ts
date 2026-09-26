/**
 * Integration regression tests for the P0 product bugs fixed in
 * 20260901130000_fix_p0_product_bugs.sql (see docs/LAUNCH_READINESS.md B1–B4):
 *
 *   B1: every NEW cafe gets 4 default tables (trigger trg_seed_default_tables)
 *   B3: admin GMV/revenue metrics treat orders.total_amount as INR (no /100)
 *   B4: placing an order records a customer_visits row (1 per session)
 *
 * Talks to a REAL local Supabase DB (universal non-secret CLI default).
 * Skips loudly when no DB is reachable — never a green lie.
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** Run `fn` as a signed-in user via the request.jwt.claims GUC (see
 *  pairing-and-staff-join.test.ts for the origin of this pattern). */
async function asUser<T = unknown>(
  userId: string,
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(
      "select set_config('request.jwt.claims', json_build_object('sub',$1::text,'role','authenticated')::text, 'false')",
      [userId],
    );
    return await fn(client);
  } finally {
    try { await client.query("select set_config('request.jwt.claims', '', false)"); } catch { /* ignore */ }
    client.release();
  }
}

describe('P0 product bug regressions (integration)', () => {
  let reachable = false;
  const cafeId = 'cccccccc-0000-0000-0000-000000000003';
  const ownerId = 'aaaaaaaa-0000-0000-0000-0000000000aa';
  const customerId = 'bbbbbbbb-0000-0000-0000-0000000000bb';
  const menuItemId = 'dddddddd-0000-0000-0000-000000000004';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    // Fresh, isolated workspace for this run.
    await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.customer_visits where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.menu_items where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafes where id = $1', [cafeId]);
    await pool.query('delete from public.user_roles where user_id = any($1)', [[ownerId, customerId]]);
    await pool.query('delete from auth.users where id = any($1)', [[ownerId, customerId]]);
    await pool.query(
      "insert into auth.users (id, email, raw_user_meta_data) values ($1,'owner-p0@it.test','{}'),($2,'cust-p0@it.test','{}')",
      [ownerId, customerId],
    );
    await pool.query(
      // the auth.users insert trigger already grants 'customer'; only
      // super_admin is new, and ON CONFLICT keeps this idempotent anyway.
      "insert into public.user_roles (user_id, role) values ($1,'super_admin'),($2,'customer') on conflict (user_id, role) do nothing",
      [ownerId, customerId],
    );
  });

  afterAll(async () => {
    if (!reachable) return;
    // cafes delete cascades tables/menu_items/orders; visits/orders cleared above too.
    await pool.query('delete from public.cafes where id = $1', [cafeId]);
    await pool.query('delete from public.user_roles where user_id = any($1)', [[ownerId, customerId]]);
    await pool.query('delete from auth.users where id = any($1)', [[ownerId, customerId]]);
    await pool.end();
  });

  it('B1: a new cafe is seeded with 4 default tables (T1–T4)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows: [cafe] } = await pool.query(
      "insert into public.cafes (name, slug) values ('P0 Trigger Cafe','p0-trigger-'||gen_random_uuid()::text) returning id",
    );
    const { rows } = await pool.query(
      'select table_number, capacity from public.tables where cafe_id = $1 order by table_number',
      [cafe.id],
    );
    expect(rows.map((r) => r.table_number)).toEqual(['T1', 'T2', 'T3', 'T4']);
    expect(rows.every((r) => Number(r.capacity) > 0)).toBe(true);
    // Cleanup immediately (tables cascade with the cafe).
    await pool.query('delete from public.cafes where id = $1', [cafe.id]);
  });

  it('B3: get_platform_metrics reports GMV in INR, not paise (/100 regression tripwire)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    // Tripwire: the paise assumption must not reappear in either function
    // body. Strip SQL comments first so the check matches code, not prose.
    const { rows: fns } = await pool.query(
      `select proname, regexp_replace(prosrc, '--[^\n]*', '', 'g') as body from pg_proc
       where proname in ('get_platform_metrics','list_cafes_for_admin')`,
    );
    expect(fns).toHaveLength(2);
    for (const fn of fns) {
      expect(fn.body, `${fn.proname} must not divide by 100`).not.toMatch(/\/\s*100(\.0)?\b/);
    }

    // Behaviour: a ₹123.45 paid order must move GMV by exactly 123.45.
    await pool.query(
      `insert into public.cafes (id, name, slug, accept_online_orders)
       values ($1,'P0 Metrics Cafe','p0-metrics-'||gen_random_uuid()::text, true)`,
      [cafeId],
    );
    // Both snapshots + the insert run inside ONE repeatable-read
    // transaction: parallel test files share this database and insert paid
    // orders concurrently, which made the strict delta flake (the flake
    // blocked commits at random). The transaction hides concurrent
    // committed changes while still seeing our own insert.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await client.query('SET LOCAL role authenticated');
      await client.query(`SET LOCAL request.jwt.claims = '${JSON.stringify({ sub: ownerId })}'`);
      const before = await client.query("select (get_platform_metrics()->>'gmv_30d_inr')::numeric as gmv");
      await client.query('SET LOCAL role postgres');
      await client.query(
        `insert into public.orders (cafe_id, customer_user_id, customer_name, status, payment_status, subtotal, tax_amount, total_amount)
         values ($1,$2,'P0 Tester','completed','paid',123.45,0,123.45)`,
        [cafeId, customerId],
      );
      await client.query('SET LOCAL role authenticated');
      const after = await client.query("select (get_platform_metrics()->>'gmv_30d_inr')::numeric as gmv");
      await client.query('COMMIT');
      expect(Number(after.rows[0].gmv) - Number(before.rows[0].gmv)).toBeCloseTo(123.45, 2);
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
      client.release();
      throw e;
    }
    client.release();
  });

  it('B4: placing an order records one customer_visit per session', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await pool.query(
      `insert into public.menu_items (id, cafe_id, name, category, price, available)
       values ($1,$2,'P0 Latte','Test',100,true)`,
      [menuItemId, cafeId],
    );
    const items = JSON.stringify([{ menu_item_id: menuItemId, quantity: 1 }]);

    await asUser(customerId, (c) =>
      c.query("select place_order_and_update_loyalty($1,$2,'P0 Tester',null,null,'app',null,$3::jsonb,'sess-A')",
        [cafeId, customerId, items]));
    await asUser(customerId, (c) =>
      c.query("select place_order_and_update_loyalty($1,$2,'P0 Tester',null,null,'app',null,$3::jsonb,'sess-A')",
        [cafeId, customerId, items]));
    await asUser(customerId, (c) =>
      c.query("select place_order_and_update_loyalty($1,$2,'P0 Tester',null,null,'app',null,$3::jsonb,'sess-B')",
        [cafeId, customerId, items]));

    const { rows } = await pool.query(
      'select login_session_id from public.customer_visits where cafe_id = $1 and customer_id = $2 order by login_session_id',
      [cafeId, customerId],
    );
    // Two sessions, and the repeat order in sess-A did NOT duplicate the visit.
    expect(rows.map((r) => r.login_session_id)).toEqual(['sess-A', 'sess-B']);
  });
});
