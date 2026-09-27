/**
 * v2.27 — owner signup must persist cafes.state (GST place-of-supply).
 *
 * Audit 2026-09-27: the onboarding wizard required the owner to pick a
 * State (the city select was gated on it), but OwnerAuth.tsx never
 * included `state` in the cafe insert. Settings had no state field
 * either, so every cafe created through onboarding had state = NULL.
 *
 * For an Indian SaaS this is the GST place-of-supply — silently empty for
 * every tenant. Fix is two-sided: the wizard now persists state, and
 * Settings now exposes it. This test pins the data layer contract: a
 * cafe row's state column is updatable and survives a round-trip.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";

const pool = new Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });

let reachable = true;
beforeAll(async () => {
  try { await pool.query("select 1"); } catch { reachable = false; }
});
afterAll(async () => { await pool.end(); });

describe("cafes.state is writable and survives a round-trip", () => {
  it("the cafes.state column exists and is text-nullable", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    const { rows } = await pool.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable from information_schema.columns
       where table_schema='public' and table_name='cafes' and column_name='state'`,
    );
    expect(rows[0]?.data_type).toBe("text");
    expect(rows[0]?.is_nullable).toBe("YES");
  });

  it("a round-trip write survives (insert → readback → update → readback)", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    // Use a throwaway slug so we don't disturb any real cafe.
    const slug = `audit-state-${Date.now()}`;
    try {
      await pool.query(
        `insert into public.cafes (name, slug, owner_user_id, state, city, onboarding_completed, accept_reservations)
         values ('Audit State Cafe', $1, (select id from auth.users limit 1), 'Karnataka', 'Bengaluru', true, true)`,
        [slug],
      );
      const { rows: r1 } = await pool.query<{ state: string; city: string }>(
        "select state, city from public.cafes where slug = $1", [slug],
      );
      expect(r1[0]?.state).toBe("Karnataka");
      expect(r1[0]?.city).toBe("Bengaluru");

      await pool.query(
        "update public.cafes set state = $1 where slug = $2",
        ["Maharashtra", slug],
      );
      const { rows: r2 } = await pool.query<{ state: string }>(
        "select state from public.cafes where slug = $1", [slug],
      );
      expect(r2[0]?.state).toBe("Maharashtra");
    } finally {
      await pool.query("delete from public.cafes where slug = $1", [slug]).catch(() => {});
    }
  });
});
