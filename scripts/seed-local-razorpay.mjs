#!/usr/bin/env node
/**
 * Re-wire the local test cafe to the Razorpay TEST-mode keys.
 *
 * Run this after `npm run supabase:reset` (which wipes the database, taking
 * cafe_payment_accounts with it) and before doing a manual checkout.
 *
 * It reads the keys out of supabase/functions/.env, which is git-ignored —
 * so the secret is never committed. If the file is missing, print the
 * dashboard steps instead of failing silently.
 *
 *   node scripts/seed-local-razorpay.mjs
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const { Pool } = pg;
const env = readFileSync("supabase/functions/.env", "utf8");
const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1] ?? "").trim();

const keyId = get("RAZORPAY_KEY_ID");
const keySecret = get("RAZORPAY_KEY_SECRET");
const webhookSecret = get("RAZORPAY_WEBHOOK_SECRET");

if (!keyId || !keySecret || !webhookSecret) {
  console.error("supabase/functions/.env is missing the Razorpay keys.\n");
  console.error("To create them (nothing here touches production):");
  console.error("  1. https://dashboard.razorpay.com → switch to Test Mode");
  console.error("  2. Settings → API Keys → Regenerate (choose the 24h grace)");
  console.error("  3. Download the .env and add these to supabase/functions/.env:\n");
  console.error("     RAZORPAY_KEY_ID=rzp_test_...");
  console.error("     RAZORPAY_KEY_SECRET=...");
  console.error("     RAZORPAY_WEBHOOK_SECRET=<32 random chars>");
  console.error("     SMS_PROVIDER=console   # or sms-gateway\n");
  process.exit(1);
}

const pool = new Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
try {
  const { rows } = await pool.query("select id, slug from public.cafes order by created_at desc");
  if (!rows.length) { console.error("no cafes in the local DB — run `npm run supabase:reset` first"); process.exit(1); }

  let n = 0;
  for (const c of rows) {
    await pool.query(
      `insert into public.cafe_payment_accounts
         (cafe_id, razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret)
       values ($1,$2,$3,$4)
       on conflict (cafe_id) do update set
         razorpay_key_id = excluded.razorpay_key_id,
         razorpay_key_secret = excluded.razorpay_key_secret,
         razorpay_webhook_secret = excluded.razorpay_webhook_secret`,
      [c.id, keyId, keySecret, webhookSecret],
    );
    // The payment switch is maintained by a trigger off this table, but set it
    // explicitly so the café is immediately payable for manual testing.
    await pool.query("update public.cafes set online_payments_enabled = true, accept_online_orders = true where id = $1", [c.id]);
    console.log(`  wired ${c.slug}`);
    n++;
  }
  console.log(`\n${n} cafe(s) wired to ${keyId}`);
  console.log(`webhook secret (local only): ${webhookSecret.slice(0, 8)}…`);
  console.log("\nNow: a customer can choose 'Pay with UPI' and Razorpay's TEST checkout opens.");
  console.log("Test card 4111 1111 1111 1111 · any future MM/YY · any CVV · any email.");
} finally {
  await pool.end();
}
