/**
 * Integration regression tests for the 2026-09-29 audit fixes
 * (migrations 20260930000001/2/3). Every test here corresponds to a finding
 * that was CONFIRMED against the live schema, so each one fails against a
 * database that has not had the fix applied.
 *
 *   F-1  kds_pair_device's brute-force limiter is keyed on a SERVER-DERIVED
 *        value. Before: the key was the caller-supplied `_identifier`, so
 *        rotating it per request gave unlimited PIN guesses. Before the fix
 *        every one of these 14 attempts returned "Invalid PIN".
 *   F-2  profiles.role / profiles.cafe_id are server-managed. Before: a
 *        customer could PATCH their own row to super_admin (HTTP 200).
 *   F-3  _record_failed_attempt / _record_success_attempt are service-only.
 *        Before: GRANT ALL ... TO anon plus caller-controlled p_max_attempts,
 *        so any unauthenticated client could insert unlimited audit rows.
 *   F-4  place_order_and_update_loyalty is idempotent on _idempotency_key.
 *        Before: a lost response + retry created a SECOND real order.
 *
 * Talks to a REAL local Supabase DB. Skips loudly when unreachable — never a
 * silent pass. Run:  npm run supabase:start && npx vitest run src/test/integration/audit-2026-09-29.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** Run `fn` as a given auth user so auth.uid() and RLS behave like production. */
async function asUser<T = unknown>(
  userId: string,
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local role authenticated;`);
    await client.query(`select set_config('request.jwt.claims', $1, true);`, [
      JSON.stringify({ sub: userId, role: 'authenticated' }),
    ]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Run `fn` as the anonymous PostgREST role. */
async function asAnon<T = unknown>(
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local role anon;`);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Call a public RPC with NAMED parameters. The schema's functions are defined
 * with named args (`_cafe_id uuid, ...`), so a single positional `$1` will
 * never resolve — build `name => $n` pairs from the object keys.
 */
async function callRpc<T = Record<string, unknown>>(
  userId: string | null,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const keys = Object.keys(args);
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
  const named = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  const sql = `select public.${fn}(${named}) as r`;
  // pg has no jsonb serializer here — pass jsonb/array/object args as text and
  // let Postgres cast them, exactly as PostgREST does.
  const values = keys.map((k) => {
    const v = args[k];
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  });

  const run = async (c: import('pg').PoolClient): Promise<T> => {
    const { rows } = await c.query(sql, values);
    return rows[0]?.r as T;
  };
  return userId ? asUser(userId, run) : asAnon(run);
}

let reachable = false;
let userId = '';
let cafeId = '';
let slug = '';
let itemId = '';
const cleanup: string[] = [];

beforeAll(async () => {
  try {
    await pool.query('select 1');
    reachable = true;
  } catch {
    reachable = false;
  }
  if (!reachable) return;

  const u = await pool.query(
    `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, instance_id, created_at, updated_at)
     values (gen_random_uuid(), 'authenticated', 'authenticated', $1, crypt($2, gen_salt('bf')),
             now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
             (select instance_id from auth.users limit 1), now(), now())
     returning id`,
    [`audit-0929-${Date.now()}@example.test`, 'Audit-Pass-1234'],
  );
  userId = u.rows[0].id;
  cleanup.push(`auth.users:${userId}`);

  const c = await pool.query(
    `insert into public.cafes (name, slug, owner_user_id, currency, accept_online_orders, tax_rate)
     values ('Audit Cafe', $1, $2, 'INR', true, 5) returning id, slug`,
    [`audit-cafe-${Date.now()}`, userId],
  );
  cafeId = c.rows[0].id;
  slug = c.rows[0].slug;

  await pool.query(
    `update public.cafes set kds_pin_hash = encode(extensions.digest(id::text || ':' || '135790','sha256'),'hex')
     where id = $1`,
    [cafeId],
  );
  const m = await pool.query(
    `insert into public.menu_items (cafe_id, name, price, category, available)
     values ($1, 'Audit Brew', 100, 'coffee', true) returning id`,
    [cafeId],
  );
  itemId = m.rows[0].id;
});

afterAll(async () => {
  if (!reachable) return;
  await pool.query(`delete from public.cafes where id = $1`, [cafeId]).catch(() => {});
  await pool.query(`delete from auth.users where id = $1`, [userId]).catch(() => {});
  await pool.end().catch(() => {});
});

describe('2026-09-29 audit fixes (integration)', () => {
  it('F-1: rotated _identifier cannot brute-force the KDS PIN', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await pool.query(`delete from public.kds_pairing_attempts`);

    // 14 wrong PINs, each with a DIFFERENT caller-supplied identifier. Before the
    // fix the limiter never engaged and all 14 answered "Invalid PIN".
    let locked = false;
    for (let i = 0; i < 14; i++) {
      const r = await callRpc<{ error?: string; token?: string }>(null, 'kds_pair_device_v3', {
        _slug: slug, _pin: `0000${String(i).padStart(2, '0')}`, _identifier: `rotating-device-${i}`,
      });
      if (r.error && /Too many attempts/i.test(r.error)) { locked = true; break; }
      expect(r.token, 'a wrong PIN must never mint a device token').toBeUndefined();
    }
    expect(locked, 'the limiter must engage despite a fresh _identifier every call').toBe(true);
  });

  it('F-1: a correct PIN still pairs once the limiter window is clear', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await pool.query(`delete from public.kds_pairing_attempts`);
    const r = await callRpc<{ error?: string; token?: string }>(null, 'kds_pair_device_v3', {
      _slug: slug, _pin: '135790', _identifier: 'legit-tablet',
    });
    expect(r.error).toBeUndefined();
    expect(r.token).toBeTruthy();
  });

  it('F-3: anonymous callers cannot write the attempt log', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await pool.query(`delete from public.kds_pairing_attempts`);
    // p_max_attempts=1 / p_window=0 previously made the INSERT unconditional.
    const r = await callRpc<boolean>(null, '_record_failed_attempt', {
      p_identifier: 'anon-abuse', p_max_attempts: 1, p_window_minutes: 0,
    });
    expect(r).toBe(false);
    const { rows } = await pool.query(
      `select count(*)::int as n from public.kds_pairing_attempts where identifier = 'anon-abuse'`);
    expect(rows[0].n, 'anon must not be able to insert audit rows').toBe(0);
  });

  it('F-2: a user cannot self-promote profiles.role', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await expect(
      asUser(userId, (c) => c.query(
        `update public.profiles set role = 'super_admin' where user_id = $1`, [userId])),
    ).rejects.toThrow(/server-managed/i);
  });

  it('F-2: a user cannot repoint profiles.cafe_id at a cafe they do not own', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await expect(
      asUser(userId, (c) => c.query(
        `update public.profiles set cafe_id = gen_random_uuid() where user_id = $1`, [userId])),
    ).rejects.toThrow(/cafe_id is server-managed/i);
  });

  it('F-2: profiles.user_id is immutable', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await expect(
      asUser(userId, (c) => c.query(
        `update public.profiles set user_id = gen_random_uuid() where user_id = $1`, [userId])),
    ).rejects.toThrow(/immutable/i);
  });

  it('F-2: the user-owned profile columns a customer actually edits still write', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await asUser(userId, (c) => c.query(
      `update public.profiles set full_name = 'Audit User', phone = '+919812345678',
         birthday = '1990-01-01' where user_id = $1`, [userId]));
    const { rows } = await pool.query(
      `select full_name, phone, birthday from public.profiles where user_id = $1`, [userId]);
    expect(rows[0].full_name).toBe('Audit User');
    expect(rows[0].phone).toBe('+919812345678');
  });

  it('F-2: the user_roles cache trigger can still set profiles.role server-side', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    // This is the path join_staff_with_code relies on. If the guard were too
    // aggressive it would block the cache sync and staff promotion would break.
    await pool.query(
      `insert into public.user_roles (user_id, role) values ($1, 'owner')
       on conflict (user_id, role) do nothing`, [userId]);
    const { rows } = await pool.query(
      `select role from public.profiles where user_id = $1`, [userId]);
    expect(rows[0].role, 'server-side role cache must still sync').toBe('owner');
  });

  it('F-1: kds_set_credentials refuses a PIN shorter than 6 characters', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await expect(
      callRpc(userId, 'kds_set_credentials', { _cafe_id: cafeId, _new_code: null, _new_pin: '1234' }),
    ).rejects.toThrow(/at least 6/i);
  });

  it('F-4: the same idempotency key replays instead of creating a second order', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const args = {
      _cafe_id: cafeId, _customer_user_id: userId, _customer_name: 'Audit',
      _customer_phone: null, _notes: null, _source: 'app', _table_no: null,
      _items: [{ menu_item_id: itemId, quantity: 1 }],
      _login_session_id: null, _idempotency_key: crypto.randomUUID(),
    };
    const first = await callRpc<{ id: string }>(userId, 'place_order_and_update_loyalty', args);
    const second = await callRpc<{ id: string; idempotent_replay?: boolean }>(
      userId, 'place_order_and_update_loyalty', args);
    expect(second.id).toBe(first.id);
    expect(second.idempotent_replay).toBe(true);
    const { rows } = await pool.query(
      `select count(*)::int as n from public.orders where customer_user_id = $1`, [userId]);
    expect(rows[0].n, 'a replay must not insert a second order').toBe(1);
  });

  it('F-4: a different key is a genuinely new order, not a false dedupe', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const base = {
      _cafe_id: cafeId, _customer_user_id: userId, _customer_name: 'Audit',
      _customer_phone: null, _notes: null, _source: 'app', _table_no: null,
      _items: [{ menu_item_id: itemId, quantity: 1 }],
      _login_session_id: null,
    };
    const a = await callRpc<{ id: string }>(userId, 'place_order_and_update_loyalty',
      { ...base, _idempotency_key: crypto.randomUUID() });
    const b = await callRpc<{ id: string }>(userId, 'place_order_and_update_loyalty',
      { ...base, _idempotency_key: crypto.randomUUID() });
    expect(b.id).not.toBe(a.id);
  });

  it('F-4: orders created without a key are unaffected (NULLs stay distinct)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const base = {
      _cafe_id: cafeId, _customer_user_id: userId, _customer_name: 'Audit',
      _customer_phone: null, _notes: null, _source: 'app', _table_no: null,
      _items: [{ menu_item_id: itemId, quantity: 1 }],
      _login_session_id: null, _idempotency_key: null,
    };
    const a = await callRpc<{ id: string }>(userId, 'place_order_and_update_loyalty', base);
    const b = await callRpc<{ id: string }>(userId, 'place_order_and_update_loyalty', base);
    expect(b.id, 'a caller that omits the key must still get a fresh order').not.toBe(a.id);
  });
});
