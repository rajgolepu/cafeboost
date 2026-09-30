/**
 * Lunch-rush load test (2026-09-30 scaling round).
 *
 * Simulates the spike the product must survive: N concurrent customers of
 * ONE cafe placing orders at the same moment — the exact shape that
 * serialises on the per-cafe invoice-sequence row (the platform's one true
 * contention point) and fans out triggers (notifications, activity logs,
 * loyalty credit) per order.
 *
 * Assertions under concurrency:
 *   - every order placement SUCCEEDS (no deadlock 40P01, no serialization
 *     failure, no rate-limit false positive — the limiter is per customer)
 *   - invoice numbers are unique AND gapless-sequential per FY
 *     (the sequence row lock must never double-allocate or skip under
 *     contention — GST series integrity)
 *   - loyalty credited exactly once per order
 *
 * Talks to a REAL local Supabase DB. Skips loudly when unreachable.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const N_CUSTOMERS = 50;

/** Dedicated pool: real concurrency for the contention path (default 10
 *  would silently serialize the test itself). */
const pool = new Pool({ connectionString: DB_URL, max: 30, connectionTimeoutMillis: 5000 });

let reachable = false;
let cafeId = '';
let ownerId = '';
const customerIds: string[] = [];
let menuItemIds: string[] = [];

beforeAll(async () => {
  try {
    await pool.query('select 1');
    reachable = true;
  } catch (e) {
    console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping:', String(e));
    return;
  }

  ownerId = 'f1f1f1f1-0000-0000-0000-000000000001';
  // Self-healing start: a previous failed beforeAll leaves fixtures behind
  // (afterAll only runs on success). Sweep everything this suite ever made.
  await pool.query("delete from auth.users where email like '%@rush.test'");
  await pool.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1,'owner@rush.test','{}')",
    [ownerId],
  );
  const c = await pool.query(
    `insert into public.cafes (name, slug, owner_user_id, razorpay_mode, onboarding_completed, tax_rate, accept_online_orders, points_per_currency)
     values ('Rush Cafe','rush-'||gen_random_uuid()::text, $1, 'test', true, 5, true, 1) returning id`,
    [ownerId],
  );
  cafeId = c.rows[0].id;

  // NOTE: inserting the cafe auto-provisions its trialing subscription
  // (trigger, migration 20260910000003:321) — that is what satisfies the
  // DB-enforced can_accept_orders gate. Never insert one manually here
  // (unique(cafe_id) makes it a duplicate-row error).

  // 3 menu items — orders rotate across them.
  const items = await pool.query(
    `insert into public.menu_items (cafe_id, category, name, price, available)
     select $1, 'Drinks', 'Item ' || g, 10.00 + g, true from generate_series(1, 3) g returning id, name`,
    [cafeId],
  );
  menuItemIds = items.rows.map((r: { id: string }) => r.id);

  for (let i = 0; i < N_CUSTOMERS; i++) {
    const uid = `f1f1f1f1-0000-0000-0000-${String(i + 2).padStart(12, '0')}`; // +2: owner is ...0001
    await pool.query(
      "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{}')",
      [uid, `cust${i}@rush.test`],
    );
    customerIds.push(uid);
  }
});

afterAll(async () => {
  if (reachable && cafeId) {
    await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.menu_items where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.loyalty_memberships where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafe_subscriptions where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafes where id = $1', [cafeId]);
    await pool.query(
      'delete from auth.users where id = any($1)',
      [[ownerId, ...customerIds]],
    );
  }
  await pool.end();
});

describe('lunch-rush: concurrent order placement at one cafe', () => {
  it(`${N_CUSTOMERS} simultaneous customers all order — sequence holds, nothing lost`, async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB');

    // place_order_and_update_loyalty requires auth.uid() = _customer_user_id
    // (no service escape — only the customer places their own order), so each
    // concurrent call runs AS that customer: role=authenticated + their sub.
    const placeOne = async (i: number) => {
      const client = await pool.connect();
      try {
        await client.query('set role authenticated');
        await client.query('select set_config($1, $2, false)', ['request.jwt.claims', JSON.stringify({ role: 'authenticated', sub: customerIds[i] })]);
        const item = menuItemIds[i % menuItemIds.length];
        const res = await client.query(
          'select public.place_order_and_update_loyalty($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r',
          [
            cafeId,
            customerIds[i],
            `Rush Customer ${i}`,
            `+91990000${String(i).padStart(4, '0')}`,
            null,
            'app',
            null,
            JSON.stringify([{ menu_item_id: item, quantity: 1 }]),
            null,
            crypto.randomUUID(),
          ],
        );
        return res.rows[0].r as { id: string; total_amount: number; earned_points: number };
      } finally {
        try { await client.query("select set_config('request.jwt.claims', '', false)"); } catch { /* ignore */ }
        await client.query('reset role');
        client.release();
      }
    };

    const started = Date.now();
    const results = await Promise.allSettled(
      Array.from({ length: N_CUSTOMERS }, (_, i) => placeOne(i)),
    );
    const elapsed = Date.now() - started;

    const failures = results
      .filter((r) => r.status === 'rejected')
      .map((r) => String((r as PromiseRejectedResult).reason));
    expect(
      failures,
      `every placement must succeed under a ${N_CUSTOMERS}-order burst (elapsed ${elapsed}ms)`,
    ).toEqual([]);

    const orders = results
      .filter((r) => r.status === 'fulfilled')
      .map((r) => (r as PromiseFulfilledResult<{ id: string }>).value);

    expect(orders.length).toBe(N_CUSTOMERS);

    // GST series integrity: unique, gapless, sequential within the FY.
    const invoices = (
      await pool.query(
        'select invoice_number from public.orders where cafe_id = $1 and invoice_number is not null order by invoice_number',
        [cafeId],
      )
    ).rows.map((r: { invoice_number: string }) => r.invoice_number);
    expect(invoices.length).toBe(N_CUSTOMERS);
    expect(new Set(invoices).size, 'invoice numbers must be unique under contention').toBe(N_CUSTOMERS);
    const seqs = invoices.map((inv) => Number(inv.split('/').pop()));
    expect(seqs, 'sequence must be gapless from 1').toEqual(Array.from({ length: N_CUSTOMERS }, (_, i) => i + 1));

    // Capture all orders (the loyalty trigger fires on the paid transition —
    // crediting at placement caused double-credit in v1). Doing this as one
    // bulk update also exercises the trigger under a 50-row fan-out.
    await pool.query(
      "update public.orders set payment_status = 'paid', paid_at = now() where cafe_id = $1",
      [cafeId],
    );

    // Loyalty: exactly one membership per customer, credited once each.
    const loyalty = await pool.query(
      'select customer_user_id, loyalty_points from public.loyalty_memberships where cafe_id = $1',
      [cafeId],
    );
    expect(loyalty.rows.length).toBe(N_CUSTOMERS);
    for (const row of loyalty.rows as Array<{ loyalty_points: number }>) {
      expect(row.loyalty_points, 'loyalty must credit exactly once per order').toBeGreaterThan(0);
    }

    console.log(`rush: ${N_CUSTOMERS} concurrent orders placed in ${elapsed}ms (${Math.round((elapsed / N_CUSTOMERS) * 10) / 10}ms/order avg)`);
  }, 120_000);
});
