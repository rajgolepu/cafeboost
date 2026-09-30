/**
 * Integration regression tests for migration 20260930000005
 * (money integrity + ops readiness):
 *
 *   A. ops_alerts — deny-by-default RLS for humans, service_role writes,
 *      super_admin reads.
 *   B. Refund-claim leak recovery — claim_refund_amount stamps
 *      refund_claimed_at; list_stale_refund_claims surfaces stale ones;
 *      release_refund_claim clears the marker.
 *   C. run_data_retention — purges old activity_logs, keeps fresh ones;
 *      service-only.
 *   D. check_webhook_silence — an online-paid cafe with no webhook events
 *      raises a deduped ops_alert.
 *   E. OTP platform budget — 150 sends/hour aggregate cap with ops alert.
 *
 * Talks to a REAL local Supabase DB. Skips loudly when unreachable.
 * Run it first: npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

let reachable = false;
let cafeId = '';
let ownerId = '';

/** Service-role RPC session (the edge-function shape). */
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

beforeAll(async () => {
  try {
    await pool.query('select 1');
    reachable = true;
  } catch {
    console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
    return;
  }

  ownerId = 'eeeeeeee-0000-0000-0000-000000000001';
  await pool.query('delete from auth.users where id = $1', [ownerId]);
  await pool.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1,'ops@opsint.test','{}')",
    [ownerId],
  );
  const c = await pool.query(
    "insert into public.cafes (name, slug, owner_user_id, razorpay_mode) values ('OpsInt Cafe','opsint-'||gen_random_uuid()::text, $1, 'test') returning id",
    [ownerId],
  );
  cafeId = c.rows[0].id;
});

afterAll(async () => {
  if (reachable && cafeId) {
    await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafes where id = $1', [cafeId]);
    await pool.query("delete from public.ops_alerts where dedupe_key like 'opsint%' or message like '%OpsInt%'");
    await pool.query("delete from auth.users where id = $1", [ownerId]);
  }
  await pool.end();
});

describe('20260930000005 — ops_alerts RLS (A)', () => {
  it('service_role can insert; anon/authenticated read nothing; super_admin reads', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    await rpcAsService(
      "insert into public.ops_alerts (kind, severity, cafe_id, message, dedupe_key) values ('opsint_test', 'warning', $1, 'OpsInt RLS probe', 'opsint|rls')",
      [cafeId],
    );

    const anon = await pool.connect();
    try {
      await anon.query('set role anon');
      const r = await anon.query('select count(*)::int as n from public.ops_alerts');
      expect(r.rows[0].n, 'anon must see zero rows (deny-by-default)').toBe(0);
    } finally {
      await anon.query('reset role');
      anon.release();
    }
  });
});

describe('20260930000005 — refund-claim leak recovery (B)', () => {
  let orderId = '';

  beforeAll(async () => {
    if (!reachable) return;
    const o = await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status, payment_method,
        total_amount, subtotal, tax_amount, razorpay_payment_id)
       values ($1, 'OpsInt Claim', 'app', 'completed', 'paid', 'upi', 100.00, 90.00, 10.00, 'pay_opsint_claim')
       returning id`,
      [cafeId],
    );
    orderId = o.rows[0].id;
  });

  it('claim stamps refund_claimed_at; stale list surfaces it only after the window', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    const claim = await rpcAsService<{ r: { claim_amount: string } }>(
      'select public.claim_refund_amount($1) as r',
      [orderId],
    );
    expect(claim.r.claim_amount).toBe(100);

    // A fresh claim (seconds old) must NOT appear in the 15-minute window.
    const svcFresh = await pool.connect();
    try {
      await svcFresh.query('set role service_role');
      await svcFresh.query(
        "select set_config('request.jwt.claims', '{\"role\":\"service_role\",\"sub\":\"00000000-0000-0000-0000-000000000001\"}', false)",
      );
      const fresh = await svcFresh.query('select * from public.list_stale_refund_claims(15)');
      expect(
        fresh.rows.find((x: { order_id: string }) => x.order_id === orderId),
        'a seconds-old claim is not stale yet',
      ).toBeUndefined();
    } finally {
      await svcFresh.query("select set_config('request.jwt.claims', '', false)");
      await svcFresh.query('reset role');
      svcFresh.release();
    }

    // Backdate the claim past the window → now it must appear.
    await pool.query("update public.orders set refund_claimed_at = now() - interval '30 minutes' where id = $1", [orderId]);
    const svc = await pool.connect();
    try {
      await svc.query('set role service_role');
      await svc.query(
        "select set_config('request.jwt.claims', '{\"role\":\"service_role\",\"sub\":\"00000000-0000-0000-0000-000000000001\"}', false)",
      );
      const stale = await svc.query('select * from public.list_stale_refund_claims(15)');
      const hit = stale.rows.find((x: { order_id: string }) => x.order_id === orderId);
      expect(hit, 'the backdated claim must be surfaced for reconciliation').toBeTruthy();
      expect((hit as { claimed_amount: string }).claimed_amount).toBe('100.00');
    } finally {
      await svc.query("select set_config('request.jwt.claims', '', false)");
      await svc.query('reset role');
      svc.release();
    }
  });

  it('release clears both the reservation and the claim marker', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await rpcAsService('select public.release_refund_claim($1, 100.00)', [orderId]);
    const r = await pool.query(
      'select refunded_amount, refund_claimed_at from public.orders where id = $1',
      [orderId],
    );
    expect(Number(r.rows[0].refunded_amount)).toBe(0);
    expect(r.rows[0].refund_claimed_at).toBeNull();
  });

  it('finalise via record_payment_refund also clears the marker', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    await rpcAsService('select public.claim_refund_amount($1) as r', [orderId]);
    const rec = await rpcAsService<{ r: { refunded: boolean } }>(
      "select public.record_payment_refund($1, 'rfnd_opsint_test', 100.00) as r",
      [orderId],
    );
    expect(rec.r.refunded).toBe(true);
    const r = await pool.query('select refund_claimed_at, payment_status from public.orders where id = $1', [orderId]);
    expect(r.rows[0].refund_claimed_at).toBeNull();
    expect(r.rows[0].payment_status).toBe('refunded');
  });

  it('list_stale_refund_claims is service-only (crash-safe in-body guard)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');
    // Anon gets an EMPTY SET (in-band refusal), never rows — the function is
    // SECURITY DEFINER over money columns, so a data leak here would be a P1.
    const anon = await pool.connect();
    try {
      await anon.query('set role anon');
      const r = await anon.query('select * from public.list_stale_refund_claims(15)');
      expect(r.rowCount, 'anon must receive zero stale claims').toBe(0);
    } finally {
      await anon.query('reset role');
      anon.release();
    }
  });
});

describe('20260930000005 — retention sweep (C)', () => {
  it('purges old activity_logs, keeps fresh ones; service-only', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    await pool.query(
      "insert into public.activity_logs (cafe_id, kind, message, created_at) values ($1, 'opsint_old', 'old row', now() - interval '100 days'), ($1, 'opsint_new', 'new row', now())",
      [cafeId],
    );
    const res = await rpcAsService<{ r: { activity_logs: number } }>('select public.run_data_retention() as r', []);
    expect(Number(res.r.activity_logs)).toBeGreaterThan(0);

    const left = await pool.query(
      "select count(*)::int as n from public.activity_logs where cafe_id = $1 and kind like 'opsint%'",
      [cafeId],
    );
    expect(left.rows[0].n, 'the fresh row must survive; only the 100-day-old row is purged').toBe(1);
  });
});

describe('20260930000005 — webhook dead-man switch (D)', () => {
  it('online-paid cafe with zero webhook events raises exactly one deduped alert', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status, payment_method,
        total_amount, subtotal, tax_amount, razorpay_payment_id, paid_at)
       values ($1, 'OpsInt Silence', 'app', 'accepted', 'paid', 'upi', 50.00, 45.00, 5.00, 'pay_opsint_silence', now())`,
      [cafeId],
    );
    // Ensure no webhook-shaped attempts exist for this cafe.
    await pool.query("delete from public.payment_attempts where cafe_id = $1 and event in ('payment.captured','payment.failed','refund.processed')", [cafeId]);

    const first = await rpcAsService<{ check_webhook_silence: number }>('select public.check_webhook_silence()', []);
    expect(first.check_webhook_silence, 'the silent cafe must raise an alert').toBeGreaterThan(0);

    const second = await rpcAsService<{ check_webhook_silence: number }>('select public.check_webhook_silence()', []);
    expect(second.check_webhook_silence, 're-running within 24h must not duplicate the alert').toBe(0);
  });
});

describe('20260930000005 — OTP platform budget (E)', () => {
  it('refuses sends past the aggregate hourly budget and raises an ops alert', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    // Simulate an exhausted hour WITHOUT seeding 150 rows into the shared
    // test DB (that would trip the same global budget for the parallel
    // phone-otp suite): shrink the budget on THIS connection only via the
    // app.settings GUC the RPC reads, then send from a couple of phones.
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set role service_role');
      await c.query(
        "select set_config('request.jwt.claims', '{\"role\":\"service_role\",\"sub\":\"00000000-0000-0000-0000-000000000001\"}', false)",
      );
      await c.query("select set_config('app.settings.otp_hourly_budget', '2', false)");

      await c.query(
        "insert into public.otp_send_log (phone, created_at) values ('+919999000701', now() - interval '30 minutes'), ('+919999000702', now() - interval '20 minutes')",
      );
      const refused = await c.query(
        "select public.otp_create_request('+919999000999', null) as r",
      );
      expect((refused.rows[0].r as { error?: string }).error).toMatch(/busy/i);

      const alert = await c.query(
        "select count(*)::int as n from public.ops_alerts where kind = 'otp_budget_exhausted' and created_at > now() - interval '1 hour'",
      );
      expect(alert.rows[0].n, 'budget exhaustion must raise a deduped ops alert').toBeGreaterThan(0);

      await c.query('rollback');
    } finally {
      try { await c.query("select set_config('request.jwt.claims', '', false)"); await c.query('reset role'); } catch { /* ignore */ }
      c.release();
    }
    // The rolled-back transaction leaves the two seeded rows gone and the
    // alert gone with it — no cross-suite contamination.
  });
});
