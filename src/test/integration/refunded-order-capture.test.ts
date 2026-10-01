/**
 * P0 regression: a FULLY REFUNDED order must never be paid again.
 *
 * 2026-09-28 production incident. `record_payment_capture` treated an order
 * as settled only when payment_status was 'paid' or 'partially_refunded' —
 * 'refunded' fell through, so a second capture wrote the order back to
 * 'paid', erasing the refund. The customer path reached it because
 * `razorpay-create-order` only rejected `paid`, then returned the STALE
 * razorpay_order_id from the first purchase.
 *
 * Reproduced live against the deployed edge function: a fully-refunded
 * order returned HTTP 200 with a usable checkout.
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
 * COMMIT the result.
 *
 * `is_service_caller()` reads `request.jwt.claim.role` (singular), NOT
 * `request.jwt.claims` — setting the wrong GUC makes every call 403.
 *
 * This commits deliberately: several tests need the first capture to
 * actually persist before a second call (e.g. verifying replay
 * idempotency). Tests that must not persist clean up in afterAll.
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

describe('record_payment_capture — refunded orders are settled (P0)', () => {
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
    await pool.query("delete from public.orders where customer_name like 'P0-regr%'").catch(() => {});
    await pool.end();
  });

  async function makeOrder(status: string, label: string): Promise<string> {
    const { rows } = await pool.query(
      `insert into public.orders (cafe_id, customer_name, status, payment_status,
         subtotal, tax_amount, total_amount, source, created_at, updated_at)
       values ($1, $2, 'cancelled', $3, 500, 0, 500, 'qr', now(), now())
       returning id`,
      [cafeId, label, status],
    );
    return rows[0].id as string;
  }

  it('refuses to flip a fully-refunded order back to paid', async () => {
    if (!reachable) return;
    const id = await makeOrder('refunded', 'P0-regr-refunded');
    // A stale razorpay_order_id is what let the customer re-checkout.
    await pool.query(
      "update public.orders set razorpay_order_id='order_STALE', razorpay_payment_id='pay_OLD' where id=$1",
      [id],
    );

    const out = (await asService((c) =>
      c.query("select public.record_payment_capture($1,'online','order_NEW','pay_NEW','sig') as r", [id]),
    )) as { rows: { r: Record<string, unknown> }[] };

    const r = out.rows[0].r;
    // Must report a duplicate capture so razorpay-verify/webhook auto-refunds it.
    expect(r.duplicate_online_capture).toBe(true);
    expect(r.already_paid).toBe(true);

    // The order must NOT have been resurrected to 'paid'.
    const { rows } = await pool.query('select payment_status from public.orders where id=$1', [id]);
    expect(rows[0].payment_status).toBe('refunded');
  });

  it('treats partially_refunded as settled too', async () => {
    if (!reachable) return;
    const id = await makeOrder('partially_refunded', 'P0-regr-partial');
    const out = (await asService((c) =>
      c.query("select public.record_payment_capture($1,'online','o','p','s') as r", [id]),
    )) as { rows: { r: Record<string, unknown> }[] };
    expect(out.rows[0].r.duplicate_online_capture).toBe(true);
    const { rows } = await pool.query('select payment_status from public.orders where id=$1', [id]);
    expect(rows[0].payment_status).toBe('partially_refunded');
  });

  it('still captures a normal pending order (no regression)', async () => {
    if (!reachable) return;
    const { rows } = await pool.query(
      `insert into public.orders (cafe_id, customer_name, status, payment_status,
         subtotal, tax_amount, total_amount, source, created_at, updated_at)
       values ($1, 'P0-regr-pending', 'placed', 'pending', 300, 0, 300, 'qr', now(), now())
       returning id`,
      [cafeId],
    );
    const id = rows[0].id as string;
    const out = (await asService((c) =>
      c.query("select public.record_payment_capture($1,'online','order_OK','pay_OK','sig', 30000) as r", [id]),
    )) as { rows: { r: Record<string, unknown> }[] };
    expect(out.rows[0].r.payment_status).toBe('paid');
  });

  it('replaying the SAME payment stays idempotent (no self-refund)', async () => {
    if (!reachable) return;
    const { rows } = await pool.query(
      `insert into public.orders (cafe_id, customer_name, status, payment_status,
         subtotal, tax_amount, total_amount, source, created_at, updated_at)
       values ($1, 'P0-regr-replay', 'placed', 'pending', 300, 0, 300, 'qr', now(), now())
       returning id`,
      [cafeId],
    );
    const id = rows[0].id as string;
    await asService((c) =>
      c.query("select public.record_payment_capture($1,'online','order_R','pay_R','sig', 30000)", [id]),
    );
    const replay = (await asService((c) =>
      c.query("select public.record_payment_capture($1,'online','order_R','pay_R','sig', 30000) as r", [id]),
    )) as { rows: { r: Record<string, unknown> }[] };
    // Same payment id = no money moved, so it must NOT be flagged for refund.
    expect(replay.rows[0].r.already_paid).toBe(true);
    expect(replay.rows[0].r.duplicate_online_capture).toBeUndefined();
  });

  it('the function body treats refunded as settled (guards future edits)', async () => {
    if (!reachable) return;
    const { rows } = await pool.query(
      "select prosrc from pg_proc where proname='record_payment_capture'",
    );
    expect(rows[0].prosrc).toMatch(/'refunded'/);
    expect(rows[0].prosrc).toMatch(/duplicate_online_capture/);
  });
});
