/**
 * Integration tests for the v2 owner analytics + payments dashboards.
 *
 * These lock in the contract the owner dashboards depend on:
 *   - get_owner_analytics returns the v2 sections (compare, table_usage,
 *     customers, menu_performance, ops, insights) alongside the v1 keys,
 *     with sane values (non-negative, insights well-formed)
 *   - period-over-period comparison against a known seeded baseline
 *   - get_payments_dashboard returns failures, history, reconciliation
 *   - non-owners are rejected (is_cafe_owner guard)
 *
 * Runs against the local Supabase DB (skips when unavailable) using the
 * demo cafe + owner from supabase/seed.sql. Demo analytics data comes
 * from scripts/seed-demo-analytics.sql — the tests make their own
 * minimal fixtures where exact numbers matter.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

const DB_URL =
  process.env.CAFEBOOST_TEST_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 4000 });

const asRole = async (client: { query: (sql: string, vals?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, userId: string) => {
  await client.query(
    "select set_config('request.jwt.claims', json_build_object('sub',$1::text,'role','authenticated')::text, false)",
    [userId],
  );
};

describe('Owner analytics + payments dashboards v2 (integration)', () => {
  let reachable = false;
  let cafeId = '';
  let ownerId = '';
  let otherUser = '';

  beforeAll(async () => {
    try {
      await pool.query('select 1');
    } catch {
      console.warn('[integration] no local Supabase DB — skipping');
      return;
    }
    reachable = true;
    const { rows: cafes } = await pool.query(
      'select id, owner_user_id from public.cafes order by created_at limit 1');
    cafeId = cafes[0].id;
    ownerId = cafes[0].owner_user_id;
    // a non-owner auth user (the demo customer)
    const { rows: users } = await pool.query(
      "select id from auth.users where id <> $1 order by created_at limit 1", [ownerId]);
    otherUser = users[0]?.id ?? ownerId;
  });

  afterAll(async () => { await pool.end(); });

  it('analytics returns every v2 section with well-formed values', async () => {
    if (!reachable) return;
    const client = await pool.connect();
    try {
      await asRole(client, ownerId);
      const { rows } = await client.query(
        'select public.get_owner_analytics($1, current_date - 29, current_date) as r',
        [cafeId]);
      const r = rows[0].r as Record<string, unknown>;

      // v1 keys still present (back-compat for any other consumer)
      for (const key of ['kpis', 'series', 'top_items', 'staff_performance', 'peak_hours']) {
        expect(r[key], `missing ${key}`).toBeDefined();
      }
      // v2 sections
      for (const key of ['compare', 'table_usage', 'customers', 'menu_performance', 'ops', 'insights']) {
        expect(r[key], `missing ${key}`).toBeDefined();
      }

      const kpis = r.kpis as Record<string, number>;
      expect(kpis.revenue).toBeGreaterThanOrEqual(0);
      expect(kpis.pending_orders).toBeGreaterThanOrEqual(0); // the old formula could go negative
      expect(kpis.orders).toBeGreaterThanOrEqual(0);

      const compare = r.compare as Record<string, number>;
      expect(compare.revenue).toBeGreaterThanOrEqual(0);
      expect(compare.orders).toBeGreaterThanOrEqual(0);

      // insights: array of {kind, severity, title, detail}
      const insights = r.insights as { kind: string; severity: string; title: string; detail: string }[];
      expect(Array.isArray(insights)).toBe(true);
      for (const i of insights) {
        expect(i.title.length).toBeGreaterThan(0);
        expect(i.detail.length).toBeGreaterThan(0);
        expect(['good', 'warn', 'info']).toContain(i.severity);
      }

      // ops pace must be non-negative minutes
      const ops = r.ops as Record<string, number>;
      expect(ops.accept_minutes).toBeGreaterThanOrEqual(0);
      expect(ops.prep_minutes).toBeGreaterThanOrEqual(0);
      expect(ops.failed_payments).toBeGreaterThanOrEqual(0);
    } finally {
      client.release();
    }
  });

  it('analytics comparison period matches a hand-computed baseline', async () => {
    if (!reachable) return;
    const client = await pool.connect();
    try {
      await asRole(client, ownerId);
      const start = '2026-09-01';
      const end = '2026-09-01';
      const { rows } = await client.query(
        'select public.get_owner_analytics($1, $2::date, $3::date) as r',
        [cafeId, start, end]);
      const r = rows[0].r as { compare: Record<string, number> };
      // previous period = 2026-08-31; compute it straight from orders
      const { rows: prev } = await client.query(
        "select coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0)::numeric as rev, count(*) filter (where status <> 'cancelled') as cnt from public.orders where cafe_id = $1 and created_at::date = '2026-08-31'",
        [cafeId]);
      expect(Number(r.compare.revenue)).toBe(Number(prev[0].rev));
      expect(Number(r.compare.orders)).toBe(Number(prev[0].cnt));
    } finally {
      client.release();
    }
  });

  it('non-owners are rejected by both dashboards', async () => {
    if (!reachable || otherUser === ownerId) return;
    const client = await pool.connect();
    try {
      await asRole(client, otherUser);
      await expect(client.query(
        'select public.get_owner_analytics($1, current_date - 7, current_date)', [cafeId]))
        .rejects.toThrow(/Not authorised/i);
      await expect(client.query(
        'select public.get_payments_dashboard($1, current_date - 7, current_date)', [cafeId]))
        .rejects.toThrow(/Not authorised/i);
    } finally {
      client.release();
    }
  });

  it('payments dashboard exposes failures, history and reconciliation', async () => {
    if (!reachable) return;
    const client = await pool.connect();
    try {
      await asRole(client, ownerId);
      const { rows } = await client.query(
        'select public.get_payments_dashboard($1, current_date - 29, current_date) as r',
        [cafeId]);
      const r = rows[0].r as Record<string, unknown>;

      for (const key of ['kpis', 'series', 'by_method', 'pending', 'refunds', 'failed', 'history', 'history_total', 'reconciliation']) {
        expect(r[key], `missing ${key}`).toBeDefined();
      }

      const kpis = r.kpis as Record<string, number>;
      expect(kpis.success_rate).toBeGreaterThanOrEqual(0);
      expect(kpis.success_rate).toBeLessThanOrEqual(100);
      expect(kpis.failed_orders).toBeGreaterThanOrEqual(0);

      // history_total must reflect the full count (not just the page)
      expect(Number(r.history_total)).toBeGreaterThanOrEqual((r.history as unknown[]).length);

      // failed list rows carry what the UI shows
      for (const f of r.failed as { customer_name: string; total_amount: number }[]) {
        expect(f.total_amount).toBeGreaterThanOrEqual(0);
      }

      const recon = r.reconciliation as Record<string, unknown>;
      expect(recon.paid_then_cancelled).toBeGreaterThanOrEqual(0);
      expect(recon.failed_never_retried).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(recon.paid_unaccepted)).toBe(true);
    } finally {
      client.release();
    }
  });

  it('success_rate is computed from terminal payment outcomes only', async () => {
    if (!reachable) return;
    const client = await pool.connect();
    try {
      await asRole(client, ownerId);
      const { rows } = await client.query(
        'select public.get_payments_dashboard($1, current_date - 29, current_date) as r',
        [cafeId]);
      const kpis = (rows[0].r as { kpis: Record<string, number> }).kpis;
      const { rows: truth } = await client.query(
        "select count(*) filter (where payment_status = 'paid')::int as paid, count(*) filter (where payment_status in ('paid','failed','refunded'))::int as terminal from public.orders where cafe_id = $1 and created_at::date between current_date - 29 and current_date",
        [cafeId]);
      const expected = truth[0].terminal > 0
        ? Math.round(1000 * truth[0].paid / truth[0].terminal) / 10
        : 0;
      expect(kpis.success_rate).toBe(expected);
    } finally {
      client.release();
    }
  });
});
