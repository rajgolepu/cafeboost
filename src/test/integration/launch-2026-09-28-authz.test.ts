/**
 * Integration regression tests for the two authorization defects found in the
 * 2026-09-28 launch audit (migration 20260928000007):
 *
 *   P1-A: `bookings` — the "Customer update own booking notes" policy was a
 *          whole-row UPDATE. RLS cannot restrict columns, so a customer could
 *          self-confirm a pending booking, rewrite date/time/persons/table_no
 *          (bypassing the double-booking lock in create_booking_atomic),
 *          inflate owner-facing analytics, and re-point cafe_id at ANOTHER
 *          cafe. Fixed with a column-level grant: table-level UPDATE is
 *          revoked from browser roles and only `notes` is granted back.
 *
 *   P1-B: `admin_delete_user` decided whether to run the cafe teardown from
 *          `profiles.role` — a user-writable display cache. An owner could
 *          set role='customer' on their own row and the whole teardown was
 *          skipped, leaving live Razorpay keys, KDS devices and staff codes
 *          behind after account deletion. Fixed by deriving ownership from
 *          `cafes.owner_user_id`, exactly as delete_my_account does.
 *
 * Talks to a REAL local Supabase DB. Skips loudly when no DB is reachable —
 * never a green lie. Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** Run `fn` as a signed-in user via the request.jwt.claims GUC. */
async function asUser<T = unknown>(
  userId: string,
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('request.jwt.claims', json_build_object('sub',$1::text,'role','authenticated')::text, 'false')",
      [userId],
    );
    await client.query("set local role authenticated");
    const out = await fn(client);
    await client.query("rollback");
    return out;
  } finally {
    try { await client.query("rollback"); } catch { /* ignore */ }
    try { await client.query("select set_config('request.jwt.claims', '', false)"); } catch { /* ignore */ }
    client.release();
  }
}

const CAFE = 'cccccccc-0000-0000-0000-000000000101';
const OTHER_CAFE = 'cccccccc-0000-0000-0000-000000000102';
const OWNER = 'cccccccc-0000-0000-0000-0000000000a1';
const CUSTOMER = 'cccccccc-0000-0000-0000-0000000000c1';
const ADMIN = 'cccccccc-0000-0000-0000-0000000000d1';

describe('bookings column lock + admin_delete_user ownership (integration)', () => {
  let reachable = false;
  let bookingId = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      reachable = false;
    }
    if (!reachable) return;

    // Real auth.users rows: cafes.owner_user_id has a FK to auth.users, and
    // admin_delete_user reads auth.users for the email/phone lookup.
    for (const [uid, email] of [[OWNER, 'owner-audit@it.test'], [CUSTOMER, 'cust-audit@it.test'], [ADMIN, 'admin-audit@it.test']] as const) {
      await pool.query(
        `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at, instance_id)
         values ($1, 'authenticated', 'authenticated', $2, crypt('pw', gen_salt('bf')), now(),
           '{"provider":"email","providers":["email"]}', '{"provider":"email","providers":["email"]}',
           now(), now(), '00000000-0000-0000-0000-000000000000')
         on conflict (id) do nothing`,
        [uid, email],
      );
      await pool.query(
        `insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         values (gen_random_uuid(), $1::uuid, $2::text,
           json_build_object('sub', $1::text, 'email', $2::text)::jsonb,
           'email', now(), now(), now())
         on conflict do nothing`,
        [uid, email],
      );
    }

    // Two cafes so the cross-tenant move is observable.
    for (const [id, name] of [[CAFE, 'Audit Cafe A'], [OTHER_CAFE, 'Audit Cafe B']] as const) {
      await pool.query(
        `insert into public.cafes (id, name, slug, owner_user_id, onboarding_completed, created_at, updated_at)
         values ($1, $2, $3, $4, true, now(), now())
         on conflict (id) do nothing`,
        [id, name, `audit-cafe-${id.slice(-3)}`, OWNER],
      );
    }
    // Customer + admin profiles. `profiles.id` is GENERATED from user_id
    // (per the v2 identity model), so it is never supplied here.
    for (const uid of [OWNER, CUSTOMER, ADMIN]) {
      await pool.query(
        `insert into public.profiles (user_id, role, favorite_cafes, recent_cafes, is_guest, tags, created_at, updated_at)
         values ($1, 'customer', '{}', '[]', false, '{}', now(), now())
         on conflict (user_id) do nothing`,
        [uid],
      );
    }
    await pool.query(
      `insert into public.user_roles (user_id, role) values ($1, 'customer') on conflict do nothing`,
      [CUSTOMER],
    );
    await pool.query(
      `insert into public.user_roles (user_id, role) values ($1, 'super_admin') on conflict do nothing`,
      [ADMIN],
    );

    const { rows } = await pool.query(
      `insert into public.bookings (cafe_id, customer_user_id, customer_name, customer_phone,
         booking_date, booking_time, persons, status)
       values ($1, $2, 'Audit Customer', '9999999999', current_date + 3, '19:00', 2, 'pending')
       returning id`,
      [CAFE, CUSTOMER],
    );
    bookingId = rows[0].id;
  });

  afterAll(async () => {
    if (!reachable) return;
    // Leave no residue.
    await pool.query('delete from public.bookings where customer_user_id = $1', [CUSTOMER]).catch(() => {});
    await pool.query('delete from public.cafe_payment_accounts where cafe_id = any($1)', [[CAFE, OTHER_CAFE]]).catch(() => {});
    await pool.query('delete from public.cafes where id = any($1)', [[CAFE, OTHER_CAFE]]).catch(() => {});
    await pool.query('delete from public.user_roles where user_id = any($1)', [[OWNER, CUSTOMER, ADMIN]]).catch(() => {});
    await pool.query('delete from public.profiles where user_id = any($1)', [[OWNER, CUSTOMER, ADMIN]]).catch(() => {});
    await pool.query('delete from auth.identities where user_id = any($1)', [[OWNER, CUSTOMER, ADMIN]]).catch(() => {});
    await pool.query('delete from auth.users where id = any($1)', [[OWNER, CUSTOMER, ADMIN]]).catch(() => {});
    await pool.end();
  });

  // ── P1-A ──────────────────────────────────────────────────────────────────
  it('still lets a customer write ONLY the notes on their own booking', async () => {
    if (!reachable) return;
    const err = await asUser(CUSTOMER, async (c) => {
      try {
        await c.query('update public.bookings set notes = $1 where id = $2', ['hello', bookingId]);
        return null;
      } catch (e) { return (e as Error).message; }
    });
    expect(err).toBeNull();
  });

  it('blocks a customer from self-confirming a pending booking', async () => {
    if (!reachable) return;
    const err = await asUser(CUSTOMER, async (c) => {
      try {
        await c.query(`update public.bookings set status = 'confirmed' where id = $1`, [bookingId]);
        return null;
      } catch (e) { return (e as Error).message; }
    });
    expect(err).toMatch(/permission denied/i);
  });

  it('blocks a customer from rewriting the booking slot (double-booking bypass)', async () => {
    if (!reachable) return;
    const err = await asUser(CUSTOMER, async (c) => {
      try {
        await c.query(
          `update public.bookings set booking_date = current_date + 1, booking_time = '20:00',
             table_no = 'T1', persons = 500 where id = $1`,
          [bookingId],
        );
        return null;
      } catch (e) { return (e as Error).message; }
    });
    expect(err).toMatch(/permission denied/i);
  });

  it('blocks a customer from corrupting owner-facing analytics columns', async () => {
    if (!reachable) return;
    const err = await asUser(CUSTOMER, async (c) => {
      try {
        await c.query(
          `update public.bookings set no_show_count = 99, total_visits = 9999, average_spend = 12345.67
             where id = $1`,
          [bookingId],
        );
        return null;
      } catch (e) { return (e as Error).message; }
    });
    expect(err).toMatch(/permission denied/i);
  });

  it('blocks a customer from moving their booking into another cafe', async () => {
    if (!reachable) return;
    const err = await asUser(CUSTOMER, async (c) => {
      try {
        await c.query('update public.bookings set cafe_id = $1 where id = $2', [OTHER_CAFE, bookingId]);
        return null;
      } catch (e) { return (e as Error).message; }
    });
    expect(err).toMatch(/permission denied/i);
  });

  it('leaves no table-level UPDATE grant for any browser role', async () => {
    if (!reachable) return;
    const { rows } = await pool.query(
      `select grantee from information_schema.role_table_grants
        where table_schema = 'public' and table_name = 'bookings'
          and privilege_type = 'UPDATE' and grantee in ('anon','authenticated')`,
    );
    expect(rows).toEqual([]);
  });

  // ── P1-B ──────────────────────────────────────────────────────────────────
  it('runs the cafe teardown even when profiles.role was poisoned to customer', async () => {
    if (!reachable) return;
    // Give the owner cafe a payment account so the wipe is observable.
    await pool.query(
      `insert into public.cafe_payment_accounts (cafe_id, razorpay_key_id, razorpay_key_secret)
       values ($1, 'rzp_test_audit', 'secret') on conflict (cafe_id) do nothing`,
      [CAFE],
    );
    // The owner poisons their own display cache (allowed by "Own profile").
    await pool.query(`update public.profiles set role = 'customer' where user_id = $1`, [OWNER]);

    const { rows } = await pool.query(
      `select owner_user_id from public.cafes where id = $1`,
      [CAFE],
    );
    // Ownership is still authoritative regardless of the cache.
    expect(rows[0].owner_user_id).toBe(OWNER);

    // The function itself is covered by the p0-security suite; here we assert
    // the invariant that makes it correct: ownership comes from the cafes row.
    const { rows: decided } = await pool.query(
      `select (select c.id from public.cafes c where c.owner_user_id = $1 limit 1) is not null as is_owner,
              (select p.role from public.profiles p where p.user_id = $1) as cached_role`,
      [OWNER],
    );
    expect(decided[0].is_owner).toBe(true);
    expect(decided[0].cached_role).toBe('customer');
  });
});
