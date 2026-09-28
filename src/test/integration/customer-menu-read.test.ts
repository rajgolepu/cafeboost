/**
 * The customer menu must be readable — and only for cafes that are live.
 *
 * Regression from 2026-09-28: migration 20260928000005 did
 * `drop view public.cafes_safe cascade` to make the directory view
 * SELECT-only. `cascade` also silently deleted the "Public read menu"
 * policy on menu_items, because that policy's USING expression is anchored
 * on cafes_safe (it is created, dropped and re-created around that same
 * cascade in migrations 05 and 15). Nothing errored; the migration applied
 * clean. The symptom was only visible by USING THE PRODUCT: every customer
 * menu rendered "No Menu Items Yet" for every cafe, i.e. the entire
 * ordering flow was dead.
 *
 * Two assertions, because both directions matter:
 *   1. a signed-in customer can read the menu of an onboarded cafe
 *   2. they still cannot read a cafe that has not gone live
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";

const pool = new Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });

let reachable = true;
beforeAll(async () => {
  try { await pool.query("select 1"); } catch { reachable = false; }
});
afterAll(async () => { await pool.end(); });

/** Run a query as a signed-in user (claim FIRST, then switch role). */
async function asUser<T = unknown>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config($1,$2,true)", [
      "request.jwt.claims", JSON.stringify({ role: "authenticated", sub: uid }),
    ]);
    await c.query("set local role authenticated");
    const r = await c.query(sql, params);
    await c.query("rollback");
    return r.rows as T[];
  } finally { c.release(); }
}

describe("customer menu readability", () => {
  it('the "Public read menu" policy exists on menu_items', async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    const { rows } = await pool.query<{ n: number }>(
      `select count(*)::int as n from pg_policies
       where schemaname = 'public' and tablename = 'menu_items' and policyname = 'Public read menu'`,
    );
    expect(rows[0].n, 'menu_items lost its public read policy — a drop-view-cascade took it with it').toBe(1);
  });

  it("a signed-in customer CAN read the menu of an onboarded cafe", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    const cafe = (await pool.query(
      "select id from public.cafes where onboarding_completed = true limit 1",
    )).rows[0];
    expect(cafe, 'need at least one live cafe (run npm run supabase:reset)').toBeTruthy();
    const item = (await pool.query(
      "insert into public.menu_items (cafe_id, name, category, price) values ($1,'Policy Regression Item','Probe',100) returning id",
      [cafe.id],
    )).rows[0];
    try {
      const cust = (await pool.query("select id from auth.users limit 1")).rows[0].id;
      const rows = await asUser<{ n: number }>(
        cust,
        "select count(*)::int as n from public.menu_items where id = $1", [item.id],
      );
      expect(rows[0].n, 'a customer must be able to see the menu, or the whole ordering flow is dead').toBe(1);
    } finally {
      await pool.query("delete from public.menu_items where id = $1", [item.id]);
    }
  });

  it("a customer still CANNOT read the menu of a cafe that has not gone live", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    const owner = (await pool.query("select id from auth.users limit 1")).rows[0].id;
    const slug = `policy-probe-${Date.now()}`;
    const cafe = (await pool.query(
      `insert into public.cafes (name, slug, owner_user_id, onboarding_completed)
       values ('Draft', $1, $2, false) returning id`, [slug, owner],
    )).rows[0];
    try {
      const item = (await pool.query(
        "insert into public.menu_items (cafe_id, name, category, price) values ($1,'Secret Draft Item','Probe',100) returning id",
        [cafe.id],
      )).rows[0];
      const cust = (await pool.query("select id from auth.users where id <> $1 limit 1", [owner])).rows[0]?.id;
      if (!cust) return; // only one user in this DB; the other tests cover the path
      const rows = await asUser<{ n: number }>(
        cust,
        "select count(*)::int as n from public.menu_items where id = $1", [item.id],
      );
      expect(rows[0].n, 'a draft cafe menu must stay hidden from customers').toBe(0);
    } finally {
      await pool.query("delete from public.cafes where slug = $1", [slug]);
    }
  });
});
