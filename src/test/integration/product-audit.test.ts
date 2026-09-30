/**
 * Full product audit (integration) — exercises the REAL product behavior
 * end-to-end against a local Supabase, as every actor:
 *
 *   onboarding chain → subscription gate → ordering + lifecycle + loyalty +
 *   invoices + table automation → cancels → bookings (slots, double-book,
 *   modify, cancel, check-in) → reward redemption → KDS pairing + actions →
 *   staff join + shifts → the RLS tenant-isolation matrix.
 *
 * Complements p0-product-bugs.test.ts (B1/B3/B4) and
 * pairing-and-staff-join.test.ts. Skips loudly when no DB is reachable.
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

/** Run `fn` as a signed-in user (SECURITY DEFINER RPCs read auth.uid() from
 *  request.jwt.claims). */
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
    // Claims are session-scoped: without this, the pooled client leaks the
    // identity into the next asAnon/asUser call (pool pollution).
    try { await client.query("select set_config('request.jwt.claims', '', false)"); } catch { /* ignore */ }
    client.release();
  }
}

/** Run `fn` AS the authenticated role itself — RLS actually applies (the pool
 *  user is a superuser and would bypass it). */
async function asAuthed<T = unknown>(
  userId: string,
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  return asUser(userId, async (client) => {
    await client.query('set role authenticated');
    try {
      return await fn(client);
    } finally {
      await client.query('reset role');
    }
  });
}

/** Run `fn` as the anonymous role — the strictest RLS lens. */
async function asAnon<T = unknown>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('set role anon');
    // Guarantee a truly anonymous lens even if this pooled client carried
    // claims from a previous asUser() call.
    await client.query("select set_config('request.jwt.claims', '', false)");
    return await fn(client);
  } finally {
    await client.query('reset role');
    client.release();
  }
}

/** Expect an RPC/SQL failure whose message matches `re`. */
async function expectThrow(p: Promise<unknown>, re: RegExp) {
  await expect(p).rejects.toThrow(re);
}

describe('Full product audit (integration)', () => {
  let reachable = false;
  const ownerId = 'aaaaaaaa-0000-0000-0000-0000000000a2';
  const custId = 'bbbbbbbb-0000-0000-0000-0000000000b2';
  const staffId = 'cccccccc-0000-0000-0000-0000000000c2';
  const cafeId = 'eeeeeeee-0000-0000-0000-0000000000e2';
  const latteId = 'dddddddd-0000-0000-0000-0000000000d2';
  const bunId = 'dddddddd-0000-0000-0000-0000000000d3';
  const slug = 'audit-cafe';
  let otherOwnerId = '';
  let latteIdAurora = ''; // another tenant's item — used for cross-cafe rejection

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch (e) {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping:', (e as Error).message);
      return;
    }
    // ── fresh, isolated workspace ──────────────────────────────────────
    await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.bookings where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.customer_visits where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.reward_redemptions where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.loyalty_rewards where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.loyalty_memberships where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.kds_devices where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafe_staff where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.cafe_staff_codes where cafe_id = $1', [cafeId]);
    await pool.query('delete from public.menu_items where cafe_id = any($1)', [[cafeId, latteId, bunId]]);
    await pool.query('delete from public.cafes where id = any($1)', [[cafeId, latteId, bunId]]);
    for (const u of [ownerId, custId, staffId]) {
      await pool.query('delete from public.staff_shifts where user_id = $1', [u]);
      await pool.query('delete from public.user_roles where user_id = $1', [u]);
      await pool.query('delete from public.profiles where user_id = $1', [u]);
      // Clear the join-limiter's attempt rows — repeated suite runs write a
      // failed-join attempt per run (invalid-code test) and eventually trip
      // the 15-min lockout (product working as designed).
      await pool.query("delete from public.kds_pairing_attempts where identifier = 'staff:' || $1::text", [u]);
      await pool.query('delete from auth.users where id = $1', [u]);
    }
    await pool.query(
      "insert into auth.users (id, email, raw_user_meta_data) values ($1,'audit-owner@it.test','{}'),($2,'audit-cust@it.test','{}'),($3,'audit-staff@it.test','{}')",
      [ownerId, custId, staffId],
    );
    await pool.query(
      "insert into public.user_roles (user_id, role) values ($1,'customer'),($2,'customer'),($3,'customer') on conflict do nothing",
      [ownerId, custId, staffId],
    );
    // The cafe — triggers fire: default subscription + 4 seeded tables (B1).
    await pool.query(
      `insert into public.cafes (id, name, slug, owner_user_id, tax_rate, accept_online_orders,
         accept_reservations, points_per_currency, booking_duration_minutes, opening_hours)
       values ($1,'Audit Cafe',$2,$3,5,true,true,0.1,60,
         jsonb_build_object('sun',jsonb_build_object('open','09:00','close','21:00'),
                            'mon',jsonb_build_object('open','09:00','close','21:00'),
                            'tue',jsonb_build_object('open','09:00','close','21:00'),
                            'wed',jsonb_build_object('open','09:00','close','21:00'),
                            'thu',jsonb_build_object('open','09:00','close','21:00'),
                            'fri',jsonb_build_object('open','09:00','close','21:00'),
                            'sat',jsonb_build_object('open','09:00','close','21:00')))`,
      [cafeId, slug, ownerId],
    );
    await pool.query(
      "insert into public.menu_items (id, cafe_id, name, category, price, available) values ($1,$2,'Audit Latte','Coffee',100,true),($3,$2,'Audit Bun','Bakery',50,true)",
      [latteId, cafeId, bunId],
    );
    // Another tenant's item for cross-cafe rejection. Names are not unique
    // in production — pick deterministically from any ONBOARDED cafe that
    // isn't the audit cafe.
    // Self-sufficiency: a fresh DB may hold no other cafe. Create our own
    // second onboarded tenant (owner + cafe + item) so cross-tenant checks
    // never depend on leftovers from other sessions.
    const otherOwner = 'aaaaaaaa-0000-0000-0000-0000000000a3';
    await pool.query('delete from public.cafes where id = $1', ['ffffffff-0000-0000-0000-0000000000f1']);
    await pool.query('delete from auth.users where id = $1', [otherOwner]);
    await pool.query("insert into auth.users (id, email, raw_user_meta_data) values ($1,'other-owner@it.test','{}')", [otherOwner]);
    await pool.query(
      `insert into public.cafes (id, name, slug, owner_user_id, onboarding_completed, accept_online_orders, opening_hours)
       values ('ffffffff-0000-0000-0000-0000000000f1','Other Onboarded Cafe','audit-other-'||gen_random_uuid()::text,$1,true,true,
         jsonb_build_object('mon',jsonb_build_object('open','09:00','close','21:00')))`,
      [otherOwner],
    );
    otherOwnerId = otherOwner;
    const otherItem = await pool.query(
      `insert into public.menu_items (id, cafe_id, name, category, price, available)
       values ('dddddddd-0000-0000-0000-0000000000d4','ffffffff-0000-0000-0000-0000000000f1','Other Latte','Coffee',120,true) returning id`,
    );
    latteIdAurora = otherItem.rows[0].id;
  });

  afterAll(async () => {
    if (!reachable) return;
    try {
      await pool.query('delete from public.orders where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.bookings where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.reward_redemptions where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.loyalty_rewards where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.loyalty_memberships where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.kds_devices where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafe_staff_codes where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.customer_visits where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.menu_items where cafe_id = $1', [cafeId]);
      await pool.query('delete from public.cafes where id = $1', [cafeId]);
      await pool.query('delete from public.staff_shifts where user_id = any($1)', [[ownerId, custId, staffId]]);
      await pool.query('delete from public.user_roles where user_id = any($1)', [[ownerId, custId, staffId]]);
      await pool.query('delete from public.profiles where user_id = any($1)', [[ownerId, custId, staffId]]);
      await pool.query('delete from auth.users where id = any($1)', [[ownerId, custId, staffId]]);
      await pool.query('delete from public.cafes where id = $1', ['ffffffff-0000-0000-0000-0000000000f1']);
      await pool.query('delete from auth.users where id = $1', ['aaaaaaaa-0000-0000-0000-0000000000a3']);
    } catch (e) {
      console.warn('[audit] cleanup warning:', String(e).slice(0, 200));
    }
    await pool.end();
  });

  // ═══ 1 · ONBOARDING CHAIN ═══════════════════════════════════════════
  it('new signup gets a profile + customer role (auth trigger)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows: prof } = await pool.query(
      'select role, cafe_id from public.profiles where user_id = $1', [custId]);
    expect(prof).toHaveLength(1);
    expect(prof[0].role).toBe('customer');
    const { rows: roles } = await pool.query(
      "select role from public.user_roles where user_id = $1 and role='customer'", [custId]);
    expect(roles).toHaveLength(1);
  });

  it('new cafe starts trialing with 4 seeded tables (B1) — and become_cafe_owner links profile', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows: sub } = await pool.query(
      'select status from public.cafe_subscriptions where cafe_id = $1', [cafeId]);
    expect(sub).toHaveLength(1);
    expect(sub[0].status).toBe('trialing');

    const { rows: tables } = await pool.query(
      'select table_number from public.tables where cafe_id = $1 order by table_number', [cafeId]);
    expect(tables.map((t) => t.table_number)).toEqual(['T1', 'T2', 'T3', 'T4']);

    const res = await asUser(ownerId, (c) => c.query('select become_cafe_owner() as r'));
    expect(res.rows[0].r.cafe_id).toBe(cafeId);
    const { rows: prof } = await pool.query('select role, cafe_id from public.profiles where user_id = $1', [ownerId]);
    expect(prof[0].cafe_id).toBe(cafeId);
  });

  // ═══ 2 · SUBSCRIPTION GATE (DB-enforced, not UI) ════════════════════
  it('trialing cafe can accept orders; cancelled cafe is blocked by the gate trigger', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const allowed = await pool.query('select can_accept_orders($1) as ok', [cafeId]);
    expect(allowed.rows[0].ok).toBe(true);

    await pool.query("update public.cafe_subscriptions set status='cancelled' where cafe_id=$1", [cafeId]);
    const blocked = await pool.query('select can_accept_orders($1) as ok', [cafeId]);
    expect(blocked.rows[0].ok).toBe(false);

    const items = JSON.stringify([{ menu_item_id: latteId, quantity: 1 }]);
    await expectThrow(
      asUser(custId, (c) => c.query(
        "select place_order_and_update_loyalty($1,$2,'Audit Cust',null,null,'app',null,$3::jsonb,'gate-sess')",
        [cafeId, custId, items])),
      /not accepting orders/i,
    );
    await pool.query("update public.cafe_subscriptions set status='trialing' where cafe_id=$1", [cafeId]);
  });

  // ═══ 3 · ORDERING → LIFECYCLE → LOYALTY → INVOICE → TABLES ══════════
  let orderA = ''; // dine-in on T3, session sess-audit-1
  let orderB = ''; // second paid order, same session (no extra visit)

  it('place_order computes tax/points, invoices, and occupies the table for dine-in', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const items = JSON.stringify([{ menu_item_id: latteId, quantity: 2 }]); // ₹200 + 5% = ₹210
    const res = await asUser(custId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Cust',null,null,'table','T3',$3::jsonb,'sess-audit-1') as r",
      [cafeId, custId, items]));
    const r = res.rows[0].r;
    expect(Number(r.subtotal)).toBe(200);
    expect(Number(r.tax_amount)).toBe(10);
    expect(Number(r.total_amount)).toBe(210);
    expect(r.earned_points).toBe(20); // FLOOR(200 × 0.1)
    orderA = r.id;

    const { rows: o } = await pool.query(
      'select status, payment_status, invoice_number from public.orders where id = $1', [orderA]);
    expect(o[0].status).toBe('placed');
    expect(o[0].payment_status).toBe('pending');
    expect(o[0].invoice_number).toBeTruthy(); // invoice trigger

    const { rows: t } = await pool.query(
      "select status from public.tables where cafe_id=$1 and table_number='T3'", [cafeId]);
    expect(t[0].status).toBe('occupied'); // occupy_table_on_order trigger
  });

  it('rejects bad orders: empty cart, zero qty, unavailable item, cross-cafe item, impostor', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await expectThrow(
      asUser(custId, (c) => c.query(
        "select place_order_and_update_loyalty($1,$2,'x',null,null,'app',null,'[]'::jsonb,null)",
        [cafeId, custId])), /cart is empty/i);
    await expectThrow(
      asUser(custId, (c) => c.query(
        "select place_order_and_update_loyalty($1,$2,'x',null,null,'app',null,$3::jsonb,null)",
        [cafeId, custId, JSON.stringify([{ menu_item_id: latteId, quantity: 0 }])])), /invalid quantity/i);
    await pool.query('update public.menu_items set available=false where id=$1', [bunId]);
    await expectThrow(
      asUser(custId, (c) => c.query(
        "select place_order_and_update_loyalty($1,$2,'x',null,null,'app',null,$3::jsonb,null)",
        [cafeId, custId, JSON.stringify([{ menu_item_id: bunId, quantity: 1 }])])), /unavailable/i);
    await pool.query('update public.menu_items set available=true where id=$1', [bunId]);
    if (latteIdAurora) {
      await expectThrow(
        asUser(custId, (c) => c.query(
          "select place_order_and_update_loyalty($1,$2,'x',null,null,'app',null,$3::jsonb,null)",
          [cafeId, custId, JSON.stringify([{ menu_item_id: latteIdAurora, quantity: 1 }])])), /different cafe/i);
    }
    await expectThrow(
      asUser(custId, (c) => c.query(
        "select place_order_and_update_loyalty($1,$2,'x',null,null,'app',null,$3::jsonb,null)",
        [cafeId, staffId, JSON.stringify([{ menu_item_id: latteId, quantity: 1 }])])), /not authorised/i);
  });

  it('owner advances placed→accepted→preparing→ready→served; completion demands payment', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    for (const next of ['accepted', 'preparing', 'ready', 'served']) {
      await asUser(ownerId, (c) => c.query('select advance_order_workflow($1,$2)', [orderA, next]));
      const { rows } = await pool.query('select status from public.orders where id=$1', [orderA]);
      expect(rows[0].status).toBe(next);
    }
    await expectThrow(
      asUser(ownerId, (c) => c.query('select advance_order_workflow($1,$2)', [orderA, 'completed'])),
      /must be paid before completion/i);
  });

  it('mark_order_paid credits loyalty exactly once per session; completion frees the table', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asUser(ownerId, (c) => c.query('select mark_order_paid($1)', [orderA]));
    const { rows: m1 } = await pool.query(
      'select loyalty_points, total_visits from public.loyalty_memberships where cafe_id=$1 and customer_user_id=$2',
      [cafeId, custId]);
    expect(m1[0].loyalty_points).toBe(20);
    expect(m1[0].total_visits).toBe(1);

    // second paid order, SAME session → points add, visits don't
    const items = JSON.stringify([{ menu_item_id: latteId, quantity: 1 }]); // ₹100 + 5% tax
    const res = await asUser(custId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Cust',null,null,'app',null,$3::jsonb,'sess-audit-1') as r",
      [cafeId, custId, items]));
    orderB = res.rows[0].r.id;
    expect(res.rows[0].r.earned_points).toBe(10);
    await asUser(ownerId, (c) => c.query('select mark_order_paid($1)', [orderB]));
    const { rows: m2 } = await pool.query(
      'select loyalty_points, total_visits from public.loyalty_memberships where cafe_id=$1 and customer_user_id=$2',
      [cafeId, custId]);
    expect(m2[0].loyalty_points).toBe(30);
    expect(m2[0].total_visits).toBe(1);

    await asUser(ownerId, (c) => c.query('select advance_order_workflow($1,$2)', [orderA, 'completed']));
    const { rows: t } = await pool.query(
      "select status from public.tables where cafe_id=$1 and table_number='T3'", [cafeId]);
    expect(t[0].status).toBe('available'); // free_table_on_order_complete trigger
  });

  // ═══ 4 · CANCELS ════════════════════════════════════════════════════
  it('customer can cancel own pending order, but not someone else\'s', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const items = JSON.stringify([{ menu_item_id: bunId, quantity: 2 }]);
    const mine = await asUser(custId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Cust',null,null,'app',null,$3::jsonb,null) as r",
      [cafeId, custId, items]));
    await asUser(custId, (c) => c.query('select cancel_order_by_customer($1)', [mine.rows[0].r.id]));
    // Cancellation is a REQUEST workflow: the flag is set for staff review,
    // the order itself is only cancelled by staff (Orders.tsx UI mirrors this).
    const { rows } = await pool.query(
      'select status, cancellation_requested from public.orders where id=$1', [mine.rows[0].r.id]);
    expect(rows[0].cancellation_requested).toBe(true);
    expect(rows[0].status).toBe('placed');

    const other = await asUser(staffId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Staff',null,null,'app',null,$3::jsonb,null) as r",
      [cafeId, staffId, items]));
    await expectThrow(
      asUser(custId, (c) => c.query('select cancel_order_by_customer($1)', [other.rows[0].r.id])),
      /not authorised|not found/i);
  });

  // ═══ 5 · BOOKINGS ═══════════════════════════════════════════════════
  let booking1 = '';
  let booking2 = '';
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);

  it('slots RPC exposes real availability and reflects taken tables', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    // get_available_slots_for_cafe returns SETOF(time_slot, total_tables,
    // available_tables, ...) — one row per slot.
    const slotsBefore = await pool.query(
      'select time_slot, available_tables from get_available_slots_for_cafe($1,$2::date,2)',
      [cafeId, tomorrow]);
    expect(slotsBefore.rows.length).toBeGreaterThan(0);
    const at1900 = slotsBefore.rows.find((s: { time_slot: string }) => s.time_slot.startsWith('19'));
    expect(at1900).toBeTruthy();

    const res = await asUser(custId, (c) => c.query(
      'select create_booking_atomic($1,$2,$3,null,$4::date,$5,2,null,$6,null,null) as r',
      [cafeId, custId, 'Audit Cust', tomorrow, '19:00', 'T1']));
    booking1 = res.rows[0].r;
    expect(booking1).toBeTruthy();

    const after = await pool.query(
      'select time_slot, available_tables from get_available_slots_for_cafe($1,$2::date,2)',
      [cafeId, tomorrow]);
    const at1900After = after.rows.find((s: { time_slot: string }) => s.time_slot.startsWith('19'));
    expect(Number(at1900After.available_tables)).toBeLessThan(Number(at1900.available_tables));
  });

  it('double-booking a table is rejected; another table at the same time is fine', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await expectThrow(
      asUser(staffId, (c) => c.query(
        'select create_booking_atomic($1,$2,$3,null,$4::date,$5,2,null,$6,null,null)',
        [cafeId, staffId, 'Audit Staff', tomorrow, '19:00', 'T1'])),
      /already booked/i);
    const res = await asUser(staffId, (c) => c.query(
      'select create_booking_atomic($1,$2,$3,null,$4::date,$5,4,null,$6,null,null) as r',
      [cafeId, staffId, 'Audit Staff', tomorrow, '19:00', 'T3']));
    booking2 = String(res.rows[0].r);
  });

  it('table too small for the party is rejected', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await expectThrow(
      asUser(custId, (c) => c.query(
        'select create_booking_atomic($1,$2,$3,null,$4::date,$5,4,null,$6,null,null)',
        [cafeId, custId, 'Audit Cust', tomorrow, '20:00', 'T1'])),
      /too small/i);
  });

  it('modify moves the booking and frees the old slot; cancel frees the table', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asUser(staffId, (c) => c.query(
      'select modify_booking_atomic($1,$2::date,$3,4,$4,null,null)',
      [booking2, tomorrow, '20:00', 'T3']));
    const { rows: mod } = await pool.query(
      'select booking_time, table_no from public.bookings where id=$1', [booking2]);
    expect(mod[0].booking_time).toBe('20:00'); // stored exactly as sent (HH:MM)

    // T3 @19:00 must now be bookable again
    const rebook = await asUser(staffId, (c) => c.query(
      'select create_booking_atomic($1,$2,$3,null,$4::date,$5,4,null,$6,null,null) as r',
      [cafeId, staffId, 'Audit Staff', tomorrow, '19:00', 'T3']));
    await asUser(staffId, (c) => c.query('select cancel_booking_atomic($1,$2)', [rebook.rows[0].r, 'audit cleanup']));

    // cancel booking1, then T1@19:00 is bookable again
    await asUser(custId, (c) => c.query('select cancel_booking_atomic($1,$2)', [booking1, 'audit test']));
    const again = await asUser(custId, (c) => c.query(
      'select create_booking_atomic($1,$2,$3,null,$4::date,$5,2,null,$6,null,null) as r',
      [cafeId, custId, 'Audit Cust', tomorrow, '19:00', 'T1']));
    booking1 = String(again.rows[0].r);
  });

  it('check-in (staff action) then complete a booking', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asUser(ownerId, (c) => c.query('select check_in_booking($1)', [booking1]));
    const { rows: ci } = await pool.query('select status from public.bookings where id=$1', [booking1]);
    expect(ci[0].status).toBe('checked_in');
    await asUser(ownerId, (c) => c.query('select complete_booking($1)', [booking1]));
    const { rows: done } = await pool.query('select status from public.bookings where id=$1', [booking1]);
    expect(done[0].status).toBe('completed');
  });

  // ═══ 6 · LOYALTY REDEMPTION ═════════════════════════════════════════
  it('redeem deducts points and pends; approve redeems; others\' owners are unauthorised', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows: reward } = await pool.query(
      `insert into public.loyalty_rewards (cafe_id, title, required_points, kind, metadata, active)
       values ($1,'Free Latte',30,'points','{}',true) returning id`, [cafeId]);
    const red = await asUser(custId, (c) => c.query('select redeem_reward($1) as r', [reward[0].id]));
    const redemption = red.rows[0].r;
    expect(redemption.code ?? redemption.redemption_code).toBeTruthy();
    const { rows: pts } = await pool.query(
      'select loyalty_points from public.loyalty_memberships where cafe_id=$1 and customer_user_id=$2',
      [cafeId, custId]);
    expect(pts[0].loyalty_points).toBe(0);

    await expectThrow(
      asUser(custId, (c) => c.query('select redeem_reward($1)', [reward[0].id])), /not enough points/i);
    await expectThrow(
      asUser(staffId, (c) => c.query('select approve_redemption($1)', [redemption.id])), /not authorised/i);
    await asUser(ownerId, (c) => c.query('select approve_redemption($1)', [redemption.id]));
    const { rows: r } = await pool.query("select status from public.reward_redemptions where id=$1", [redemption.id]);
    expect(r[0].status).toBe('redeemed');
  });

  // ═══ 7 · KDS ════════════════════════════════════════════════════════
  it('KDS: wrong PIN rejected, right PIN pairs, device scoped to its cafe only', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asUser(ownerId, (c) => c.query("select kds_set_credentials($1,'AUDIT-KDS','432187')", [cafeId]));

    // Clear this run's pairing-limiter rows — every suite run writes one
    // failed attempt for this fixed identifier and the 15-min lockout
    // eventually trips (product working as designed).
    await pool.query("delete from public.kds_pairing_attempts where identifier = 'audit-runner-1'");

    // Wrong PIN returns in-band {"error": ...} (2026-09 fix: RAISE rolled
    // back the attempt log, silently disabling the brute-force limiter).
    const wrongPin = await asAnon(async (c) => {
      const r = await c.query("select kds_pair_device_v3(null,'9999',$1,'audit-kds','audit-runner-1') as out", [slug]);
      return r.rows[0].out as { error?: string };
    });
    expect(wrongPin.error).toMatch(/invalid pin/i);

    const pair = await asAnon((c) => c.query(
      "select kds_pair_device_v3(null,'432187',$1,'audit-kds','audit-runner-2') as r", [slug]));
    const token = pair.rows[0].r.device_token ?? pair.rows[0].r.token;
    expect(token).toBeTruthy();

    // a live order for the board. The board serves only payment-RESOLVED
    // orders (2026-10-01: abandoned pre-method orders are unconfirmed, not
    // kitchen work), so mark this one as a counter/cash order.
    const items = JSON.stringify([{ menu_item_id: latteId, quantity: 1 }]);
    const live = await asUser(staffId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Staff',null,null,'app',null,$3::jsonb,null) as r",
      [cafeId, staffId, items]));
    await asUser(staffId, (c) => c.query("select set_payment_method($1,'cash')", [live.rows[0].r.id]));

    const board = await asAnon((c) => c.query('select kds_get_orders($1) as r', [token]));
    const boardOrders = JSON.parse(JSON.stringify(board.rows[0].r));
    const flat = JSON.stringify(boardOrders);
    expect(flat).toContain(live.rows[0].r.id);
    // and an unconfirmed (no method) order is NOT kitchen work:
    const ghost = await asUser(staffId, (c) => c.query(
      "select place_order_and_update_loyalty($1,$2,'Audit Ghost',null,null,'app',null,$3::jsonb,null) as r",
      [cafeId, staffId, items]));
    const ghostBoard = await asAnon((c) => c.query('select kds_get_orders($1) as r', [token]));
    expect(JSON.stringify(ghostBoard.rows[0].r)).not.toContain(ghost.rows[0].r.id);
    // Owner confirms the cancellation (no auto-cancel anywhere).
    await asUser(ownerId, (c) => c.query("select cancel_order_by_staff($1)", [ghost.rows[0].r.id]));
    // cafe-scoped: no foreign cafe ids leak (compare against Aurora)
    const { rows: aurora } = await pool.query("select id from public.cafes where name='Aurora Coffee'");
    if (aurora[0]) expect(flat).not.toContain(aurora[0].id);

    await asAnon((c) => c.query("select kds_act_on_order($1,$2,'accept')", [token, live.rows[0].r.id]));
    const { rows: st } = await pool.query('select status from public.orders where id=$1', [live.rows[0].r.id]);
    expect(st[0].status).toBe('accepted');

    await expectThrow(
      asAnon((c) => c.query("select kds_act_on_order($1,$2,'accept')", ['deadbeef', live.rows[0].r.id])),
      /invalid kds device/i);
  });

  // ═══ 8 · STAFF ══════════════════════════════════════════════════════
  it('staff join via invite code, clock in/out, invite max-uses enforced', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await pool.query(
      `insert into public.cafe_staff_codes (cafe_id, code, token, role, active, max_uses, created_by)
       values ($1,'AUDIT-STAFF',encode(gen_random_bytes(16),'hex'),'runner',true,1,$2)`, [cafeId, ownerId]);

    await asUser(staffId, (c) => c.query("select join_staff_with_code('audit-staff','Audit Staff')"));
    const { rows: s } = await pool.query(
      "select role, status from public.cafe_staff where cafe_id=$1 and user_id=$2", [cafeId, staffId]);
    expect(s[0].role).toBe('runner');
    expect(s[0].status).toBe('active');

    await asUser(staffId, (c) => c.query('select clock_in()'));
    const on = await asUser(staffId, (c) => c.query('select is_on_shift(auth.uid(), $1) as on', [cafeId]));
    expect(on.rows[0].on).toBe(true);
    await asUser(staffId, (c) => c.query('select clock_out(null)'));
    const off = await asUser(staffId, (c) => c.query('select is_on_shift(auth.uid(), $1) as on', [cafeId]));
    expect(off.rows[0].on).toBe(false);

    // invite exhausted (max_uses 1) — in-band error since the 2026-09 fix
    const exhausted = await asUser(custId, async (c) => {
      const r = await c.query("select join_staff_with_code('AUDIT-STAFF','Nope') as out");
      return r.rows[0].out as { error?: string };
    });
    expect(exhausted.error).toMatch(/invalid or expired invite/i);
  });

  // ═══ 9 · RLS TENANT-ISOLATION MATRIX (raw table access) ═════════════
  it('another cafe owner sees nothing of ours and cannot touch our menu', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const rajOwner = otherOwnerId;

    await asAuthed(rajOwner, async (c) => {
      const o = await c.query('select count(*)::int as n from public.orders where cafe_id = $1', [cafeId]);
      expect(o.rows[0].n).toBe(0);
      const b = await c.query('select count(*)::int as n from public.bookings where cafe_id = $1', [cafeId]);
      expect(b.rows[0].n).toBe(0);
      // v2: tables are NO LONGER public-read (v1's USING true policy dropped).
      // Booking availability flows through get_available_tables_for_booking,
      // so raw floor state isn't exposed — a foreign owner sees NOTHING.
      const t = await c.query('select count(*)::int as n from public.tables where cafe_id = $1', [cafeId]);
      expect(t.rows[0].n).toBe(0);
      const u = await c.query('update public.menu_items set name = $$hacked$$ where id = $1', [latteId]);
      expect(u.rowCount).toBe(0);
    });
  });

  it('customers see only their own orders; staff cannot write menus', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asAuthed(custId, async (c) => {
      const mine = await c.query('select distinct customer_user_id from public.orders where cafe_id = $1', [cafeId]);
      expect(mine.rows.every((r) => r.customer_user_id === custId)).toBe(true);
    });
    await asAuthed(staffId, async (c) => {
      await expectThrow(
        c.query("insert into public.menu_items (cafe_id, name, category, price, available) values ($1,'Hack','x',1,true)", [cafeId]),
        /policy|permission/i);
    });
  });

  it('anon sees public menus of onboarded cafes only, and no orders at all', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    await asAnon(async (c) => {
      // orders policies reference `cafes`, which anon has no grant for, so a
      // raw anon count errors out instead of leaking rows — either outcome
      // proves isolation.
      let leaked: number | null = null;
      let denied = false;
      try {
        const o = await c.query('select count(*)::int as n from public.orders');
        leaked = o.rows[0].n;
      } catch {
        denied = true;
      }
      expect(denied || leaked === 0).toBe(true);
      // The audit cafe is NOT onboarded → its items must be invisible
      const items = await c.query('select count(*)::int as n from public.menu_items where cafe_id = $1', [cafeId]);
      expect(items.rows[0].n).toBe(0);
      // The OTHER onboarded cafe's items ARE public. Raw `cafes` is not
      // granted to anon by design; the app reads the cafes_safe view.
      const aur = await c.query(
        "select count(*)::int as n from public.menu_items where cafe_id = (select id from public.cafes_safe where onboarding_completed and id <> $1 limit 1)",
        [cafeId]);
      expect(aur.rows[0].n).toBeGreaterThan(0);
    });
  });
});
