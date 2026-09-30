/**
 * Integration regression tests for phone-OTP login
 * (migration 20260905020000_phone_otp_login.sql + otp-send / otp-verify
 * edge functions):
 *
 *   A. Storage isolation — anon/authenticated get NOTHING on
 *      otp_requests / otp_send_log (zero policies; service_role only).
 *      Without this, any signed-in client could read (hashed) codes or
 *      mint its own via the RPCs.
 *   B. RPC grants — otp_create_request / otp_verify_request are executable
 *      by service_role ONLY. anon + authenticated must get
 *      "permission denied".
 *   C. otp_create_request rate limits (20260905040000, phone-only auth) —
 *      5 sends / rolling 60s per phone (no separate 15-min window),
 *      30 per device fingerprint / hour, and code hygiene (6 digits, raw
 *      code only via RPC, single unconsumed row).
 *   D. otp_verify_request limiter — 5 wrong attempts burn the code, and
 *      a consumed code never verifies twice.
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

/** Issue a code as the edge function would (service-role path). */
async function createRequest(phone: string, identifier?: string) {
  const { rows } = await pool.query('select public.otp_create_request($1, $2) as r', [phone, identifier ?? null]);
  return rows[0].r as { ok?: boolean; error?: string; code?: string; log_id?: number; request_id?: string };
}

async function verifyRequest(phone: string, code: string) {
  const { rows } = await pool.query('select public.otp_verify_request($1, $2) as r', [phone, code]);
  return rows[0].r as { ok?: boolean; error?: string };
}

describe('Phone-OTP login (integration)', () => {
  let reachable = false;
  // Unique-per-run suffix: vitest runs test FILES in parallel and the
  // rate limits are keyed on phone/fingerprint, so reusing fixed numbers
  // across runs (or colliding with other suites) would trip cooldowns.
  // E.164 valid test numbers: +9197 + 8 more digits (12 total).
  //
  // The suffix must be RANDOM, not time-derived. `Date.now() % 1e8` only
  // advances its leading digits every ~1000s, so a whole hour of runs produced
  // the SAME numbers — and otp_send_log is retained for a day and keyed on
  // exactly these. The "30 requests / hour per fingerprint" case then tripped
  // against itself, failing at a different index on each run (12/30, 2/30) while
  // passing in isolation. Random per run makes collisions impossible.
  const SFX = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10)).join('');
  const PH = `+9197${SFX.slice(0, 7)}1`;
  const FP = `test-fp-${SFX}`;

  const createdUserIds: string[] = [];

  beforeAll(async () => {
    try {
      await pool.query('select 1');
      reachable = true;
    } catch {
      console.warn('[integration] no local Supabase DB at', DB_URL, '— skipping');
      return;
    }
    // Isolate: wipe any earlier OTP rows for our test numbers.
    await pool.query('delete from public.otp_requests where phone like $1', ['+91970000%']);
    await pool.query('delete from public.otp_send_log where phone like $1', ['+91970000%']);
    // The platform-wide hourly budget (20260930000005) counts ALL send-log
    // rows — accumulated sends from repeated local suite runs or the E2E
    // specs in the same hour would legitimately refuse these tests. This is
    // a test-env-only purge; production keeps its rolling history.
    await pool.query('delete from public.otp_send_log where created_at > now() - interval \'1 hour\'');
  });

  afterAll(async () => {
    if (!reachable) return;
    await pool.query('delete from public.otp_requests where phone like $1', ['+91970000%']);
    await pool.query('delete from public.otp_send_log where phone like $1', ['+91970000%']);
    if (createdUserIds.length) {
      await pool.query('delete from auth.users where id = any($1)', [createdUserIds]);
    }
    await pool.end();
  });

  // ── A. Storage isolation ─────────────────────────────────────────
  describe('A. storage lockdown', () => {
    it('grants anon and authenticated nothing on otp_requests / otp_send_log', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query(`
        select grantee, table_name, privilege_type
        from information_schema.role_table_grants
        where table_schema = 'public'
          and table_name in ('otp_requests','otp_send_log')
        order by grantee, table_name`);
      // postgres (table owner) legitimately holds grants; the roles RLS
      // protects against must have NOTHING.
      const publicRoles = rows.filter((r: { grantee: string }) =>
        ['anon', 'authenticated', 'PUBLIC'].includes(r.grantee));
      expect(publicRoles).toEqual([]);
      expect(rows.some((r: { grantee: string }) => r.grantee === 'service_role')).toBe(true);
    });

    it('has zero RLS policies on both tables', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query(`
        select * from pg_policies
        where schemaname = 'public' and tablename in ('otp_requests','otp_send_log')`);
      expect(rows).toEqual([]);
    });

    it('keeps RLS enabled', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const { rows } = await pool.query(`
        select relname, relrowsecurity from pg_class
        where relname in ('otp_requests','otp_send_log')`);
      expect(rows).toHaveLength(2);
      expect(rows.every((r: { relrowsecurity: boolean }) => r.relrowsecurity)).toBe(true);
    });
  });

  // ── B. RPC execution — crash-safe pattern (grant + in-body guard) ──
  // The bundled Postgres 17.6 aarch64 build SEGFAULTS when a role with no
  // proacl entry executes a function, so these RPCs are granted to
  // anon/authenticated and reject inside the body (see migration
  // 20260905030000). Calling them as anon must return the in-band guard
  // error — NOT a code, NOT a crash.
  describe('B. service-role guard (crash-safe pattern)', () => {
    it('grants execute to anon + authenticated (ACL entries present)', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      for (const role of ['anon', 'authenticated'] as const) {
        for (const fn of ['public.otp_create_request(TEXT, TEXT)', 'public.otp_verify_request(TEXT, TEXT)', 'public.otp_mark_send_success(BIGINT)']) {
          const { rows } = await pool.query('select has_function_privilege($1, $2, $3) as ok', [role, fn, 'EXECUTE']);
          expect(rows[0].ok, `${role} → ${fn}`).toBe(true);
        }
      }
    });

    it('rejects anon callers in-band and mints NO code', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const client = await pool.connect();
      try {
        await client.query('set role anon');
        const { rows } = await client.query(
          "select public.otp_create_request('+919700000005', 'anon-probe') as r",
        );
        expect((rows[0].r as { error?: string }).error).toMatch(/not available/i);
      } finally {
        await client.query('reset role');
        client.release();
      }
      // No code row and no log row may exist for that phone.
      const reqs = await pool.query(
        "select count(*)::int as n from public.otp_requests where phone = '+919700000005'",
      );
      expect(reqs.rows[0].n).toBe(0);
      const logs = await pool.query(
        "select count(*)::int as n from public.otp_send_log where phone = '+919700000005'",
      );
      expect(logs.rows[0].n).toBe(0);
    });
  });

  // ── C. otp_create_request ───────────────────────────────────────
  describe('C. issuance + rate limits', () => {
    it('issues a 6-digit code and stores only a salted sha256 hash', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const r = await createRequest(PH);
      expect(r.ok).toBe(true);
      expect(r.code).toMatch(/^[0-9]{6}$/);
      const { rows } = await pool.query(
        'select code_hash, salt from public.otp_requests where id = $1',
        [r.request_id],
      );
      expect(rows[0].code_hash).not.toContain(r.code);
      expect(rows[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].salt).toMatch(/^[0-9a-f]{32}$/);
    });

    it('allows 5 sends / rolling 60s per phone, denies the 6th', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      // The rate-limit migration (20260905040000) removed the old 60s
      // cooldown + 3/15min window in favor of 5-per-60s. PH already got
      // its issuance code above ("issues a 6-digit code...") — that's 1.
      for (let i = 0; i < 4; i++) {
        const r = await createRequest(PH);
        expect(r.ok, `send ${i + 2} of 5 should pass`).toBe(true);
      }
      const sixth = await createRequest(PH);
      expect(sixth.error).toMatch(/too many codes|wait a minute/i);
    });

    it('caps 30 requests / hour per device fingerprint', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const fp = `fp30-${SFX}`;
      // 30 sends from one fingerprint, each on a DISTINCT phone so the
      // per-phone limit never interferes.
      for (let i = 0; i < 30; i++) {
        const p = `+9197${SFX.slice(0, 5)}${String(310 + i).padStart(3, '0')}`;
        const r = await createRequest(p, fp);
        expect(r.ok, `fingerprint send ${i + 1}/30 should pass`).toBe(true);
      }
      const blocked = await createRequest(`+9197${SFX.slice(0, 5)}${String(399).padStart(3, '0')}`, fp);
      expect(blocked.error).toMatch(/too many code requests/i);
    });

    it('supersedes: a fresh code invalidates the older unconsumed one', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const p = '+919700000099';
      await createRequest(p);
      // Back-to-back sends are allowed now (5/min) — no log manipulation
      // needed, this is exactly what a user resending looks like.
      const second = await createRequest(p);
      expect(second.ok).toBe(true);
      const active = await pool.query(
        'select count(*)::int as n from public.otp_requests where phone = $1 and consumed_at is null',
        [p],
      );
      expect(active.rows[0].n).toBe(1);
    });
  });

  // ── D. otp_verify_request ────────────────────────────────────────
  describe('D. verification limiter', () => {
    const p = `+9197${SFX.slice(0, 7)}8`;

    it('burns the code after 5 wrong attempts', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const issued = await createRequest(p);
      expect(issued.ok).toBe(true);
      // 5 wrong submissions (each returns decreasing attempts).
      for (let i = 0; i < 5; i++) {
        const r = await verifyRequest(p, '000000');
        // First 4 give "Invalid code... attempts left"; 5th burns it.
        expect(r.error).toMatch(/invalid code|too many wrong/i);
      }
      // Even the CORRECT code is now dead.
      const correct = await verifyRequest(p, issued.code!);
      expect(correct.error).toMatch(/too many wrong|no active code/i);
    });

    it('consumes a good code atomically — replay gets "already used"/"no active code"', async (ctx) => {
      if (!reachable) return ctx.skip('no local Supabase DB — run npm run supabase:start');
      const fresh = `+9197${SFX.slice(0, 7)}7`;
      const issued = await createRequest(fresh);
      expect(issued.ok).toBe(true);
      const good = await verifyRequest(fresh, issued.code!);
      expect(good.ok).toBe(true);
      const replay = await verifyRequest(fresh, issued.code!);
      expect(replay.error).toMatch(/no active code|already used/i);
    });
  });
});
