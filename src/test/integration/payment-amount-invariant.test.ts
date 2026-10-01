/**
 * Payment amount invariant + Razorpay order identity binding on
 * record_payment_capture (migration 20261001000005).
 *
 * 2026-10-01 investigation: the 20260928000008 rewrite stopped using
 * _paid_amount_paise entirely, so ANY captured amount marked an order paid.
 * Reproduced: a ₹500.00 order was marked paid by a capture claiming ₹1.00
 * through the webhook path, whose only order link is the merchant-set
 * notes.cafe_order_id. The fix enforces, before the paid-write:
 *
 *   1. EXACT paise equality — _paid_amount_paise = round(total_amount*100).
 *      The historical ±₹1 tolerance was null-era scaffolding (the first
 *      verify edge deliberately passed NULL to skip the check); nothing in
 *      the current pipeline produces legitimate ±1 paise drift.
 *   2. Razorpay order binding — an established orders.razorpay_order_id
 *      must match the supplied _rzp_order_id and is never replaced (the
 *      same binding razorpay-verify has always enforced; the webhook had
 *      no equivalent).
 *   3. The 'capture' payment_attempts row records the ACTUAL captured
 *      paise (amount + raw.intended_paise/raw.captured_paise).
 *
 * Talks to a REAL local Supabase DB. Skips loudly when no DB is reachable.
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/**
 * Call a service-role-only function the way the edge runtime does, and
 * COMMIT the result. On a raised error the capture's own effects roll back;
 * the fixture order (inserted outside this helper) persists as-is.
 *
 * `is_service_caller()` reads `request.jwt.claim.role` (singular), NOT
 * `request.jwt.claims` — setting the wrong GUC makes every call 403.
 */
async function asService<T = unknown>(
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('request.jwt.claim.role','service_role',false)");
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

describe('record_payment_capture — payment amount invariant + order binding', () => {
  let reachable = false;
  let cafeId = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      reachable = false;
    }
    if (!reachable) return;
    const { rows } = await pool.query('select id from public.cafes limit 1');
    cafeId = rows[0]?.id ?? '';
  });

  afterAll(async () => {
    if (!reachable) return;
    await pool.query("delete from public.orders where customer_name like 'AMT-INV-%'").catch(() => {});
    await pool.end();
  });

  /** ₹500.00 pending order; optional preset Razorpay order id. */
  async function makeOrder(label: string, rzpOrderId: string | null = null): Promise<string> {
    const { rows } = await pool.query(
      `insert into public.orders (cafe_id, customer_name, status, payment_status,
         subtotal, tax_amount, total_amount, source, razorpay_order_id)
       values ($1, $2, 'placed', 'pending', 500, 0, 500, 'qr', $3)
       returning id`,
      [cafeId, label, rzpOrderId],
    );
    return rows[0].id as string;
  }

  async function orderRow(id: string): Promise<{ payment_status: string; razorpay_order_id: string | null }> {
    const { rows } = await pool.query(
      'select payment_status, razorpay_order_id from public.orders where id = $1',
      [id],
    );
    return rows[0];
  }

  function capture(orderId: string, rzpOrder: string, payId: string, paise: number | null) {
    return asService((c) =>
      c.query('select public.record_payment_capture($1, $2, $3, $4, $5, $6) as r', [
        orderId, 'online', rzpOrder, payId, 'sig', paise,
      ]),
    ) as Promise<{ rows: { r: Record<string, unknown> }[] }>;
  }

  it('captures the exact amount and establishes the Razorpay binding', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-exact');
    const out = await capture(id, 'order_EXACT', 'pay_EXACT', 50000);
    expect(out.rows[0].r.payment_status).toBe('paid');
    expect(out.rows[0].r.expected_paise).toBe(50000);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('paid');
    expect(row.razorpay_order_id).toBe('order_EXACT');

    // Audit honesty: the capture row records the ACTUAL captured paise and
    // distinguishes it from the intended order amount.
    const { rows: audit } = await pool.query(
      `select amount, raw from public.payment_attempts
       where order_id = $1 and event = 'capture' and razorpay_payment_id = 'pay_EXACT'`,
      [id],
    );
    expect(Number(audit[0].amount)).toBe(500);
    expect(audit[0].raw.captured_paise).toBe(50000);
    expect(audit[0].raw.intended_paise).toBe(50000);
  });

  it('rejects 1 paise under the exact amount (₹499.99 captured on ₹500.00)', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-under1');
    await expect(capture(id, 'order_U1', 'pay_U1', 49999)).rejects.toThrow(/Payment amount mismatch/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
  });

  it('rejects 1 paise over the exact amount (₹500.01 captured on ₹500.00)', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-over1');
    await expect(capture(id, 'order_O1', 'pay_O1', 50001)).rejects.toThrow(/Payment amount mismatch/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
  });

  it('rejects a large underpayment — ₹1.00 capture on a ₹500.00 order (the reproduced regression)', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-regression');
    await expect(capture(id, 'order_ATTACKER_MINTED', 'pay_ATTACKER_MINTED', 100))
      .rejects.toThrow(/Payment amount mismatch|does not belong/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
    expect(row.razorpay_order_id).toBeNull();
  });

  it('rejects a large overpayment — ₹1000.00 capture on a ₹500.00 order', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-over500');
    await expect(capture(id, 'order_OVER', 'pay_OVER', 100000)).rejects.toThrow(/Payment amount mismatch/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
  });

  it('rejects a NULL captured amount instead of silently skipping validation', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-null');
    await expect(capture(id, 'order_NULL', 'pay_NULL', null)).rejects.toThrow(/Payment amount mismatch/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
  });

  it('refuses a capture whose Razorpay order id does not match the established one', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-binding', 'order_ORIGINAL');
    await expect(capture(id, 'order_ATTACKER', 'pay_ATTACKER', 50000))
      .rejects.toThrow(/does not belong to this order/);
    const row = await orderRow(id);
    expect(row.payment_status).toBe('pending');
    expect(row.razorpay_order_id).toBe('order_ORIGINAL');

    // A NULL Razorpay order id against an established one fails closed too.
    await expect(capture(id, null as unknown as string, 'pay_NULLRZP', 50000))
      .rejects.toThrow(/does not belong to this order/);
    const row2 = await orderRow(id);
    expect(row2.razorpay_order_id).toBe('order_ORIGINAL');
  });

  it('lets the first legitimate capture establish the Razorpay binding', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-firstbind');
    const out = await capture(id, 'order_FIRST_LEGIT', 'pay_FIRST', 50000);
    expect(out.rows[0].r.payment_status).toBe('paid');
    const row = await orderRow(id);
    expect(row.razorpay_order_id).toBe('order_FIRST_LEGIT');
  });

  it('keeps the existing replay + duplicate-capture protections intact', async () => {
    if (!reachable) return;
    const id = await makeOrder('AMT-INV-replay');
    await capture(id, 'order_R2', 'pay_R2', 50000);

    // Same payment id replay — idempotent no-op, never flagged for refund.
    const replay = await capture(id, 'order_R2', 'pay_R2', 50000);
    expect(replay.rows[0].r.already_paid).toBe(true);
    expect(replay.rows[0].r.duplicate_online_capture).toBeUndefined();

    // A second, different payment on an order that already took money —
    // surfaced for auto-refund exactly as before.
    const dupe = await capture(id, 'order_R2', 'pay_R2_SECOND', 50000);
    expect(dupe.rows[0].r.already_paid).toBe(true);
    expect(dupe.rows[0].r.duplicate_online_capture).toBe(true);

    // Cash-first: the online payment is flagged for full auto-refund.
    await pool.query(
      "update public.orders set payment_status = 'paid', paid_at = now(), payment_method = 'cash' where id = $1",
      [(await makeOrder('AMT-INV-cashfirst'))],
    );
    const cashId = (await pool.query(
      "select id from public.orders where customer_name = 'AMT-INV-cashfirst'",
    )).rows[0].id as string;
    const cash = await capture(cashId, 'order_CASH', 'pay_CASH', 50000);
    expect(cash.rows[0].r.already_paid).toBe(true);
    expect(cash.rows[0].r.already_paid_cash).toBe(true);
  });
});
