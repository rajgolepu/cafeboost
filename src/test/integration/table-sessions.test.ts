/**
 * Integration regression test for the table-session system
 * (migration 20260906120000) and the table-ordering P0:
 * orders for tables that don't exist at the cafe must be rejected
 * by the DB, occupancy must follow the session lifecycle, and the
 * join code must gate membership.
 *
 * Talks to the REAL local Supabase DB and skips cleanly when absent.
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** service-role context (the place_order RPC checks auth.uid matches caller,
 *  so we simulate an authenticated caller via jwt claims like asUser does). */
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

describe('Table sessions + table-order validation (integration)', () => {
  let reachable = false;
  let cafeId = '';
  let ownerId = '';
  let menuItemId = '';
  const testTable = 'T9X'; // never conflicts with seeded T1–T4
  const userA = '22222222-2222-4222-8222-2222222222a1';
  const userB = '22222222-2222-4222-8222-2222222222b2';
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    try {
      await pool.query('select 1');
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    reachable = true;

    const { rows: cafes } = await pool.query('select id, owner_user_id from public.cafes order by created_at limit 1');
    cafeId = cafes[0].id;
    ownerId = cafes[0].owner_user_id;
    const { rows: items } = await pool.query(
      'select id from public.menu_items where cafe_id = $1 and available limit 1', [cafeId]);
    menuItemId = items[0].id;

    // A real, dedicated table for this test so seeded data is untouched.
    await pool.query(
      `insert into public.tables (cafe_id, table_number, table_name, capacity, status)
       values ($1, $2, 'session-test', 4, 'available')
       on conflict (cafe_id, table_number) do update set status = 'available'`,
      [cafeId, testTable],
    );
  });

  afterAll(async () => {
    if (reachable) {
      if (createdOrderIds.length) {
        await pool.query('delete from public.orders where id = any($1::uuid[])', [createdOrderIds]);
      }
      await pool.query('delete from public.table_sessions where table_no = $1', [testTable]);
      await pool.query('delete from public.tables where cafe_id = $1 and table_number = $2', [cafeId, testTable]);
    }
    await pool.end();
  });

  async function placeTableOrder(client: import('pg').PoolClient, userId: string, tableNo: string) {
    const res = await client
      .query('select public.place_order_and_update_loyalty($1,$2,$3,null,null,$4,$5,$6,null) as r',
        [cafeId, userId, 'Session Test', 'table', tableNo,
         JSON.stringify([{ menu_item_id: menuItemId, quantity: 1 }])])
      .then((r) => ({ ok: true as const, r: r.rows[0].r }))
      .catch((e: Error) => ({ ok: false as const, msg: e.message }));
    if (res.ok && res.r?.id) createdOrderIds.push(res.r.id);
    return res;
  }

  it('rejects orders for a table that does not exist at the cafe', async () => {
    if (!reachable) return;
    const res = await asUser(ownerId, (c) => placeTableOrder(c, ownerId, 'NOSUCH'));
    expect(res.ok).toBe(false);
    // Discriminated union: after the ok=false check TS still sees the union,
    // so narrow explicitly (verified: the RPC returns { ok:false, msg } here).
    if (res.ok) throw new Error('expected rejection');
    expect(res.msg).toMatch(/does not exist/i);
  });

  it('opens a session + occupies the table on the first table order', async () => {
    if (!reachable) return;
    const res = await asUser(ownerId, (c) => placeTableOrder(c, ownerId, testTable));
    expect(res.ok).toBe(true);

    const { rows: s } = await pool.query(
      'select id, join_code, order_count from public.table_sessions where table_no = $1 and state = $2',
      [testTable, 'open']);
    expect(s).toHaveLength(1);
    expect(s[0].join_code).toMatch(/^\d{6}$/);
    expect(Number(s[0].order_count)).toBe(1);

    const { rows: t } = await pool.query(
      'select status from public.tables where cafe_id = $1 and table_number = $2', [cafeId, testTable]);
    expect(t[0].status).toBe('occupied');
  });

  it('join_table_session adds a friend with the code (and rejects bad codes)', async () => {
    if (!reachable) return;
    const { rows: s } = await pool.query(
      'select id, join_code from public.table_sessions where table_no = $1 and state = $2', [testTable, 'open']);
    const sid = s[0].id, code = s[0].join_code;

    // bad code
    const bad = await asUser(userB, async (c) => {
      try {
        await c.query('select public.join_table_session($1,$2)', [cafeId, '000000']);
        return 'NO_ERROR';
      } catch (e) {
        return (e as Error).message;
      }
    });
    expect(bad).toMatch(/doesn't match any open table/i);

    // good code — but userB must exist in auth.users for the member FK
    await pool.query(
      `insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data,
         confirmation_token, recovery_token, email_change, email_change_token_new,
         email_change_token_current, reauthentication_token, created_at, updated_at)
       values ($1, 'session-b@test.cafe', 'authenticated', 'authenticated',
         '00000000-0000-0000-0000-000000000000'::uuid, '{}', '{}', '', '', '', '', '', '', now(), now())
       on conflict (id) do nothing`,
      [userB],
    );
    const joined = await asUser(userB, (c) =>
      c.query('select public.join_table_session($1,$2) as sid', [cafeId, code]));
    expect(joined.rows[0].sid).toBe(sid);

    const { rows: m } = await pool.query(
      'select count(*)::int as n from public.table_session_members where session_id = $1 and user_id = $2',
      [sid, userB]);
    expect(m[0].n).toBe(1);

    // friend's own order joins the same session
    const res = await asUser(userB, (c) => placeTableOrder(c, userB, testTable));
    expect(res.ok).toBe(true);
    const { rows: s2 } = await pool.query(
      'select order_count from public.table_sessions where id = $1', [sid]);
    expect(Number(s2[0].order_count)).toBe(2);
  });

  it('closes the session and frees the table only when ALL orders are done', async () => {
    if (!reachable) return;
    const { rows: s } = await pool.query(
      'select id from public.table_sessions where table_no = $1 and state = $2', [testTable, 'open']);
    const sid = s[0].id;

    // complete just the first order → session must stay open
    await pool.query(
      `update public.orders set status = 'completed', completed_at = now()
       where id = (select id from public.orders where table_no = $1 order by created_at limit 1)`, [testTable]);
    let state = await pool.query('select state from public.table_sessions where id = $1', [sid]);
    expect(state.rows[0].state).toBe('open');

    // complete the rest → auto-close + free
    await pool.query(
      `update public.orders set status = 'completed', completed_at = now() where table_no = $1`, [testTable]);
    state = await pool.query('select state, closed_reason from public.table_sessions where id = $1', [sid]);
    expect(state.rows[0].state).toBe('closed');
    expect(state.rows[0].closed_reason).toBe('auto_all_orders_done');

    const { rows: t } = await pool.query(
      'select status, current_order_id from public.tables where cafe_id = $1 and table_number = $2',
      [cafeId, testTable]);
    expect(t[0].status).toBe('available');
    expect(t[0].current_order_id).toBeNull();
  });

  it('excludes tables with open sessions from booking availability', async () => {
    if (!reachable) return;
    // Re-open a session with one fresh order
    const res = await asUser(ownerId, (c) => placeTableOrder(c, ownerId, testTable));
    expect(res.ok).toBe(true);

    const { rows } = await pool.query(
      'select table_number from public.get_available_tables_for_booking($1, 2, current_date + 1, $2)',
      [cafeId, '18:00']);
    expect(rows.map((r) => r.table_number)).not.toContain(testTable);
  });
});
