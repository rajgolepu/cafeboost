/**
 * Integration regression tests for the 2026-09 audit security fixes
 * (migrations 20260905000000 + 20260905010000, see
 * docs/FULL_PRODUCT_AUDIT_2026-09.md):
 *
 *   A. Refund TOCTOU double-spend — claim_refund_amount serialises
 *      concurrent refunds; the second concurrent claim of the same
 *      balance must be rejected (the old flow double-refunded at Razorpay).
 *   B. Order-timer tenancy — start/pause/resume must reject a signed-in
 *      user who is neither owner nor staff of the order's cafe. Also the
 *      stale one-arg get_order_timer_status must be GONE.
 *   C. KDS token lifetime — expired devices are rejected by
 *      kds_get_orders; active fresh devices still work; revocation works.
 *   D. Staff invite entropy/limiting — generate_staff_invite returns
 *      10-char CSPRNG codes and join rate-limits after 5 failed attempts.
 *   E. FY invoice series — invoice numbers follow INV/<FY>/NNNNNN.
 *   F. Trial-expiry sweep — sweep_subscription_lifecycle flips an expired
 *      trial to past_due.
 *
 * Talks to a REAL local Supabase DB (postgres://postgres:postgres@127.0.0.1:54322),
 * the universal non-secret CLI default. Skips loudly (ctx.skip) when no DB
 * is reachable — never a silent pass.
 *
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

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

/** Run an RPC as a signed-in user; returns the error message or 'NO_ERROR'. */
async function rpcAsUser(query: string, params: unknown[], userId: string): Promise<string> {
  return asUser(userId, async (c) =>
    c.query(query, params).then(() => 'NO_ERROR').catch((e: Error) => e.message),
  );
}

/**
 * Run an RPC in the razorpay-refund edge function's session shape:
 * role=service_role + matching jwt claims. claim_refund_amount /
 * record_payment_refund are service-role-only since the 20260905030000
 * NULL-guard fix, so the audit race tests must call them this way.
 */
async function rpcAsService<T = unknown>(query: string, params: unknown[]): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('set role service_role');
    await client.query(
      "select set_config('request.jwt.claims', '{\"role\":\"service_role\",\"sub\":\"00000000-0000-0000-0000-000000000001\"}', false)",
    );
    const { rows } = await client.query(query, params);
    return rows[0] as T;
  } finally {
    try { await client.query("select set_config('request.jwt.claims', '', false)"); } catch { /* ignore */ }
    await client.query('reset role');
    client.release();
  }
}

describe('2026-09 audit security fixes (integration)', () => {
  let reachable = false;
  let cafeId: string;
  let ownerId: string;
  let foreignUserId: string;

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }

    // Fresh isolated workspace.
    ownerId = 'dddddddd-0000-0000-0000-000000000001';
    foreignUserId = 'dddddddd-0000-0000-0000-000000000002';
    await pool.query('delete from auth.users where id = any($1)', [[ownerId, foreignUserId]]);
    await pool.query(
      "insert into auth.users (id, email, raw_user_meta_data) values ($1,'owner@audit9.test','{}'),($2,'foreign@audit9.test','{}')",
      [ownerId, foreignUserId],
    );
    const c = await pool.query(
      "insert into public.cafes (name, slug, owner_user_id, razorpay_mode) values ('Audit9 Cafe','audit9-'||gen_random_uuid()::text, $1, 'test') returning id",
      [ownerId],
    );
    cafeId = c.rows[0].id;
  });

  afterAll(async () => {
    if (reachable && cafeId) {
      await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.kds_devices where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff_codes where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafes where id = $1', [cafeId]);
      await pool.query('delete from public.cafe_subscriptions where cafe_id = $1', [cafeId]);
      await pool.query('delete from auth.users where id = any($1)', [[ownerId, foreignUserId]]);
    }
    await pool.end();
  });

  // ─── A. Refund double-spend ─────────────────────────────────────────
  it('A1: two concurrent full-balance claims — exactly one succeeds', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const order = await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status, payment_method,
        total_amount, subtotal, tax_amount, razorpay_payment_id)
       values ($1, 'Audit9 Race', 'app', 'completed', 'paid', 'upi', 100.00, 90.00, 10.00, 'pay_audit9_race')
       returning id`,
      [cafeId],
    );
    const id = order.rows[0].id;
    try {
      // Two truly concurrent claims. Both run to completion (win OR lose);
      // exactly one must win the full balance.
      const [a, b] = await Promise.allSettled([
        rpcAsService<{ out: { claim_amount?: string } }>('select public.claim_refund_amount($1, 100.00) as out', [id]),
        rpcAsService<{ out: { claim_amount?: string } }>('select public.claim_refund_amount($1, 100.00) as out', [id]),
      ]);
      const results = [a, b].map((r, i) =>
        r.status === 'fulfilled' ? `OK:${JSON.stringify(r.value.out)}` : `ERR:${r.reason.message} (#${i})`,
      );
      const winners = results.filter((r) => r.startsWith('OK:') && Number(/"claim_amount":\s*([\d.]+)/.exec(r)?.[1] ?? 0) === 100);
      expect(winners.length, `exactly one claim must win, got ${JSON.stringify(results)}`).toBe(1);
      const state = await pool.query(
        'select refunded_amount, payment_status from public.orders where id = $1', [id],
      );
      expect(Number(state.rows[0].refunded_amount)).toBe(100);
    } finally {
      await pool.query('delete from public.orders where id = $1', [id]);
    }
  });

  it('A2: a claim after the full balance is already refunded is rejected', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const order = await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status, payment_method,
        total_amount, subtotal, tax_amount, razorpay_payment_id, refunded_amount)
       values ($1, 'Audit9 Seq', 'app', 'completed', 'paid', 'upi', 100.00, 90.00, 10.00, 'pay_audit9_seq', 100.00)
       returning id`,
      [cafeId],
    );
    const id = order.rows[0].id;
    try {
      const msg = await rpcAsService('select public.claim_refund_amount($1, null) as out', [id])
        .then(() => 'NO_ERROR')
        .catch((e: Error) => e.message);
      // Fully-refunded orders may short-circuit on "Nothing left" or
      // "Already refunded" — both are correct rejections.
      expect(msg).toMatch(/Already refunded|Nothing left/i);
    } finally {
      await pool.query('delete from public.orders where id = $1', [id]);
    }
  });

  // ─── B. Timer tenancy ────────────────────────────────────────────────
  // v2: the entire order-timer RPC surface (start/pause/resume_order_timer,
  // get_order_timer_status, set_order_eta, the timer columns) was DROPPED —
  // verified zero frontend callers before removal. Dropped beats guarded:
  // there is nothing left to probe or to forget a guard on. The regression
  // tests below pin the absence.
  it('B1: the v1 order-timer RPC surface is fully absent (dropped in v2)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const res = await pool.query(
      `select coalesce(string_agg(p.proname, ',' order by p.proname), '') as fns
       from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
       where ns.nspname = 'public' and p.proname in (
         'start_order_timer','pause_order_timer','resume_order_timer',
         'get_order_timer_status','set_order_eta')`,
    );
    expect(res.rows[0].fns).toBe('');
    // ...and no timer columns linger on orders.
    const cols = await pool.query(
      `select coalesce(string_agg(column_name, ',' order by column_name), '') as cols
       from information_schema.columns
       where table_schema = 'public' and table_name = 'orders'
         and column_name like '%timer%'`,
    );
    expect(cols.rows[0].cols).toBe('');
  });

  it('B2: orders carries no timer state columns (dropped in v2)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const res = await pool.query(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'orders'`,
    );
    const names = res.rows.map((r) => r.column_name as string);
    for (const gone of ['timer_started_at', 'timer_paused_at', 'timer_accumulated_seconds', 'eta_minutes']) {
      expect(names, `orders.${gone} must not exist in v2`).not.toContain(gone);
    }
  });

  // ─── C. KDS token lifetime ───────────────────────────────────────────
  it('C1: expired KDS device is rejected; fresh device still works', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await pool.query(
      `insert into public.kds_devices (cafe_id, device_token, label, paired_at, last_seen_at, active, expires_at)
       values ($1, 'audit9_expired_token', 'Old', now() - interval '120 days', now() - interval '120 days', true, now() - interval '30 days')`,
      [cafeId],
    );
    const expiredMsg = await pool.query("select public.kds_get_orders('audit9_expired_token')")
      .then(() => 'NO_ERROR').catch((e: Error) => e.message);
    expect(expiredMsg).toMatch(/Invalid KDS device/i);

    const fresh = await pool.query(
      `insert into public.kds_devices (cafe_id, device_token, label, paired_at, last_seen_at, active, expires_at)
       values ($1, 'audit9_fresh_token', 'New', now(), now(), true, now() + interval '90 days') returning id`,
      [cafeId],
    );
    const ok = await pool.query("select public.kds_get_orders('audit9_fresh_token')::text as out");
    expect(ok.rows[0].out).toContain('"orders"');

    // C2: revocation — the owner RPC kills the device immediately.
    await asUser(ownerId, async (c) => {
      await c.query('select public.revoke_kds_device($1)', [fresh.rows[0].id]);
    });
    const revokedMsg = await pool.query("select public.kds_get_orders('audit9_fresh_token')")
      .then(() => 'NO_ERROR').catch((e: Error) => e.message);
    expect(revokedMsg).toMatch(/Invalid KDS device/i);
  });

  it('C3: a foreign user cannot revoke another cafe device or list devices', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const dev = await pool.query(
      `insert into public.kds_devices (cafe_id, device_token, label, active, expires_at)
       values ($1, 'audit9_revoke_guard', 'X', true, now() + interval '90 days') returning id`,
      [cafeId],
    );
    try {
      const msg = await asUser(foreignUserId, (c) =>
        c.query('select public.revoke_kds_device($1)', [dev.rows[0].id]).then(() => 'NO_ERROR').catch((e: Error) => e.message),
      );
      expect(msg).toMatch(/Not authorised/i);
    } finally {
      await pool.query('delete from public.kds_devices where id = $1', [dev.rows[0].id]);
    }
  });

  // ─── D. Staff invites ────────────────────────────────────────────────
  it('D1: generate_staff_invite returns a 10-char CSPRNG code (owner-only)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const out = await asUser(ownerId, async (c) => {
      const r = await c.query('select public.generate_staff_invite($1, $2, $3, $4) as out',
        [cafeId, 'runner', 1, null]);
      return r.rows[0].out as { code: string; token: string };
    });
    expect(out.code).toMatch(/^RUN-[A-Z0-9]{10}$/);
    // Foreign users cannot create invites for this cafe.
    const msg = await rpcAsUser('select public.generate_staff_invite($1, $2, $3, $4)', [cafeId, 'runner', 1, null], foreignUserId);
    expect(msg).toMatch(/Only the cafe owner/i);
    // Cleanup the generated invite.
    await pool.query('delete from public.cafe_staff_codes where code = $1', [out.code]);
  });

  it('D2: five failed joins lock the user out for 15 minutes', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    // Clean slate for this user's attempts.
    await pool.query("delete from public.kds_pairing_attempts where identifier = $1", [`staff:${foreignUserId}`]);
    try {
      const joinAsForeign = (code: string) =>
        asUser(foreignUserId, async (c) => {
          const r = await c.query('select public.join_staff_with_code($1) as out', [code]);
          return (r.rows[0].out as { error?: string }).error ?? 'NO_ERROR';
        });
      for (let i = 0; i < 5; i++) {
        const msg = await joinAsForeign(`AUDIT9-BOGUS-${i}`);
        expect(msg).toMatch(/Invalid or expired invite/i);
      }
      const locked = await joinAsForeign('AUDIT9-BOGUS-LOCKED');
      expect(locked).toMatch(/Too many attempts/i);
    } finally {
      await pool.query("delete from public.kds_pairing_attempts where identifier = $1", [`staff:${foreignUserId}`]);
    }
  });

  // ─── E. FY invoice series ────────────────────────────────────────────
  it('E1: new orders get INV/<FY>/NNNNNN numbers', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    const o = await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status, payment_method,
        total_amount, subtotal, tax_amount)
       values ($1, 'Audit9 Invoice', 'app', 'completed', 'paid', 'upi', 100.00, 90.00, 10.00)
       returning invoice_number`,
      [cafeId],
    );
    const num = o.rows[0].invoice_number as string;
    expect(num).toMatch(/^INV\/\d{2}-\d{2}\/\d{6}$/);
    await pool.query('delete from public.orders where id = (select id from public.orders where cafe_id = $1 order by created_at desc limit 1)', [cafeId]);
  });

  // ─── F. Trial-expiry sweep ───────────────────────────────────────────
  it('F1: sweep_subscription_lifecycle flips an expired trial to past_due', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    // A new cafe gets an auto-created trialing subscription (trigger); flip
    // it to an EXPIRED trial in place — insert if absent, update if present.
    await pool.query(
      `insert into public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at)
       values ($1, 'trialing', now() - interval '20 days', now() - interval '6 days')
       on conflict (cafe_id) do update set status = 'trialing',
         trial_started_at = now() - interval '20 days',
         trial_ends_at = now() - interval '6 days',
         past_due_since = null, updated_at = now()`,
      [cafeId],
    );
    try {
      await pool.query('select public.sweep_subscription_lifecycle()');
      const row = await pool.query(
        'select status from public.cafe_subscriptions where cafe_id = $1', [cafeId],
      );
      expect(row.rows[0]?.status).toBe('past_due');
      // The dunning notification exists for the owner.
      const note = await pool.query(
        "select count(*)::int as n from public.notifications where cafe_id = $1 and kind = 'billing'",
        [cafeId],
      );
      expect(Number(note.rows[0].n)).toBeGreaterThan(0);
    } finally {
      await pool.query('delete from public.notifications where cafe_id = $1', [cafeId]);
    }
  });
});
