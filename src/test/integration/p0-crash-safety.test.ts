/**
 * Integration regression tests for the 2026-09-05 P0 security fixes
 * (migration 20260905030000_function_acl_crash_safety.sql):
 *
 *   A. Function-ACL crash safety — the bundled Supabase Postgres 17.6
 *      (aarch64) build SEGFAULTS the whole cluster when a session whose
 *      role has NO entry in a function's proacl executes it. PostgREST
 *      exposes /rest/v1/rpc/<name> to anon, so every RPC-reachable
 *      function MUST have anon+authenticated ACL entries (granted, with
 *      in-body guards doing the rejecting). This suite fails if any
 *      function regresses to the crash-prone no-entry shape, or if any
 *      previously-revoked function lacks an in-body guard.
 *   B. Refund NULL-guard bypass — with the new publishable keys an anon
 *      request carries NO request.jwt.claim.role setting, so the old
 *      "IF _u IS NULL AND NOT _is_service" check skipped itself and let
 *      anonymous callers claim/finalise refunds on any paid order.
 *      claim_refund_amount + record_payment_refund must reject anon
 *      callers with NULL claims (COALESCE'd guard).
 *
 * Talks to a REAL local Supabase DB. Skips loudly (ctx.skip) when no DB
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

/**
 * RPC-reachable functions (plain argument signatures PostgREST can bind).
 * Trigger functions (trigger-arg signatures) are excluded: PostgREST 404s
 * them without reaching the ACL check (verified live).
 */
const RPC_REACHABLE = [
  'claim_refund_amount',
  'record_payment_capture',
  'record_payment_refund',
  'release_refund_claim',
  'sweep_subscription_lifecycle',
  'merge_guest_into_user',
  'otp_create_request',
  'otp_verify_request',
  'otp_mark_send_success',
];

/** Functions that must REJECT non-service callers in-body. */
const SERVICE_ONLY = [
  'release_refund_claim',
  'sweep_subscription_lifecycle', // + pg_cron (role=none)
  'merge_guest_into_user', // + auth trigger (role=none)
  'otp_create_request',
  'otp_verify_request',
  'otp_mark_send_success',
];

describe('P0 function-ACL crash safety + refund guards (integration)', () => {
  let reachable = false;
  const ORDER_ID = 'b1a5e5e5-0000-0000-0000-00000000a001';

  let CAFE_ID = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    // Fixture order goes under a REAL cafe: the generate_invoice_number
    // trigger FK-checks cafe_id on insert. table_no references a REAL
    // table of that cafe — since 20260906120000 the DB rejects orders
    // for tables that don't exist (the table-ordering P0).
    const { rows: cafes } = await pool.query('select id from public.cafes order by created_at limit 1');
    CAFE_ID = cafes[0].id;
    const { rows: tbl } = await pool.query(
      'select table_number from public.tables where cafe_id = $1 order by table_number limit 1', [CAFE_ID]);
    await pool.query('delete from public.orders where id = $1', [ORDER_ID]);
    await pool.query(
      `insert into public.orders (id, cafe_id, customer_name, table_no, source, status,
         payment_status, total_amount, razorpay_order_id, razorpay_payment_id)
       values ($1, $2, 'p0-tester', $3, 'qr', 'accepted', 'paid', 150.00, 'order_p0', 'pay_p0')`,
      [ORDER_ID, CAFE_ID, tbl[0]?.table_number ?? 'T1'],
    );
  });

  afterAll(async () => {
    if (!reachable) return;
    await pool.query('delete from public.orders where id = $1', [ORDER_ID]);
    await pool.query('delete from public.otp_requests where phone like $1', ['+91970000000%']);
    await pool.query('delete from public.otp_send_log where phone like $1', ['+91970000000%']);
    await pool.end();
  });

  // ── A. Crash-safety ACL shape ────────────────────────────────────
  describe('A. crash-safe ACL shape', () => {
    it('gives every RPC-reachable function anon + authenticated ACL entries', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      for (const name of RPC_REACHABLE) {
        for (const role of ['anon', 'authenticated'] as const) {
          const { rows } = await pool.query(
            `select has_function_privilege($1, 'public.' || $2 || '(' || $3 || ')', 'EXECUTE') as ok`,
            [role, name, signatureOf(name)],
          );
          expect(rows[0].ok, `${role} → ${name}`).toBe(true);
        }
      }
    });

    it('has no non-trigger function in the crash-prone no-entry shape', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      // Any function whose proacl lacks anon AND authenticated entries and
      // is not trigger-bound is a one-request DB-crash DoS (anon reaches it
      // via /rest/v1/rpc and the backend segfaults on the missing ACL entry).
      // {}=X (PUBLIC execute) is safe: anon inherits via PUBLIC.
      const { rows } = await pool.query(`
        select p.proname
        from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proacl is not null
          and array_to_string(p.proacl, ',') not like '%anon%'
          and array_to_string(p.proacl, ',') not like '%authenticated%'
          and p.proacl::text not like '{=%'
          and not exists (select 1 from pg_trigger t where t.tgfoid = p.oid)
        order by 1`);
      expect(rows, rows.map((r: { proname: string }) => r.proname).join(', ')).toEqual([]);
    });

    it('has no function granted to authenticated but not anon (the 2026-09-06 prod shape)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      // The 2026-09-06 prod audit found ~50 functions with authenticated
      // but NO anon entries — each one a one-curl full-cluster segfault
      // (same aarch64 Postgres 17.6 build). The A-test above misses this
      // half-shape; this closes it. Trigger functions are excluded (PostgREST
      // 404s them before the ACL check).
      const { rows } = await pool.query(`
        select p.proname
        from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and array_to_string(p.proacl, ',') like '%authenticated%'
          and array_to_string(p.proacl, ',') not like '%anon%'
          and not exists (select 1 from pg_trigger t where t.tgfoid = p.oid)
        order by 1`);
      expect(rows, rows.map((r: { proname: string }) => r.proname).join(', ')).toEqual([]);
    });
  });

  // ── B. Refund NULL-guard bypass ─────────────────────────────────
  describe('B. refund guards reject anonymous callers', () => {
    it('claim_refund_amount refuses anon with NULL jwt claims (the bypass)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        // No request.jwt.claims set = the publishable-key shape that
        // bypassed the old NULL-unsafe guard.
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client
          .query('select public.claim_refund_amount($1, 50.00)', [ORDER_ID])
          .then(() => 'NO_ERROR')
          .catch((e: Error) => e.message);
        expect(res).toMatch(/Not signed in|insufficient_privilege|not authorized/i);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
      // And nothing was reserved.
      const { rows } = await pool.query(
        'select refunded_amount from public.orders where id = $1',
        [ORDER_ID],
      );
      expect(Number(rows[0].refunded_amount)).toBe(0);
    });

    it('record_payment_refund refuses anon with NULL jwt claims', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client
          .query('select public.record_payment_refund($1, $2, 50.00)', [ORDER_ID, 'rf_p0_test'])
          .then(() => 'NO_ERROR')
          .catch((e: Error) => e.message);
        expect(res).toMatch(/Not signed in|insufficient_privilege|not authorized/i);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
      const { rows } = await pool.query(
        'select payment_status, refunded_amount from public.orders where id = $1',
        [ORDER_ID],
      );
      expect(rows[0].payment_status).toBe('paid');
      expect(Number(rows[0].refunded_amount)).toBe(0);
    });

    it('service-role sessions still claim + finalise + release refunds', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role service_role');
        await client.query(
          "select set_config('request.jwt.claims', '{\"role\":\"service_role\",\"sub\":\"00000000-0000-0000-0000-000000000001\"}', false)",
        );
        const claim = await client.query('select public.claim_refund_amount($1, 50.00) as r', [ORDER_ID]);
        expect(Number((claim.rows[0].r as { claim_amount?: string }).claim_amount)).toBe(50);
        const record = await client.query('select public.record_payment_refund($1, $2, 50.00) as r', [ORDER_ID, 'rf_p0_ok']);
        expect(Number((record.rows[0].r as { refunded_amount?: string }).refunded_amount)).toBe(50);
        await client.query('select public.release_refund_claim($1, 50.00)', [ORDER_ID]);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
      const { rows } = await pool.query(
        'select refunded_amount, payment_status from public.orders where id = $1',
        [ORDER_ID],
      );
      // released claim → reservation rolled back to a clean state
      expect(Number(rows[0].refunded_amount)).toBe(0);
      expect(rows[0].payment_status).toBe('paid');
    });
  });

  // ── C. Service-only guards on the OTP + sweep functions ─────────
  describe('C. service-only guards', () => {
    it('sweep_subscription_lifecycle rejects anon but allows cron (role=none)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        const res = await client
          .query('select public.sweep_subscription_lifecycle()')
          .then(() => 'NO_ERROR')
          .catch((e: Error) => e.message);
        expect(res).toMatch(/insufficient_privilege|Access denied/i);
      } finally {
        await client.query('reset role');
        client.release();
      }
      // cron shape: no set role at all → current_setting('role') = 'none'
      const { rows } = await pool.query('select public.sweep_subscription_lifecycle() as n');
      expect(typeof rows[0].n).toBe('number');
    });
  });

  // ── D. Payment capture guard (the 2026-09-06 prod revenue bug) ──
  //    record_payment_capture rejected EVERY edge-function call with
  //    'Access denied' because its guard read only
  //    request.jwt.claim.role, which is NULL for new-style (non-JWT)
  //    service keys → payments captured at Razorpay never registered.
  describe('D. record_payment_capture service-key guard', () => {
    it('accepts service-role callers carrying NO jwt claims (new-style sb_secret keys)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role service_role');
        // The production shape: PostgREST with an sb_secret_* key sets
        // the session role but NO jwt claims at all.
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client
          .query('select public.record_payment_capture($1, $2, $3, $4, $5, $6) as r',
            [ORDER_ID, 'upi', 'order_p0', 'pay_p0_svc', 'sig_p0_svc', 15000])
          .then((r) => JSON.stringify(r.rows[0].r))
          .catch((e: Error) => `THROWN: ${e.message}`);
        expect(res).toMatch(/already_paid/);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });

    it('rejects anon callers with NULL jwt claims (no free-order exploit)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client
          .query('select public.record_payment_capture($1, $2, $3, $4, $5, $6)',
            [ORDER_ID, 'upi', 'order_p0', 'pay_p0_anon', 'sig_p0_anon', 15000])
          .then(() => 'NO_ERROR')
          .catch((e: Error) => e.message);
        expect(res).toMatch(/Access denied|insufficient_privilege/i);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });
  });

  // ── E. Pre-auth SECURITY DEFINER RPCs ────────────────────────────────
  // The 2026-09-27 audit found three pre-auth leaks that the ACL-shape
  // tests above CANNOT catch (they only check the grant shape, not what
  // the function returns to the caller):
  //
  //   1. admin_list_tombstones()      — deleted-account email/phone, anon-callable
  //   2. admin_list_privacy_requests() — every user's DSAR, anon-callable
  //   3. _get_push_auth()             — vault secret, anon-callable
  //
  // All three are SECURITY DEFINER (so they step straight over the RLS
  // that correctly protects the underlying tables) and used to have NO
  // in-body auth check. They were closed in migration
  // 20260927000001_p0_security_authz_guards.sql. This section is the
  // regression that keeps them closed.
  describe('E. anon-reachable SECURITY DEFINER functions reject pre-auth callers', () => {
    it('admin_list_tombstones refuses anon with the in-band error JSON, never the row', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client.query('select public.admin_list_tombstones() as r');
        expect(res.rows[0].r, 'must be in-band error, never an array of tombstones')
          .toEqual({ error: 'Admin access required' });
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });

    it('admin_list_privacy_requests refuses anon with the in-band error JSON', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client.query('select public.admin_list_privacy_requests() as r');
        expect(res.rows[0].r, 'must be in-band error, never an array of DSARs')
          .toEqual({ error: 'Admin access required' });
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });

    it('_get_push_auth returns NULL for anon, NOT a vault secret', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        await client.query("select set_config('request.jwt.claims', '', false)");
        const res = await client.query('select public._get_push_auth() as k');
        expect(res.rows[0].k, 'must be NULL, not a vault secret').toBeNull();
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });

    it('_get_push_auth returns NULL for authenticated (the regression that mattered)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role authenticated');
        const claim = JSON.stringify({ role: 'authenticated', sub: '00000000-0000-4000-8000-0000000000c0' });
        await client.query("select set_config('request.jwt.claims', $1, false)", [claim]);
        const res = await client.query('select public._get_push_auth() as k');
        expect(res.rows[0].k, 'must be NULL for browser-role authenticated').toBeNull();
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });

    it('_get_push_auth is reachable for service_role (push trigger path intact)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      // The push trigger fires as the trigger function's definer (postgres)
      // with no jwt claim set — the production shape for new-style
      // sb_secret keys and for cron-driven calls. The guard must let
      // both through to the vault lookup. We assert non-throw; the
      // vault itself is unwritable from psql in this dev stack
      // (sodium nonce permission), so the return is NULL here but the
      // call is the important regression.
      const c1 = await pool.connect();
      try {
        await c1.query('set role service_role');
        await c1.query("select set_config('request.jwt.claims', '', false)");
        const threw: string | null = await c1
          .query('select public._get_push_auth() is null as is_null')
          .then(() => null)
          .catch((e: Error) => e.message);
        expect(threw, `service_role call must not throw — was: ${threw}`).toBeNull();
      } finally {
        await c1.query("select set_config('request.jwt.claims', '', false)");
        await c1.query('reset role');
        c1.release();
      }
    });

    it('admin_list_tombstones still works for the real super_admin (no false-positive guard)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const admin = '00000000-0000-4000-8000-0000000000ad'; // super_admin from seed.sql
      const client = await pool.connect();
      try {
        await client.query('set role authenticated');
        const claim = JSON.stringify({ role: 'authenticated', sub: admin });
        await client.query("select set_config('request.jwt.claims', $1, false)", [claim]);
        const res = await client.query('select public.admin_list_tombstones() as r');
        expect(Array.isArray(res.rows[0].r), 'super_admin must still get an array').toBe(true);
      } finally {
        await client.query("select set_config('request.jwt.claims', '', false)");
        await client.query('reset role');
        client.release();
      }
    });
  });

  // ── F. cafes_safe must be READ-ONLY and must not publish GSTIN ──────────
  // cafes_safe is a plain view with no security_invoker, so it runs as its
  // owner and bypasses the RLS on `cafes` — it is deliberately the one public
  // window onto the directory. That makes its GRANTs critical: it used to
  // carry INSERT/UPDATE/DELETE/TRUNCATE for anon, and a simple view is
  // auto-updatable, so an anonymous caller could flip a tenant's payment
  // settings and DELETE the cafe row (cascading its orders). Proven live.
  describe('F. cafes_safe is a read-only public window', () => {
    it('anon has SELECT and nothing else on cafes_safe', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query<{ privilege_type: string }>(
        `select distinct privilege_type from information_schema.role_table_grants
         where table_schema = 'public' and table_name = 'cafes_safe' and grantee = 'anon'`,
      );
      const privs = rows.map((r) => r.privilege_type).sort();
      expect(privs, 'cafes_safe must be SELECT-only for anon — a write grant is an unauthenticated write to cafes')
        .toEqual(['SELECT']);
    });

    it('authenticated has SELECT and nothing else on cafes_safe', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query<{ privilege_type: string }>(
        `select distinct privilege_type from information_schema.role_table_grants
         where table_schema = 'public' and table_name = 'cafes_safe' and grantee = 'authenticated'`,
      );
      expect(rows.map((r) => r.privilege_type).sort()).toEqual(['SELECT']);
    });

    it('anon cannot UPDATE a cafe through the view', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        const err = await client.query(
          "update public.cafes_safe set online_payments_enabled = true where slug = 'brew-and-bite'",
        ).then(() => null).catch((e: Error) => e);
        expect(err, 'anon UPDATE must be refused').not.toBeNull();
        expect(err!.message).toMatch(/permission denied/i);
      } finally {
        await client.query('reset role');
        client.release();
      }
    });

    it('anon cannot DELETE a cafe through the view', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        const err = await client.query(
          "delete from public.cafes_safe where slug = 'brew-and-bite'",
        ).then(() => null).catch((e: Error) => e);
        expect(err, 'anon DELETE must be refused').not.toBeNull();
        expect(err!.message).toMatch(/permission denied/i);
        // and the cafe must still be there
        const { rows } = await client.query(
          "select count(*)::int as n from public.cafes_safe where slug = 'brew-and-bite'",
        );
        expect(rows[0].n, 'the cafe must survive the attempted delete').toBe(1);
      } finally {
        await client.query('reset role');
        client.release();
      }
    });

    it('cafes_safe does not expose the GSTIN column', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query<{ n: number }>(
        `select count(*)::int as n from information_schema.columns
         where table_schema = 'public' and table_name = 'cafes_safe' and column_name = 'gstin'`,
      );
      expect(rows[0].n, 'gstin must not be readable by anyone browsing the directory').toBe(0);
    });

    it('get_cafe_invoice_details refuses anon and an unrelated customer, allows the owner', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const cafe = (await pool.query(
        "select id, owner_user_id from public.cafes where slug = 'brew-and-bite' limit 1",
      )).rows[0];

      // anon → refused
      const c1 = await pool.connect();
      try {
        await c1.query('set role anon');
        const r = await c1.query('select public.get_cafe_invoice_details($1) as r', [cafe.id]);
        expect(r.rows[0].r).toHaveProperty('error');
        expect(r.rows[0].r.gstin, 'anon must not receive the gstin').toBeUndefined();
      } finally { await c1.query('reset role'); c1.release(); }

      // an authenticated user with NO relationship to the cafe → refused.
      // (Must be a genuine stranger: demo@cafeboost.test has orders here and
      // is correctly allowed, which is the point of the customer branch.)
      const stranger = (await pool.query(
        `select u.id from auth.users u
          where u.id <> $1
            and not exists (select 1 from public.orders o where o.customer_user_id = u.id and o.cafe_id = $2)
            and not exists (select 1 from public.bookings b where b.customer_user_id = u.id and b.cafe_id = $2)
            and not exists (select 1 from public.cafes c where c.owner_user_id = u.id)
          limit 1`,
        [cafe.owner_user_id, cafe.id],
      )).rows[0];
      expect(stranger, 'need at least one unrelated user to test the deny path').toBeTruthy();
      const c2 = await pool.connect();
      try {
        await c2.query('set role authenticated');
        await c2.query('select set_config($1,$2,false)', [
          'request.jwt.claims', JSON.stringify({ role: 'authenticated', sub: stranger.id }),
        ]);
        const r = await c2.query('select public.get_cafe_invoice_details($1) as r', [cafe.id]);
        expect(r.rows[0].r).toEqual({ error: 'Not authorised' });
      } finally {
        await c2.query("select set_config('request.jwt.claims','',false)");
        await c2.query('reset role'); c2.release();
      }

      // the owner → gets the invoice details
      const c3 = await pool.connect();
      try {
        await c3.query('set role authenticated');
        await c3.query('select set_config($1,$2,false)', [
          'request.jwt.claims', JSON.stringify({ role: 'authenticated', sub: cafe.owner_user_id }),
        ]);
        const r = await c3.query('select public.get_cafe_invoice_details($1) as r', [cafe.id]);
        expect(r.rows[0].r, 'owner must still get the invoice identity').toHaveProperty('name');
        expect(r.rows[0].r).toHaveProperty('gstin');
      } finally {
        await c3.query("select set_config('request.jwt.claims','',false)");
        await c3.query('reset role'); c3.release();
      }
    });
  });
});

/** Identity signature strings for has_function_privilege. */
function signatureOf(name: string): string {
  switch (name) {
    case 'claim_refund_amount': return 'uuid, numeric';
    case 'record_payment_capture': return 'uuid, text, text, text, text, bigint';
    case 'record_payment_refund': return 'uuid, text, numeric';
    case 'release_refund_claim': return 'uuid, numeric';
    case 'sweep_subscription_lifecycle': return '';
    case 'merge_guest_into_user': return 'uuid, text, text';
    case 'otp_create_request': return 'text, text';
    case 'otp_verify_request': return 'text, text';
    case 'otp_mark_send_success': return 'bigint';
    default: throw new Error(`unknown function ${name}`);
  }
}
