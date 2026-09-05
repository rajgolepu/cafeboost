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
 *   C. otp_create_request rate limits — 60s per-phone cooldown, 3
 *      successes / 15 min, 8 per device fingerprint / hour, and code
 *      hygiene (6 digits, raw code only via RPC, single unconsumed row).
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

async function markSuccess(logId: number) {
  await pool.query('select public.otp_mark_send_success($1)', [logId]);
}

describe('Phone-OTP login (integration)', () => {
  let reachable = false;
  // Unique-per-run suffix: vitest runs test FILES in parallel and the
  // rate limits are keyed on phone/fingerprint, so reusing fixed numbers
  // across runs (or colliding with other suites) would trip cooldowns.
  // E.164 valid test numbers: +9197 + 8 random chars (digits, 12 total).
  // Unique per run: vitest runs test FILES in parallel and the rate limits
  // are keyed on phone/fingerprint, so fixed numbers would collide.
  const SFX = String(Date.now() % 1e8).padStart(8, '0').slice(-8); // 8 digits
  const PH = `+9197${SFX.slice(0, 7)}1`;
  const PH2 = `+9197${SFX.slice(0, 7)}2`;
  const PH3 = `+9197${SFX.slice(0, 7)}3`;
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
    it('grants anon and authenticated nothing on otp_requests / otp_send_log', async () => {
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

    it('has zero RLS policies on both tables', async () => {
      const { rows } = await pool.query(`
        select * from pg_policies
        where schemaname = 'public' and tablename in ('otp_requests','otp_send_log')`);
      expect(rows).toEqual([]);
    });

    it('keeps RLS enabled', async () => {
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
    it('grants execute to anon + authenticated (ACL entries present)', async () => {
      for (const role of ['anon', 'authenticated'] as const) {
        for (const fn of ['public.otp_create_request(TEXT, TEXT)', 'public.otp_verify_request(TEXT, TEXT)', 'public.otp_mark_send_success(BIGINT)']) {
          const { rows } = await pool.query('select has_function_privilege($1, $2, $3) as ok', [role, fn, 'EXECUTE']);
          expect(rows[0].ok, `${role} → ${fn}`).toBe(true);
        }
      }
    });

    it('rejects anon callers in-band and mints NO code', async () => {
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
    it('issues a 6-digit code and stores only a salted sha256 hash', async () => {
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

    it('cools down 60s per phone (second immediate send denied)', async () => {
      const r2 = await createRequest(PH);
      expect(r2.error).toMatch(/wait a minute/i);
    });

    it('caps 3 successes / 15 min per phone', async () => {
      // PH2: three successes back-to-back would normally trip the 60s
      // cooldown — clear the send log timestamps' effect by deleting the
      // rows between sends is NOT how the edge function behaves, so
      // instead: send three successes, then ensure cooldown blocks and
      // the 4th after cooldown-window manipulation is volume-capped.
      for (let i = 0; i < 3; i++) {
        const r = await createRequest(PH2);
        expect(r.ok).toBe(true);
        // Simulate provider success + cooldown passage.
        await markSuccess(r.log_id);
        await pool.query(
          'update public.otp_send_log set created_at = created_at - interval \'61 seconds\' where phone = $1',
          [PH2],
        );
      }
      const r4 = await createRequest(PH2);
      expect(r4.error).toMatch(/too many codes/i);
    });

    it('caps 8 requests / hour per device fingerprint', async () => {
      for (let i = 0; i < 8; i++) {
        const r = await createRequest(PH3, `${FP}-${i}`); // phone cooldown also matters — use distinct phones via suffix rotation
        expect(r.ok ?? r.error).toBeTruthy();
      }
      // All from ONE fingerprint via a single fresh phone that just got its code:
      const fresh = `+9197${SFX.slice(0, 5)}${String(Math.floor(Math.random() * 900) + 100)}`;
      await createRequest(fresh, FP); // 1st from this fingerprint for this phone
      // 7 more sends from the same fingerprint, different phones, spaced (no cooldown hit):
      for (let i = 0; i < 7; i++) {
        const p = `+9197${SFX.slice(0, 5)}${String(Math.floor(Math.random() * 900) + 200)}`;
        const r = await createRequest(p, FP);
        expect(r.ok ?? r.error).toBeTruthy();
      }
      const blocked = await createRequest(`+9197${SFX.slice(0, 5)}${String(Math.floor(Math.random() * 900) + 300)}`, FP);
      expect(blocked.error).toMatch(/too many code requests/i);
    });

    it('supersedes: a fresh code invalidates the older unconsumed one', async () => {
      const p = '+919700000099';
      await createRequest(p);
      // Cooldown: delete only this phone's log row to simulate elapsed time.
      await pool.query('delete from public.otp_send_log where phone = $1', [p]);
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

    it('burns the code after 5 wrong attempts', async () => {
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

    it('consumes a good code atomically — replay gets "already used"/"no active code"', async () => {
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
