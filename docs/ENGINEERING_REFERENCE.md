# CafeBoost — Engineering Domain Reference

> Part of the local developer docs site (`docs/devsite/`). Per-domain
> reference: **What / Why / How it connects / Business rules / Cautions /
> Troubleshooting**. Written for a developer joining any area cold.
> High-level orientation lives in [PRODUCT_MAP.md](../PRODUCT_MAP.md) and
> [ARCHITECTURE.md](../ARCHITECTURE.md); this file goes deeper per domain.
>
> **Doc-date:** 2026-09-08 (production-hardening sprint). If code and this
> file disagree, trust the code and fix the file.

## Reading order for a new dev

1. [DEVSETUP.md](../DEVSETUP.md) — first-time setup, daily loop, gates.
2. [PRODUCT_MAP.md](../PRODUCT_MAP.md) — what the product is, the four
   fronts, roles, data model at a glance.
3. This file — domain by domain, in the order money flows:
   customer → orders → kitchen → payments → subscriptions.

---

## 1. Identity & Sessions

**What:** who users are and how the browser proves it.

**The three populations (deliberately different auth):**

| Population | Credential | Where |
|---|---|---|
| Customers | Phone + SMS OTP (only) | `/auth` |
| Owners / staff | Email + password | `/for-cafes/auth` |
| KDS devices | Pairing code + PIN, no user at all | `/kds` |
| Super admins | Email login + `user_roles` row | `/admin/*` |

Since 2026-09-05 customers are **phone-OTP-only**; email signup was
removed. A deterministic synthetic email `<digits>@otp.cafeboost.app` is
created under the hood because gotrue requires an email — it is auth
plumbing, never displayed (`src/lib/profileDisplay.ts` hides it).

**Why custom OTP instead of gotrue phone auth:** gotrue phone needs
Twilio/MessageBird credentials; the owner's SMS rig (android-sms-gateway)
needed a swappable adapter. `otp-send`/`otp-verify` edge functions mint
and verify codes in `otp_requests` (hashed + salted, 5-min expiry),
then bootstrap a gotrue session via `admin.generateLink(magiclink)` on
the synthetic email.

**How it connects:**
- `src/pages/Auth.tsx` → `otp-send` → SMS → `otp-verify` → gotrue
  session → `profiles` row (created by trigger).
- Session storage: **per-identity slot model** (`src/integrations/
  supabase/sessionSlots.ts`). One browser can hold several identities
  (owner tab + customer tab) without corrupting each other. Tab→slot
  binding lives in sessionStorage; slot data in localStorage under
  `cafeboost:slot:<uuid>`.

**Business rules:**
- 5 OTP sends/60s per phone; 30/hour per device fingerprint
  (`otp_send_log`, DB-enforced in the RPC — not UI).
- First-ever login: gotrue issues a SIGNUP-type link; subsequent logins
  MAGICLINK. `otp-verify` passes `verification_type` through and the
  client must use it — hardcoding `magiclink` breaks every first login.
- First-time users get a details step (`needs_details`): name required,
  email/DOB optional.

**Cautions (each of these has bitten us — see AGENTS.md too):**
- The OTP code NEVER appears in the HTTP response or UI.
- SMS template splits the code ("XX XX XX") — Indian carriers scrub
  bare OTP-pattern SMS from personal SIMs at the radio level. `otp-verify`
  normalizes spaced input. Do not "simplify" either side.
- supabase-js broadcasts sessions to ALL tabs (BroadcastChannel,
  unconditional in 2.105.0). The slot model + the foreign-identity guard
  in `useAuth.tsx` is what stops one tab's login from overwriting
  another tab's different user. Regression tests:
  `src/test/sessionSlots.test.ts`.

**Troubleshooting:**
- *Every login 403s "Email link is invalid or has expired"* → client
  not passing `verification_type` through (see rule above).
- *"SMS provider unavailable"* in e2e → the gateway rig is offline;
  mint codes via the `otp_create_request` service RPC **after** the UI's
  own send click (later RPCs supersede earlier codes).
- *Login works in tab 1, tab 2 shows the other user* → check
  `localStorage` `cafeboost:session-slots` registry; the foreign guard
  keys off slot user ids.

---

## 2. Menu, Cart & Ordering

**What:** cafe menus, the customer cart, and how an order becomes real.

**How it connects:** anon QR scan → `CafePublic` validates the table
(`get_table_session_state` RPC — DB rejects unknown tables at order time
too) → `/app/menu` → cart (`CartProvider`) → `place_order_and_update_loyalty`
SECURITY DEFINER RPC (the ONLY write path to `orders` — no client INSERT
policy exists by design).

**Business rules (DB-enforced):**
- `place_order_and_update_loyalty` validates `auth.uid() =
  customer_user_id`, cafe open/accepting, menu prices (server-side), and
  atomically awards loyalty points.
- Invoice numbers: per-cafe sequence (`cafe_invoice_sequences`), "Tax
  Invoice" vs "Receipt" depends on the cafe's GSTIN.
- Table sessions (`table_sessions`) let a shared table be joined by
  code; orders land on the session, not just the table number.
- Order status ladder: `placed → accepted → preparing → ready →
  served → completed` with stuck-order timers configurable per cafe
  (`stuck_*_minutes`).

**Cautions:**
- Never add a client-side INSERT policy on `orders` — all money writes
  flow through the RPC so price/tenancy checks can't be bypassed.
- `menu_items` public read policy is anchored on `cafes_safe`
  (security-invoker subqueries run with the CALLER's role — anchoring
  on `cafes` silently hides menus from anon).
- KOT/WhatsApp integration is planned but NOT built — order
  confirmation is push + email today.

**Troubleshooting:**
- *Menu empty for anon but fine when signed in* → a menu/`cafes` policy
  subquery references `cafes` directly; must reference `cafes_safe`.
- *Order rejected "table not found"* → `tables` rows for that cafe
  missing or `table_no` casing differs; validation is exact-match.

---

## 3. Kitchen Display (KDS) & Staff

**What:** paired kitchen tablets (no login) and staff runner accounts.

**How it connects:** owner generates a pairing code (Settings) →
`kds_pair_device` RPC pairs the device, returns a `kds_devices` row +
device JWT-ish secret in `localStorage`; `/kds` board subscribes to
Realtime on `orders` for the cafe. Staff join via `staff/join` invite
code (`join_staff_with_code` RPC) and use `/staff/*`.

**Business rules:**
- Pairing codes are short-lived; brute-force limited
  (`kds_pairing_attempts`).
- Staff roles per cafe: `manager` can act on orders; `runner` sees
  assigned orders; owner is god of their cafe.
- KDS lifetime: pairing survives tablet reboots until the owner
  un-pairs; no user session means no token refresh — the device secret
  is long-lived by design.

**Cautions:**
- `kds_pair_device` logs attempts then returns in-band errors — a
  `RAISE` inside plpgsql rolls back the attempt log with everything
  else (plpgsql gotcha that also applies to OTP + refunds).
- Never expose `cafes.kds_pairing_code` through `cafes_safe` (the
  2026-09-07 anon-leak fix dropped the full-row cafes policy for
  exactly this).

**Troubleshooting:** KDS board blank → check Realtime publication
includes `orders`; a wiped local DB also wipes paired devices (re-pair
from owner Settings).

---

## 4. Payments (Razorpay)

**What:** online payment for food orders; refunds.

**How it connects:** customer pays → `razorpay-create-order` (creates
Razorpay order for the cafe order) → checkout → `razorpay-verify`
(checks HMAC signature, marks `payment_attempts`/order) →
`razorpay-webhook` (server-to-server confirmation + billing_events).

**Business rules:**
- Verify NEVER trusts the client: signature checked server-side with
  the key secret; webhook has its own HMAC check. Both write
  `billing_events` for reconciliation.
- Refunds: `razorpay-refund` → `claim_refund_amount` RPC reserves the
  amount atomically (`FOR UPDATE` on the order) → Razorpay refund →
  `record_payment_refund` finalizes. A concurrent second refund fails
  the claim instead of double-spending.
- **Today ONE platform Razorpay account serves every cafe's food
  payments.** This is a legal/structural decision point (GST
  e-commerce-operator exposure) — see
  [LEGAL_COMPLIANCE_2026-09.md §3](LEGAL_COMPLIANCE_2026-09.md). The
  per-cafe fields (`cafes.razorpay_key_id`) exist but are unused.

**Cautions:**
- `admin.rpc()` in edge functions returns a thenable builder, not a
  Promise — wrap with `Promise.resolve(...)` before `.catch`.
- Razorpay keys live ONLY in edge-function env (`supabase secrets set`
  remote / `supabase/functions/.env` local). The publishable key id is
  the only thing that ever reaches the browser.
- Refund RPCs use COALESCE'd role guards — with new-style publishable
  keys anon requests carry no JWT claim, and a NULL-guarded check
  silently skips itself (the 2026-09-05 anon-refund bypass).

**Troubleshooting:** payment succeeded but order unpaid → webhook not
configured/secret mismatch; `billing_events` rows are the source of
truth for reconciliation.

---

## 5. Subscriptions & Billing

**What:** the cafe's own SaaS subscription to CafeBoost.

**How it connects:** owner picks a plan (`/owner/billing`) →
`razorpay-create-subscription` → Razorpay subscription →
`razorpay-subscription-webhook` maintains `cafe_subscriptions`
(trial → active → past_due → cancelled) with `platform_settings`
grace/past-due knobs. **Gating is enforced in SQL** (feature RPCs and
policies check the subscription state), not just UI.

**Business rules:** trial days from `platform_settings.trial_days`;
`past_due_grace_days` controls how long a failed-payment cafe keeps
operating; refunds of subscription payments follow the same
claim/finalize RPC pattern.

**Cautions:** subscription self-activation is closed (trial row is
auto-seeded by trigger + no owner INSERT/UPDATE policy on
`cafe_subscriptions`); super admin manages plans via `/admin/*`.

---

## 6. Notifications (Push, Email)

**What:** Web Push order updates (VAPID) + transactional email (Resend).

**How it connects:**
- Client: `src/lib/push.ts` — subscribe (existing subscription reused),
  upsert `push_subscriptions` (onConflict user_id,endpoint), keep-alive
  (`installPushKeepAlive` heals rotation/drift on load + SW messages).
- Server: `send-push` (service-role only) — VAPID-signed, `urgency:
  high`, FCM topic derived by hashing (web-push topics must be
  URL-safe-base64 ≤32 chars; routes with `/` throw).
- SW: `public/push-handler.js` — stores the VAPID key,
  `pushsubscriptionchange` rotation handler, PUSH_RESYNC client ping.
- Email: `send-email` — order/booking confirmations only, service-role
  or shared-secret auth (was an open spam relay before; do not loosen).

**Business rules / cautions:**
- 404/410 from FCM prunes the dead subscription row (send-push counts
  `pruned_gone`).
- Push errors return a generic message to callers — internal error
  text must not leak to browsers.
- Web Push requires HTTPS (or localhost); iOS needs the PWA installed
  to home screen.

**Troubleshooting:** no pushes at all → check `VITE_VAPID_PUBLIC_KEY`
on the frontend AND the keypair secret in the vault/edge env (they must
match); silent-but-failed sends usually = topic validation (see
`topicFor`).

---

## 7. Analytics & Ops

**What:** per-cafe metrics dashboard + platform super-admin metrics.

`cafe_analytics` materialized view refreshed by a pg_cron job
(`refresh_cafe_analytics_cron`, every 30 min) — wrapped in a
crash-safe GRANT+guard shape so the cron (role `none`) can run it
while anon gets a clean in-band denial. `activity_logs` for audit;
Sentry (scrubbed via `src/lib/sentry-scrub.ts`) for errors.

**Cautions:** matview staleness was silent for months before the cron
fix — if dashboard numbers look frozen, check
`select jobname, last_run_status from cron.job_run_details`.

---

## 8. The non-negotiables (DB platform quirks)

Each of these has a dedicated regression suite that fails the build on
regression — treat them as law, not lore:

1. **Crash-safe function ACLs** (`src/test/integration/p0-crash-safety.test.ts`):
   bundled PG 17.6 aarch64 SEGFAULTS the whole cluster when a role with
   NO proacl entry executes a function. Every PostgREST-reachable
   function: `GRANT EXECUTE TO anon, authenticated` + reject in-body.
2. **NULL-safe service-role checks** (same suite): COALESCE
   `request.jwt.claim.role` or check `current_setting('role', true)`;
   NULL-claim anon requests silently bypass naive guards.
3. **RAISE rolls back attempt logs** — log-then-fail flows must return
   in-band `{"error": ...}` instead of RAISE.
4. **RLS ENABLE is part of the migration, not a follow-up** — the
   2026-09-07 privacy_requests table briefly shipped policies without
   enforcement because the enabling ALTER rolled back with a test
   transaction. Test suites now assert `relrowsecurity`.
5. **gotrue synthetic-user heap** (seed.sql + `otp-verify`): direct
   auth.users inserts need `aud`/`role`, `instance_id`, an
   `auth.identities` row, and EMPTY-STRING (not NULL) token columns.
6. **SECURITY DEFINER changes `current_setting('role')`** — a role
   check inside the function sees the definer, not the caller. Check
   the JWT claim instead (caught live in `export_my_data`).

---

## 9. Testing strategy

| Layer | What | Where |
|---|---|---|
| Unit | pure logic (profileDisplay, cart math, sessionSlots) | `src/test/*.test.ts` |
| Integration | real local Supabase DB: RLS matrices, RPC guards, crash-safety shapes | `src/test/integration/*.test.ts` |
| E2E | Playwright, phone-OTP both paths (new/returning) | `src/test/e2e/*` |

Integration tests skip loudly when no local DB is reachable — a silent
skip is a silent pass and is banned by convention. Gates: `typecheck +
lint + test` on pre-commit (lefthook) and CI.

## 10. Common workflows

- **Add a table/column:** migration file → apply locally (docker psql or
  `supabase db reset`) → register in `supabase_migrations.schema_migrations`
  if applied by hand → `npm run supabase:generate-types` → code.
- **Add an RPC reachable from the browser:** crash-safe shape (see §8.1),
  then extend `p0-crash-safety.test.ts` lists.
- **Change auth/session behavior:** re-run sessionSlots + a manual
  two-tab different-users check before trusting green unit tests.
- **Ship to prod:** everything merges to `main` → deploy.yml (Vercel);
  remote DB migrations and function secrets are applied in the joint
  owner session, not from an agent sprint.
