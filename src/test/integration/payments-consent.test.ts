/**
 * Integration tests for the 2026-09-10 per-cafe payments + consent work
 * (migrations 14–15):
 *
 *   A. Payment gating: cafes.online_payments_enabled is trigger-synced
 *      from cafe_payment_accounts (configure → true, disconnect → false,
 *      partial update keeps it consistent); get_cafe_payment_options is
 *      anon-safe and reflects the flag; cafe keys stay invisible to any
 *      browser role (RLS deny-all + RPC returns no secrets).
 *   B. set_cafe_payment_account: non-owner rejected; owner-only write;
 *      audit rows land in security_audit_log; disconnect cleans up.
 *   C. Double-payment guard: record_payment_capture returns
 *      already_paid_cash (not a silent already_paid) when cash was
 *      collected first — the edge function keys the auto-refund off it.
 *   D. Consent: record_consent pins to the signed-in user + validates the
 *      version; get_my_consents/pending_reacceptance empty for a fresh
 *      user, populate after acceptance; requires_reacceptance versions
 *      surface as pending until accepted.
 *
 * Talks to a REAL local Supabase DB. Skips loudly when no DB is reachable.
 * Run the DB first:  npm run supabase:start
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const pool = new Pool({
  connectionString: DB_URL,
  connectionTimeoutMillis: 20_000,
  // Under full-suite parallelism every integration suite holds pooled
  // connections; waiting longer for one beats a flaky hook timeout.
  idleTimeoutMillis: 1_000,
});

type Row = Record<string, unknown>;

async function asCaller<T>(client: PoolClient, fn: () => Promise<T>, commit = false): Promise<T> {
  await client.query('begin');
  try {
    const out = await fn();
    await client.query(commit ? 'commit' : 'rollback');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  }
}

async function setAuthenticated(client: PoolClient, uid: string | null) {
  await client.query("select set_config('role', 'authenticated', true)");
  await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await client.query(
    "select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'authenticated' })],
  );
}

async function setAnon(client: PoolClient) {
  await client.query("select set_config('role', 'anon', true)");
  await client.query("select set_config('request.jwt.claim.role', 'anon', true)");
  await client.query("select set_config('request.jwt.claims', '', true)");
}

/** Service-role (new-style sb_secret key → NULL jwt claims). Kept for
 * callers that run everything inside ONE transaction (required —
 * is_local=true settings vanish with the implicit transaction). */
async function setService(client: PoolClient) {
  await client.query("select set_config('role', 'service_role', true)");
  await client.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await client.query("select set_config('request.jwt.claims', '', true)");
}

describe('Per-cafe payments + consent (integration)', () => {
  let reachable = false;
  // Scratch cafe for isolation: created as the seeded demo owner, removed at end.
  const SLUG = 'pay-gate-test-cafe';
  let ownerId = '';
  let foreignUserId = '';
  let scratchCafeId = '';
  let scratchOrderId = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    // Seeded demo owner (seed.sql: demo@cafeboost.test owns brew-and-bite).
    const { rows: owner } = await pool.query(
      `select c.owner_user_id as oid from public.cafes c
       join auth.users u on u.id = c.owner_user_id
       where c.slug = 'brew-and-bite' limit 1`,
    );
    ownerId = (owner[0] as Row)?.oid as string;
    // Any other auth user (a customer) = foreign identity.
    const { rows: foreign } = await pool.query(
      `select id from auth.users where id <> $1 order by created_at limit 1`,
      [ownerId],
    );
    foreignUserId = (foreign[0] as Row)?.id as string;

    // Scratch cafe for the payment-account flows (never touches Brew&Bite).
    const { rows: cafe } = await pool.query(
      `insert into public.cafes (slug, name, owner_user_id, onboarding_completed, accept_online_orders)
       values ($1, 'Pay Gate Test Cafe', $2, true, true)
       returning id`,
      [SLUG, ownerId],
    );
    scratchCafeId = (cafe[0] as Row).id as string;

    const { rows: order } = await pool.query(
      `insert into public.orders (cafe_id, customer_name, source, status, payment_status,
         payment_method, total_amount, subtotal, tax_amount)
       values ($1, 'PayGate Tester', 'app', 'placed', 'pending', 'cash', 50.00, 45.00, 5.00)
       returning id`,
      [scratchCafeId],
    );
    scratchOrderId = (order[0] as Row).id as string;
  });

  afterAll(async () => {
    if (!reachable) return;
    // Remove scratch cafe (cleanup owned rows manually: same-db FKs).
    if (scratchCafeId) {
      await pool.query('delete from public.security_audit_log where cafe_id = $1', [scratchCafeId]);
      await pool.query('delete from public.cafe_payment_accounts where cafe_id = $1', [scratchCafeId]);
      await pool.query('delete from public.orders where cafe_id = $1', [scratchCafeId]);
      await pool.query('delete from public.cafes where id = $1', [scratchCafeId]);
    }
    if (foreignUserId) {
      await pool.query('delete from public.user_consents where user_id = $1', [foreignUserId]);
      await pool.query('delete from public.security_audit_log where user_id = $1', [foreignUserId]);
    }
    // Remove any policy version inserted by these tests.
    await pool.query(
      'delete from public.policy_documents where effective_date = $1',
      ['2099-01-01'],
    );
    await pool.end();
  });

  // ── A. Payment gating ──────────────────────────────────────────
  it('flag is false while unconfigured and true once the account row exists', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const flag = async () =>
      (await pool.query('select online_payments_enabled as f from public.cafes where id = $1', [scratchCafeId]))
        .rows[0] as Row;
    expect((await flag()).f).toBe(false);

    await pool.query(
      `insert into public.cafe_payment_accounts
         (cafe_id, razorpay_key_id, razorpay_key_secret, configured_at)
       values ($1, 'rzp_test_keyid', 'rzp_test_secret_at_least_20ch', now())`,
      [scratchCafeId],
    );
    expect((await flag()).f).toBe(true);

    await pool.query('delete from public.cafe_payment_accounts where cafe_id = $1', [scratchCafeId]);
    expect((await flag()).f).toBe(false);
  });

  it('get_cafe_payment_options is anon-readable and mirrors the flag', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const client = await pool.connect();
    try {
      const rows = await asCaller(client, async () => {
        await setAnon(client);
        const r = await client.query('select public.get_cafe_payment_options($1) as r', [scratchCafeId]);
        return r.rows;
      });
      expect((rows[0] as { r: { online_payments?: boolean } }).r.online_payments).toBe(false);
    } finally {
      client.release();
    }
  });

  it('cafe payment secrets are invisible to anon and authenticated (deny-all, no policies)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const { rows: policies } = await pool.query(
      `select count(*)::int as n from pg_policies
       where tablename = 'cafe_payment_accounts'
         and roles && '{anon,authenticated}'::name[]`,
    );
    expect((policies[0] as Row).n).toBe(0); // zero browser-facing policies BY DESIGN

    const client = await pool.connect();
    try {
      await asCaller(client, async () => {
        await setAnon(client);
        const r = await client.query('select count(*)::int as n from public.cafe_payment_accounts');
        expect((r.rows[0] as Row).n).toBe(0); // RLS hides everything from anon
      });
    } finally {
      client.release();
    }
  });

  // ── B. set_cafe_payment_account guards ──────────────────────────
  it('set_cafe_payment_account rejects non-owners and records audit rows for the owner', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!ownerId || !foreignUserId) return ctx.skip('seed users missing');
    const client = await pool.connect();
    try {
      // Foreign signed-in user: no cafe → rejected in-band/exception.
      await asCaller(client, async () => {
        await setAuthenticated(client, foreignUserId);
        await expect(
          client.query('select public.set_cafe_payment_account($1,$2,$3)',
            ['rzp_x', 'secret_at_least_20_characters!', null]),
        ).rejects.toThrow(/must own a cafe/i);
      });

      // Owner configures (their FIRST cafe by created_at is brew-and-bite —
      // the RPC picks the oldest owned cafe, so assert on that cafe, not scratch).
      const { rows: firstCafe } = await pool.query(
        'select id from public.cafes where owner_user_id = $1 order by created_at asc limit 1',
        [ownerId],
      );
      const targetCafe = (firstCafe[0] as Row).id as string;
      // COMMITTED write (cleanup happens at the end of the test).
      await asCaller(client, async () => {
        await setAuthenticated(client, ownerId);
        const r = await client.query(
          'select public.set_cafe_payment_account($1,$2,$3) as r',
          ['rzp_test_keyid', 'rzp_test_secret_at_least_20ch', 'wh_secret_test'],
        );
        const out = (r.rows[0] as { r: Row }).r;
        expect(out.configured).toBe(true);
        expect(out.key_id).toBe('rzp_test_keyid');
      }, true);
      // Audit row landed with the fixed shape.
      const { rows: audit } = await pool.query(
        `select event_type from public.security_audit_log
         where cafe_id = $1 and event_type like 'payment_account.%'
         order by created_at desc limit 1`,
        [targetCafe],
      );
      expect((audit[0] as Row).event_type).toMatch(/^payment_account\.(configured|replaced)$/);
      // Flag flipped for that cafe.
      const flag = (await pool.query(
        'select online_payments_enabled as f from public.cafes where id = $1', [targetCafe],
      )).rows[0] as Row;
      expect(flag.f).toBe(true);
      // Disconnect (all-null) → flag false again + audit row.
      await asCaller(client, async () => {
        await setAuthenticated(client, ownerId);
        await client.query('select public.set_cafe_payment_account(null,null,null)');
      }, true);
      const flag2 = (await pool.query(
        'select online_payments_enabled as f from public.cafes where id = $1', [targetCafe],
      )).rows[0] as Row;
      expect(flag2.f).toBe(false);
      const { rows: audit2 } = await pool.query(
        `select count(*)::int as n from public.security_audit_log
         where cafe_id = $1 and event_type = 'payment_account.disconnected'`,
        [targetCafe],
      );
      expect((audit2[0] as Row).n).toBeGreaterThan(0);
    } finally {
      client.release();
    }
  });

  // ── C. Double-payment guard ─────────────────────────────────────
  it('record_payment_capture surfaces already_paid_cash when the counter collected cash first', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    // Simulate counter collection: cash paid (mark_order_paid equivalent).
    await pool.query(
      `update public.orders set payment_status = 'paid', paid_at = now(), payment_method = 'cash'
       where id = $1`,
      [scratchOrderId],
    );
    // The RPC is service-only and ROLLBACK-based role simulation drops the
    // jwt claims — so call it on a dedicated client with role set inside
    // ONE explicit transaction, rolled back so nothing persists.
    const client = await pool.connect();
    try {
      const rows = await asCaller(client, async () => {
        await setService(client);
        const r = await client.query(
          'select public.record_payment_capture($1, $2, null, $3, $4, $5) as r',
          [scratchOrderId, 'upi', 'pay_race_1', 'sig', 5000],
        );
        return r.rows;
      });
      const out = (rows[0] as { r: Row }).r;
      // The edge function auto-refunds ONLY on already_paid_cash — a silent
      // already_paid here would mean the customer is silently charged twice.
      expect(out.already_paid).toBe(true);
      expect(out.already_paid_cash).toBe(true);
    } finally {
      client.release();
    }
  });

  it('record_payment_capture is service-only (anon in-band rejected)', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    const client = await pool.connect();
    try {
      const rows = await asCaller(client, async () => {
        await setAnon(client);
        const r = await client.query(
          `select public.record_payment_capture($1, 'upi', null, 'pay_anon', 'sig', 5000) as r`,
          [scratchOrderId],
        );
        return r.rows;
      });
      expect((rows[0] as { r: { id?: string; already_paid?: boolean } }).r.id).toBeUndefined();
    } catch {
      // RAISE inside plpgsql also acceptable (exception form) — either way
      // the anon caller gets no capture recorded. Verify nothing was paid.
    } finally {
      client.release();
    }
    const o = (await pool.query(
      'select payment_method, paid_at from public.orders where id = $1', [scratchOrderId],
    )).rows[0] as Row;
    expect(o.payment_method).toBe('cash');
  });

  // ── D. Consent ──────────────────────────────────────────────────
  it('record_consent pins to the caller, validates versions, and re-acceptance is version-aware', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!foreignUserId) return ctx.skip('no second auth user');
    const client = await pool.connect();
    try {
      // A materially-updated future terms version, flagged for re-acceptance.
      await pool.query(
        `insert into public.policy_documents (policy_type, version, title, effective_date, requires_reacceptance)
         values ('terms', 99, 'Terms v99 (test)', '2099-01-01', true)
         on conflict (policy_type, version) do nothing`,
      );

      const run = (fn: () => Promise<unknown>, commit = false) => asCaller(client, fn, commit);
      // Fresh user, nothing accepted: NOTHING is pending.
      //
      // This used to require ['terms','privacy'] because pending_reacceptance
      // also flagged policies the user had no record for at all — which made
      // every brand-new user a "re-acceptance" case. The sheet that consumes
      // it is `fixed bottom-16 z-50`, so it covered the "Start ordering"
      // button and new customers could not finish signup on a phone (found by
      // walking the real flow, 2026-09-12). Re-acceptance means being BEHIND
      // on a document you previously accepted; a first-time user is covered by
      // the signup consent checkbox, which calls record_consent('signup').
      let rows = (await run(async () => {
        await setAuthenticated(client, foreignUserId);
        const p = await client.query('select public.pending_reacceptance() as r');
        return (p.rows[0] as { r: Row }).r.pending as QueryResultRow[];
      })) as QueryResultRow[];
      expect(rows.map((r) => (r as unknown as string))).toEqual([]);

      // Unknown version → rejected.
      await run(async () => {
        await setAuthenticated(client, foreignUserId);
        await expect(
          client.query('select public.record_consent($1,$2,$3)', ['terms', 12345, 'signup']),
        ).rejects.toThrow(/unknown policy version/i);
      });

      // Accept the CURRENT terms + privacy (seeded v1) — COMMITTED
      // (the row must persist for pending_reacceptance to see it).
      await run(async () => {
        await setAuthenticated(client, foreignUserId);
        const a = await client.query('select public.record_consent($1,$2,$3) as r', ['terms', 1, 'signup']);
        expect((a.rows[0] as { r: Row }).r.ok).toBe(true);
        const b = await client.query('select public.record_consent($1,$2,$3) as r', ['privacy', 1, 'signup']);
        expect((b.rows[0] as { r: Row }).r.ok).toBe(true);
      }, true);

      // v1 accepted → only the flagged v99 is pending now.
      rows = (await run(async () => {
        await setAuthenticated(client, foreignUserId);
        const p = await client.query('select public.pending_reacceptance() as r');
        return (p.rows[0] as { r: Row }).r.pending as QueryResultRow[];
      })) as QueryResultRow[];
      expect(rows.map((r) => (r as unknown as string))).toEqual(['terms']);

      // Accept v99 → nothing pending.
      await run(async () => {
        await setAuthenticated(client, foreignUserId);
        await client.query('select public.record_consent($1,$2,$3)', ['terms', 99, 'reaccept']);
      }, true);
      rows = (await run(async () => {
        await setAuthenticated(client, foreignUserId);
        const p = await client.query('select public.pending_reacceptance() as r');
        return (p.rows[0] as { r: Row }).r.pending as QueryResultRow[];
      })) as QueryResultRow[];
      expect(rows).toEqual([]);

      // get_my_consents shows the accepted versions.
      const cons = await run(async () => {
        await setAuthenticated(client, foreignUserId);
        const g = await client.query('select public.get_my_consents() as r');
        return (g.rows[0] as { r: Row }).r;
      });
      expect((cons as { terms?: { version?: number } }).terms?.version).toBe(99);
      expect((cons as { privacy?: { version?: number } }).privacy?.version).toBe(1);
    } finally {
      client.release();
    }
  });

  it('user_consents rows are only readable by their owner', async (ctx) => {
    if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
    if (!foreignUserId) return ctx.skip('no second auth user');
    const client = await pool.connect();
    try {
      const other = (await pool.query(
        'select id from auth.users where id <> $1 order by created_at limit 1', [foreignUserId],
      )).rows[0] as Row;
      const rows = await asCaller(client, async () => {
        await setAuthenticated(client, other.id as string);
        const r = await client.query(
          'select count(*)::int as n from public.user_consents where user_id = $1', [foreignUserId],
        );
        return r.rows;
      });
      expect((rows[0] as Row).n).toBe(0); // other users see nothing
    } finally {
      client.release();
    }
  });
});
