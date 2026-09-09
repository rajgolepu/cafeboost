# CafeBoost Backend v2 — Rebuild Decision Log

> Status: **complete on branch `backend-v2`** (local only — NOT pushed, NOT
> deployed). Fresh 13-migration rewrite of the entire database layer on
> 2026-09-09, replacing v1's 90 archived migrations. All verification gates
> green (see "Verification" at the bottom).
>
> Why: the owner reported recurring account-isolation, security, and
> consistency issues. Root-caused to 7 competing identity→tenant mechanisms,
> 3 RLS policy generations coexisting, duplicate identity/role columns,
> staff `FOR ALL` policies on money tables bypassing guarded RPCs, and 4
> unguarded analytics/waitlist RPCs. v1 could not be patched out of this —
> the tangle was the architecture.

## The canonical model (the core fix)

**Authorization reads exactly three sources. Nothing else participates:**

| Question | Source |
|---|---|
| Who owns this cafe? | `cafes.owner_user_id` (`is_cafe_owner`) |
| Is this user staff here? | `cafe_staff` row with `status='active'` (`is_active_cafe_staff`, `has_cafe_staff_role`) |
| Platform role? | `user_roles` (`is_super_admin`, `has_role`) |

- `profiles.id` is `GENERATED ALWAYS AS (user_id) STORED` — the v1
  dual-identity columns (id vs user_id) are structurally collapsed; the
  frontend can select either name and gets the same physical value.
- `profiles.role` is a trigger-maintained **display cache**
  (`sync_profile_role_cache`, precedence super_admin > owner > manager >
  cashier > chef > waiter > runner > customer). NO policy or RPC may read
  it for authorization. The v1 desync between `profiles.role` and
  `user_roles` is now impossible.
- `profiles.cafe_id` is a display hint ("last joined cafe") — not part of
  the authorization model.
- ONE RLS style everywhere: helper predicates. The v1 inline-EXISTS
  variants (3 generations of them) are gone.

**Role-escalation law (kept from v1's 2026-05 fix):** `handle_new_user`
ALWAYS assigns 'customer' and ignores any role in signup metadata.
Privileged roles flow only from `become_cafe_owner`,
`join_staff_with_code`, or service-role bootstrap (seed/super-admin
scripts).

## What changed vs v1 (every deliberate decision)

### Dropped (verified zero frontend callers before removal)
- `split_bills` + `orders.split_parent_id/split_sequence/split_total_count`
  + dead split-bill UI in `pages/app/Orders.tsx`.
- `referrals` + 4 referral columns on profiles.
- `cash_collections`, `staff_performance_snapshots`, `platform_stats_cache`
  + its cron (the analytics RPC does live counts — the cache was dead
  weight since 2026-09-06).
- Order **timer** surface: `start/pause/resume_order_timer`,
  `get_order_timer_status`, `set_order_eta`, `timer_*` columns,
  `original_order_id`. (Test B1/B2 in `audit9-security-fixes` now pin the
  ABSENCE — dropped beats guarded.)
- `promote_waitlist_booking`, `send_booking_reminder`, `admin_change_plan`,
  `calculate_staff_efficiency_score`, duplicate CHECK constraints.
- `'delivered'` order status, `'waitlisted'` booking status.
- **`tables` public-read policy** (v1's `USING true`): booking availability
  flows through `get_available_tables_for_booking`, so raw floor state is
  no longer exposed to anonymous visitors. Foreign owners now see zero
  rows (the product-audit isolation test asserts the new stronger shape).
- `cafes.razorpay_key_id/secret` columns → replaced by the per-cafe
  payment accounts table below.

### Renamed
- `customer_favorites.customer_id` → **`customer_user_id`** (3 frontend
  files + onConflict string updated; the RPC arg stays `p_customer_id`).

### Fixed en route
- **Waitlist enum**: v1's enum lacked `'waiting'`/`'left'` values that
  `join_waitlist`/`leave_waitlist` wrote — the feature never worked
  (verified 0 rows in live prod DB). v2 enum = the values the code writes:
  `active/promoted/cancelled/left`.
- **Money law, one sentence**: `orders.total_amount` is INR. Paise
  conversion happens ONLY inside edge functions. v1 had money-unit
  reversals in migration history.
- **Matview populated at creation** (`WITH DATA`): dashboards read
  `mv_cafe_daily_stats` on first login after reset; `NO DATA` left a
  30-minute window where analytics 500'd.

### Kept verbatim (frontend contract)
All ~60 RPC names/args/returns, error strings ("fully booked", "already
have a booking", "Invalid party size", "No open shift", "Clock in first",
"Too many attempts. Wait 15 minutes.", "Invalid or expired invite", …),
camelCase keys in `get_public_platform_stats`, KDS pairing fields, invoice
FY sequences (`INV/26-27/000001`), realtime channels + row filters,
session-slot localStorage layout.

## Security posture (v2 laws, all regression-tested)

1. **Crash-safe ACLs (P0 law, kept):** bundled PG 17.6 aarch64 SEGFAULTS
   the cluster when a role with NO `proacl` entry executes a function.
   EVERY public function: `GRANT EXECUTE … TO anon, authenticated` +
   in-body guards. Migration 12 sweeps all functions and asserts via
   `has_function_privilege('anon', p.oid, 'EXECUTE')`.
2. **`is_service_caller()`** (NULL-safe):
   `COALESCE(current_setting('request.jwt.claim.role', true),
   current_setting('role', true)) = 'service_role'`. v1 had 3 hand-rolled
   variants; one NULL-guard variant let anon claim refunds (3 prod
   incidents).
3. **SELECT-only RLS** on `orders`, `order_items`, `payment_attempts`,
   `customer_visits`, `cafe_invoice_sequences` — ALL mutations via
   guarded RPCs (kills the v1 staff `FOR ALL` bypass on money tables).
   `bookings`: SELECT + customer notes-only UPDATE (pending/confirmed only).
4. **In-band `{"error": …}` for log-then-fail flows** (RAISE rolls back
   attempt-log INSERTs in SECURITY DEFINER functions) + shared
   `_record_failed_attempt` limiter (5 tries / 15 min) reused by
   KDS pairing and staff-join.
5. **`log_security_event` is service-only** — v1 let any authenticated
   user forge audit-log rows.
6. **`get_booking_analytics_dashboard` / `get_waitlist_analytics`** now
   owner-gated (v1: any signed-in user).
7. **OTP storage lockdown:** zero policies + table-level
   `REVOKE ALL FROM PUBLIC, anon, authenticated` on `otp_requests` /
   `otp_send_log` (safe — the SEGFAULT law applies to FUNCTIONS, not
   tables; the OTP RPCs stay granted with in-body service guards).
8. **Subscription gating extended to bookings** via `can_accept_bookings`
   — v1 only gated orders, so a cancelled cafe kept taking reservations.

## Per-cafe payments (the v2 feature)

Food money and SaaS money are now separate settlement paths:

- **`cafe_payment_accounts`** (cafe_id PK): `razorpay_key_id`,
  `razorpay_key_secret`, `razorpay_webhook_secret`, `configured_at`.
  CHECK: all-null or key_id+secret set. **Zero browser policies** —
  RPC-only access. Secrets never leave the DB unencrypted path:
  `get_cafe_payment_account()` returns only `configured/key_id/
  has_webhook_secret/configured_at`.
- **Owner UX:** Settings → Payments tab (write-only key id/secret/webhook
  secret, "Disconnect" clears). Save → `set_cafe_payment_account`
  (owner-only RPC).
- **Edge resolution** (`supabase/functions/_shared/razorpayKeys.ts`):
  order → cafe → cafe keys → **platform keys fallback**. Wired into
  `razorpay-create-order` (checkout launches against the right merchant),
  `razorpay-verify` (signature + payment re-fetch use the SAME account),
  `razorpay-refund` (only the account that took a payment can refund it),
  and `razorpay-webhook` (HMAC verified against the cafe's webhook secret
  when configured, else platform's; resolving the cafe from the untrusted
  body is safe — a forged cafe id still has to produce a valid HMAC
  under that cafe's secret).
- **SaaS subscriptions stay platform-billed** (create-subscription +
  subscription-webhook never read cafe accounts) — platform revenue must
  not depend on a cafe's key configuration.
- **subscription-webhook idempotency (closes P1.2):** insert-first claim
  on `billing_events` UNIQUE (razorpay_payment_id, event_type) — a Razorpay
  retry of an already-processed charged event returns ok without
  re-running the state machine; lifecycle events without payment ids
  always process (NULLs don't conflict); a failed first delivery DELETES
  the claim row (compensation) so the retry processes fully.
- **send-push:** `PUSH_INTERNAL_SECRET` no longer defaults to the
  service-role key — unset secret = X-Push-Secret path disabled
  (Bearer-SR still works).
- **`_shared/tenancy.ts`:** single source for caller auth + ownership /
  staff checks (v1 had 3 divergent hand-rolled copies in edge functions).

## What the tests now pin

- 10 integration suites, **75/75 green** against the real local DB:
  crash-safety matrix, refund TOCTOU, timer-surface absence, KDS token
  lifetime + scoping, staff invite limits, invoice sequences, waitlist
  vocabulary, RLS isolation matrix (incl. the stronger tables policy),
  phone-OTP storage lockdown + full login, DPDP privacy (export/delete),
  owner + payments dashboards.
- 7 edge-function unit suites, **54 green** (was 38): per-cafe key
  resolution + platform fallback, checkout verification integrity
  (cross-order replay stays blocked), refund claim ordering,
  subscription-webhook idempotency + compensation delete,
  create-subscription plan/subscription notes + pending-sub reuse.
- Playwright e2e 3/3 incl. full customer→owner order lifecycle.
- Live browser matrix: KDS pair → board → accept → prep → ready (DB state
  verified); customer OTP login; staff invite join → clock-in; admin
  metrics live; owner dashboard with seeded analytics; Payments settings
  tab.
- Negative matrix: anon probes rejected on claim_refund / otp_create /
  analytics; forged KDS token rejected; non-owner payment-account config
  rejected; 5 wrong OTP attempts burn the code (even the correct one
  then fails).

## Dev workflow on this branch

```bash
npm run supabase:reset            # 13 migrations + seed (demo owner/admin sign-ins verified)
# optional demo analytics (~30 days of orders/bookings):
docker exec -i supabase_db_<id> psql -U postgres -d postgres \
  < scripts/seed-demo-analytics.sql
npm run supabase:generate-types   # after any schema change
CAFEBOOST_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test
```

Seed sign-ins (local only): owner `demo@cafeboost.test` / `demo1234`,
super_admin `admin@cafeboost.test` / `admin1234`.

## Production cutover (owner's call — options)

1. **Recommended: pre-launch wipe + reapply.** No real customers yet; the
   demo cafe is the only tenant. `supabase db reset`-equivalent on prod
   (drop public schema → apply all 13 v2 migrations → re-run seed) +
   redeploy the 10 edge functions + `supabase secrets set
   RAZORPAY_*` as before. Cleanest: no legacy objects, no drift.
2. **Migration-in-place** (if prod must be preserved): write a single
   "squash" migration that drops the dropped objects, renames
   customer_favorites.customer_id, and recreates every function/policy
   from the v2 files (they're all `create or replace` / `create policy` —
   but v1 policies must be dropped first). Significantly riskier; only
   worth it with real customer data.
3. Either way: keep `migrations_v1_archive/` frozen history. Never edit.

## Known limitations (accepted)

- OTP-phone vs legacy-email duplicate accounts: no merge flow (documented;
  owner approved).
- Per-cafe Razorpay is per-CAFE, not per-location within a group.
- Razorpay Route (split settlement platform↔cafe automatically) is a
  future option if cafe-owned accounts turn out to be high-friction.
- Real-key payment test (M1) still owed by the owner before launch.
