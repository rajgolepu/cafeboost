/**
 * Integration regression test for the two flows the Aug-2-2026 review
 * incorrectly flagged as "broken / a pilot cafe cannot run a shift":
 *   - KDS device pairing  (kds_pair_device_v3)
 *   - Staff join via invite code (join_staff_with_code)
 *
 * It talks to a REAL local Supabase DB (postgres://postgres:postgres@127.0.0.1:54322).
 * That URL is the universal non-secret Supabase CLI default, so it is safe to
 * keep in-repo. The test SKIPS (does not silently "pass") when no DB is
 * reachable, and makes HARD assertions when one is.
 *
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/**
 * Run `fn` as a signed-in user. Supabase exposes the caller via the
 * `request.jwt.claims` GUC; we set it session-scoped on a dedicated client so
 * the SECURITY DEFINER RPCs (which read auth.uid()) see the right identity.
 */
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

describe('KDS pairing + staff join (integration)', () => {
  let reachable = false;
  let cafeId: string;
  let ownerId: string;
  let staffId: string;

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      // No local DB — skip loudly so the signal is honest, never a green lie.
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }

    // Fresh isolated workspace for this test run.
    ownerId = 'aaaaaaaa-0000-0000-0000-000000000001';
    staffId = 'bbbbbbbb-0000-0000-0000-000000000002';
    await pool.query('delete from public.cafe_staff where user_id = $1', [staffId]);
    // Clear the join-limiter's attempt rows for our fixed test user ids —
    // repeated suite runs accumulate failed joins and trip the 15-min
    // lockout, which is the PRODUCT working as designed (bad-code test
    // writes an attempt row on every run).
    await pool.query("delete from public.kds_pairing_attempts where identifier = 'staff:' || $1", [staffId]);
    await pool.query('delete from auth.users where id = any($1)', [[ownerId, staffId]]);
    await pool.query(
      "insert into auth.users (id, email, raw_user_meta_data) values ($1,'owner@it.test','{}'),($2,'staff@it.test','{}')",
      [ownerId, staffId],
    );
    const c = await pool.query(
      "insert into public.cafes (name, slug) values ('IT Cafe','it-cafe-'||gen_random_uuid()::text) returning id",
    );
    cafeId = c.rows[0].id;
  });

  afterAll(async () => {
    if (cafeId) {
      await pool.query('delete from public.kds_devices where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff_codes where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafes where id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff where user_id = $1', [staffId]);
      await pool.query('delete from auth.users where id = any($1)', [[ownerId, staffId]]);
    }
    await pool.end();
  });

  it('BUG-5: KDS device pairs with a one-time code and returns a token', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const code = 'PAIR01';
    await pool.query(
      'update public.cafes set kds_pairing_code = $1, kds_pairing_code_set_at = now() where id = $2',
      [code, cafeId],
    );

    const res = await pool.query(
      'select public.kds_pair_device_v3(_code := $1, _identifier := $2) as out',
      [code, 'it-pair-' + Date.now()],
    );
    const out = res.rows[0].out;
    expect(out.token).toMatch(/^[0-9a-f]{16,}$/);
    expect(out.device_id).toBeTruthy();

    // Code is single-use: pairing clears it.
    const cleared = await pool.query(
      'select kds_pairing_code from public.cafes where id = $1',
      [cafeId],
    );
    expect(cleared.rows[0].kds_pairing_code).toBeNull();
  });

  it('BUG-5: pairing with a bogus code is rejected', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    // User-input failures return in-band {"error": ...} (2026-09 fix) so the
    // attempt log commits — the brute-force limiter actually locks now.
    const out = await pool.query(
      'select public.kds_pair_device_v3(_code := $1, _identifier := $2) as out',
      ['NOPE99', 'it-pair-bad-' + Date.now()],
    );
    expect((out.rows[0].out as { error?: string }).error).toMatch(/Invalid pairing code/i);
    // The failed attempt must PERSIST (the old RAISE rolled it back — the
    // limiter was dead code).
    const logged = await pool.query(
      "select count(*)::int as n from public.kds_pairing_attempts where identifier like 'it-pair-bad-%' and success = false",
    );
    expect(logged.rows[0].n).toBeGreaterThan(0);
  });

  it('BUG-6: staff joins via invite code and lands as active', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const invite = 'JOIN01';
    await pool.query(
      `insert into public.cafe_staff_codes (cafe_id, code, role, active, max_uses, token, created_by)
       values ($1,$2,'cashier',true,1,$3,$4)
       on conflict (code) do nothing`,
      [cafeId, invite, 'tok-' + invite, ownerId],
    );

    const out = await asUser(staffId, async (client) => {
      const r = await client.query(
        'select public.join_staff_with_code(_code := $1, _full_name := $2) as out',
        [invite, 'IT Tester'],
      );
      return r.rows[0].out;
    });
    expect(out.role).toBe('cashier');
    expect(out.status).toBe('active');
    expect(out.cafe_id).toBe(cafeId);

    const row = await pool.query(
      'select role, status from public.cafe_staff where cafe_id = $1 and user_id = $2',
      [cafeId, staffId],
    );
    expect(row.rows[0].role).toBe('cashier');
    expect(row.rows[0].status).toBe('active');
  });

  it('BUG-6: joining with an invalid code is rejected', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    // A signed-in user attempting a bad code must get the invite error (not "Not signed in").
    const out = await asUser(staffId, async (client) => {
      const r = await client.query('select public.join_staff_with_code(_code := $1) as out', ['BAD99']);
      return r.rows[0].out;
    });
    expect((out as { error?: string }).error).toMatch(/Invalid or expired invite/i);
  });
});
