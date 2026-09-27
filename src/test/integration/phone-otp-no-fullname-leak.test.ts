/**
 * v2.27 — phone-OTP signup must NOT plant the phone number as full_name.
 *
 * Audit 2026-09-27: profiles.full_name was "+919876543210" for every phone-OTP
 * customer (otp-verify passed full_name=phone in the generateLink metadata,
 * and handle_new_user copied it into the profile). That leaked the phone number
 * to places like the owner loyalty CRM (rendered raw full_name).
 *
 * The fix has two pieces — see migration 20260927000002 and the otp-verify
 * edit on 2026-09-27. This test is the regression.
 *
 * The customer's name on the KDS / owner order board is fine as
 * "Guest ···<last4>" when the profile is incomplete — that is the correct
 * identifier given the inputs. What must NOT happen is the raw phone number
 * being stored as the display name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";

const pool = new Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });

// Run only when the local Supabase DB is up — the npm test:db job greps for
// this message so a silent skip fails the build (per AGENTS.md).
let reachable = true;
beforeAll(async () => {
  try { await pool.query("select 1"); } catch { reachable = false; }
});
afterAll(async () => { await pool.end(); });

describe("phone-OTP signup never plants the phone as the display name", () => {
  it("a profile created with full_name=phone in metadata ends up with NULL full_name", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    // Build a synthetic auth.users row + identities, then let the real
    // handle_new_user trigger run. If it doesn't scrub, full_name is the
    // phone; if it does, full_name is NULL.
    const email = `audit-${Date.now()}@test.local`;
    const phone = "+919876543210";
    try {
      await pool.query(
        `insert into auth.users (id, email, aud, role, instance_id, created_at, updated_at, email_confirmed_at,
                                 raw_app_meta_data, raw_user_meta_data)
         values (gen_random_uuid(), $1, 'authenticated', 'authenticated',
                 (select id from auth.instances limit 1), now(), now(), now(),
                 '{}'::jsonb, $2::jsonb)`,
        [email, JSON.stringify({ role: "customer", full_name: phone, phone })],
      );
      const { rows } = await pool.query(
        "select full_name, phone from public.profiles where phone = $1 order by created_at desc limit 1",
        [phone],
      );
      expect(rows[0]?.full_name, `phone-as-full_name must be scrubbed; got ${rows[0]?.full_name}`).toBeNull();
    } finally {
      // Clean up. Use a service-role connection if needed; profiles cascades.
      await pool.query("delete from public.profiles where email = $1", [email]).catch(() => {});
      await pool.query("delete from auth.users where email = $1", [email]).catch(() => {});
    }
  });

  it("a profile created with a real human-typed full_name keeps it", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    const email = `audit-real-${Date.now()}@test.local`;
    const phone = "+919123456789";
    const name = "Priya Sharma";
    try {
      await pool.query(
        `insert into auth.users (id, email, aud, role, instance_id, created_at, updated_at, email_confirmed_at,
                                 raw_app_meta_data, raw_user_meta_data)
         values (gen_random_uuid(), $1, 'authenticated', 'authenticated',
                 (select id from auth.instances limit 1), now(), now(), now(),
                 '{}'::jsonb, $2::jsonb)`,
        [email, JSON.stringify({ role: "customer", full_name: name, phone })],
      );
      const { rows } = await pool.query(
        "select full_name from public.profiles where phone = $1 order by created_at desc limit 1",
        [phone],
      );
      expect(rows[0]?.full_name, "real human-typed full_name must NOT be scrubbed").toBe(name);
    } finally {
      await pool.query("delete from public.profiles where email = $1", [email]).catch(() => {});
      await pool.query("delete from auth.users where email = $1", [email]).catch(() => {});
    }
  });

  it("backfill: any existing profile whose full_name matches profile.phone is NULLed", async (ctx) => {
    if (!reachable) return ctx.skip("no local Supabase DB");
    // Pick any profile that currently has full_name === phone and assert the
    // backfill has already nulled it (the migration runs at deploy time).
    const { rows } = await pool.query(
      `select count(*)::int as n from public.profiles
       where phone is not null and full_name is not null and full_name = phone`,
    );
    expect(rows[0]?.n, "no live profile may have full_name == phone after the backfill").toBe(0);
  });
});
