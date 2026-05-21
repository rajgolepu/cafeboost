# 🗺️ CafeBoost Roadmap & Architecture Notes

> 👉 **If you're a fresh AI agent or session picking this up, read [`HANDOFF.md`](./HANDOFF.md) FIRST.** It captures the precise tactical state from the last session — what's deployed, what's half-done, and what to touch next. Come back here for long-term architecture and the strategic roadmap.
>
> This is the **single source of truth** for what CafeBoost is, what's done, what's next, and why decisions were made the way they were. Future AI agents (Claude, Gemini, GPT, Cursor, anyone) and future-me should read this before making changes. Update it as you go.

---

## 1. What CafeBoost is

A multi-tenant **B2B2C SaaS** for independent cafés:

- **Customers** (B2C) — order via QR / web app, book tables, earn loyalty rewards.
- **Cafe owners** (B2B) — pay a monthly subscription to manage menu, orders, bookings, staff, analytics, payments.
- **Cafe staff** — runners (POS/order handlers); chefs use a paired KDS tablet (no login).
- **Super admin** — the platform operator (you, Raj). Manages all cafes, subscriptions, plans, platform-wide config.

Stack:

- React 18 + Vite + TypeScript + Tailwind + Radix UI / shadcn-ui
- Supabase (Postgres + Auth + Realtime + Storage + Edge Functions)
- HashRouter (PWA, no SSR)
- Razorpay for B2C payments **and** B2B subscriptions
- Vercel (frontend) + GitHub Actions (DB migrations + edge functions)

---

## 2. Architectural mandates (don't break these)

These are non-negotiable until consciously decided otherwise.

| # | Rule | Why |
|---|------|-----|
| 1 | **Thick database** — business logic lives in PostgreSQL via RPCs and RLS, not in React. | Multi-client (PWA, KDS, owner dashboard) consistency. |
| 2 | **Every tenant table has `cafe_id`** with an RLS policy scoping reads/writes to that cafe. | Multi-tenancy isolation. |
| 3 | **Schema changes only via `supabase/migrations/`**, never hand-applied. | Reproducibility, CI deploy. |
| 4 | **Tab-isolated auth** — sessionStorage-keyed Supabase client (see `src/integrations/supabase/client.ts`). Owner + customer can coexist in different tabs. | Real cafés have one device with multiple roles. |
| 5 | **Realtime over polling** wherever auth context exists. KDS is the documented exception (anon device token). | Latency + DB load. |
| 6 | **Customer routes are open** — `RequireRole("customer")` is a pass-through. Auth is enforced at the action (placing an order, etc.), not at navigation. | Browse-before-signup conversion. |
| 7 | **Owner cafe is found by `owner_user_id = auth.uid()`** — one cafe per owner for now. | Simplicity; multi-location is post-launch. |
| 8 | **Razorpay keys**: platform-wide secret in env (`RAZORPAY_KEY_ID/SECRET`) for both B2C orders and B2B subscriptions. Per-cafe Razorpay account override is a future feature. | Faster to ship. |
| 9 | **Super admin is `app_role = 'super_admin'`** in `user_roles`. Always check via `is_super_admin(auth.uid())` SECURITY DEFINER function. | Platform-level access control. |
| 10 | **Subscription gate is a single RPC `can_accept_orders(_cafe_id)`**. Frontend trusts it. Backend trigger enforces it on `orders` insert. | One source of truth, no client bypass. |

---

## 3. Subscription / billing model (what we ship)

### Plans

Three tiers (configurable via `subscription_plans` table):

| Plan | Price | Highlights |
|------|-------|------------|
| **Starter** | ₹999 / mo | Up to 500 customers, loyalty, basic bookings, email support |
| **Growth** | ₹2,499 / mo | Unlimited customers, QR ordering, SMS marketing, advanced analytics, priority support |
| **Roastery** | ₹4,999 / mo | Up to 5 locations, custom branding, API access, dedicated manager |

Trial: **14-day free trial** auto-applied on signup. No card required.

### State machine (`cafe_subscriptions.status`)

```
       (signup)
          ↓
       trialing  ──(trial ends, no plan)──▶  past_due ──(grace 7 days)──▶  cancelled
          │                                       ↑
          ├──(picks plan, pays)──▶  active        │
                                     │            │
                                     ├──(cancel)──┘
                                     │
                                     └──(payment fails 3x)──▶ past_due
```

States:
- `trialing` — within trial period; can accept orders.
- `active` — paid, can accept orders.
- `past_due` — last payment failed, in grace period; **CAN STILL** accept orders (don't punish customers immediately) but show big red banner to owner.
- `cancelled` — grace period expired or owner cancelled; **CANNOT** accept new orders. Existing data preserved.
- `paused` — manually paused by super admin (e.g. policy violation).

### Decisions

- **Trial gives full Growth-plan features** — gets owners hooked.
- **No payment-method-on-file requirement** during trial — friction kills conversion.
- **Existing live orders are NEVER cancelled** when subscription lapses — only blocks new orders.
- **Refund-on-downgrade is manual** — super admin issues from Razorpay dashboard.
- **Per-cafe Razorpay credentials override** is post-launch. For v1 all platform money flows through one Razorpay account.

---

## 4. Super admin portal

**URL prefix:** `/admin`. Guarded by `RequireRole role="super_admin"`. 

A super_admin user is created **manually via SQL** (not via signup UI). One row in `user_roles` with `role = 'super_admin'`.

Pages:
1. `/admin` — Platform dashboard: total cafes, MRR, active subs, churn rate, signups this month, revenue chart.
2. `/admin/cafes` — All cafes table: search, sort, view details, pause/resume, impersonate (future), delete.
3. `/admin/subscriptions` — All subscriptions: filter by status, manually extend trial, change plan, comp a free month, force-cancel.
4. `/admin/plans` — CRUD on `subscription_plans` (price, features, active flag).
5. `/admin/billing` — Recent billing events, failed payments, manual invoice marking.
6. `/admin/settings` — Platform settings: trial days, grace period days, support email, etc.

---

## 5. Status (what's done vs what's next)

### ✅ Phase 1 — Foundation (already shipped before this work)
- Multi-tenant DB schema with 30+ tables, 80+ RPCs, RLS everywhere
- Customer PWA: discover, menu, cart, orders, rewards, bookings, profile, invoice
- Owner dashboard: orders, bookings, customers, loyalty, menu, QR, table mgmt, staff (runners), settings, payments, analytics
- Staff portal: dashboard, history, shifts, stats
- KDS: paired-tablet kitchen display
- Razorpay integration: B2C orders create-order/webhook/refund
- Auth: email+password, magic link, password reset, tab-isolated sessions
- PWA + offline caching

### ✅ Phase 2 — Cleanup & quality (this session, earlier)
- Fixed 3 runtime crashes (Rewards missing useNavigate, Favorites SPA break, OwnerOrders dead code)
- Constant-time HMAC in webhook
- `.env.production` removed from git, security.yml fixed
- Lazy-loaded QR scanner (saved 413 KB from landing bundle)
- Owner signup handles email-confirmation flow correctly; new cafes start `onboarding_completed=false`
- New `OnboardingChecklist` component on dashboard
- Fixed invoice-number race condition (atomic upsert)
- Added trigger to actually credit loyalty points + visits when an order is paid (function name was lying before)
- All `confirm()` / `prompt()` browser dialogs replaced with shadcn `AlertDialog`
- Dark mode (system + light + dark, persisted)
- Menu item images (DB column + owner edit + customer thumbnail)
- Deleted 5 dead service files (FeedbackService, OrderTimerService, StaffMetricsService, ReferralService, QRTableService) and the duplicate TableQRManagement page
- Removed unused imports across all touched files

### 🚧 Phase 3 — Sellability (this session, current)
- [x] This roadmap document
- [x] Subscription DB schema (`subscription_plans`, `cafe_subscriptions`, `billing_events`, `platform_settings`)
- [x] `super_admin` role in `app_role` enum + helper functions
- [x] Subscription RPCs: `get_my_subscription`, `can_accept_orders`, `admin_extend_trial`, `admin_change_plan`, `admin_set_subscription_status`, `get_platform_metrics`, `list_cafes_for_admin`
- [x] Trigger that auto-creates a `trialing` subscription on cafe insert
- [x] Trigger on `orders` insert that blocks if `can_accept_orders` returns false
- [x] Super admin layout + routing + 6 pages (Dashboard, Cafes, Subscriptions, Plans, Billing events, Platform settings)
- [x] Subscription banner on owner dashboard (trial countdown / past-due alert / upgrade CTA / cancelled / paused)
- [x] Owner billing page (`/owner/billing`) — view plan, switch plan, billing history, contact support
- [x] Razorpay subscription edge functions: `razorpay-create-subscription`, `razorpay-subscription-webhook`
- [x] Email notifications via `send-email` edge function (Resend by default; order_confirmation, booking_confirmation, generic templates)
- [x] Email triggered automatically on `placeOrder` and `createBooking`
- [x] Push notifications: `push_subscriptions` table, `useTheme`-style `getPushStatus / subscribeToPush / unsubscribeFromPush` helpers, `PushNotificationToggle` component (in customer Profile + owner Settings)

### 🟡 Phase 3 — Remaining (small)
- [x] `send-push` edge function — deployed, VAPID keys configured, `importScripts` wired in vite.config.ts
- [ ] Wire push notification DB triggers (nothing calls `send-push` yet — needs `pg_net` triggers on orders/bookings INSERT/UPDATE)
- [ ] Cron / scheduled job that flips `trialing → past_due` when `trial_ends_at < now()` and likewise for past_due grace expiry. Until this is added, the `can_accept_orders` RPC compensates by checking `trial_ends_at` directly. State is *correct*, but `cafe_subscriptions.status` may lag.
- [ ] Public pricing page (the existing `/for-cafes` Landing has hardcoded pricing copy — wire it to `subscription_plans` so super admin edits propagate).
- [ ] Fix refund flow — wire owner UI to call Razorpay Refund API via edge function. Fix `record_payment_refund` service_role auth.
- [ ] Fix loyalty double-deduction — remove inline loyalty logic from `record_payment_refund` and `simulate_payment`.
- [ ] Fix payment webhook triggers — online payment not marking orders as paid (debug webhook end-to-end).
- [ ] Fix Sentry — lower sample rate, add environment tag, configure source map uploads.
- [ ] Add rate limiting to auth endpoints.
- [ ] Fix open redirect via `returnTo` parameter.
- [ ] Fix `document.write()` XSS in QR.tsx.
- [ ] Add search/filters to Orders, Payments, Bookings, Menu, Customers pages.

### 🟢 Phase 4 — Post-launch polish (NOT in this session)
- [ ] BrowserRouter migration for SEO (currently HashRouter — Google can't index `/#/for-cafes`)
- [ ] Per-cafe Razorpay account credentials (each cafe receives its own customer payments) — Razorpay Route or sub-merchants
- [ ] WhatsApp ordering integration
- [ ] Inventory management (stock tracking, low-stock alerts, wastage logging)
- [ ] Multi-location / chain support (cafe switcher, combined analytics, shared menu)
- [ ] i18n (English / Hindi at minimum — India has 22 official languages)
- [ ] Capacitor mobile wrapper for native push
- [ ] More E2E tests (Playwright config exists but no real specs)
- [ ] Customer feedback UI (table + RPCs exist; UI never built)
- [ ] UI modernization (design system overhaul, micro-interactions, modern dashboard)
- [ ] Realtime order updates (reduce polling, switch KDS to Supabase realtime channels)
- [ ] Email notifications (order confirmation, booking confirmation — send-email exists but RESEND_API_KEY not set)
- [ ] Data export (CSV for orders, customers, analytics)
- [ ] Customer reviews/ratings system
- [ ] Thermal printer integration (ESC/POS commands for kitchen tickets)
- [ ] Split bill UI (database has split_bills table, no UI)
- [ ] Tip/gratuity feature
- [ ] Offline support (IndexedDB caching for KDS and customer app)
- [ ] Table management UI for customers (floor plan, table selection)
- [ ] Analytics event tracking pipeline (foundation for ML/AI integration)
- [ ] Public API for third-party integrations (accounting, delivery platforms)
- [ ] Customer segmentation/targeting engine
- [ ] Feature flags system (gradual rollouts, A/B testing)
- [ ] Performance monitoring (Vercel Analytics, Sentry Performance, pg_stat_statements)
- [ ] Backup/disaster recovery procedures
- [ ] Settings change audit trail
- [ ] Scheduled email reports for cafe owners
- [ ] Automated CI testing (migration validation, E2E in CI)
- [ ] Legal compliance (ToS, privacy policy, cookie consent, DPDPA compliance)
- [ ] In-app help center / onboarding guide for cafe owners

---

## 6. How to run / verify

```powershell
npm ci
npm run typecheck       # strict TS
npm run lint            # ESLint
npm run test            # Vitest unit tests (7 passing, 1 skipped)
npm run build           # production build (Vite + PWA)
npm run dev             # local dev server on :8080
```

DB migrations (deployed via GitHub Actions; run locally only if Docker is available):

```powershell
npm run supabase:start     # spin up local Postgres
npm run supabase:reset     # apply all migrations from scratch
npm run supabase:push      # push new migrations to staging/prod
```

To regenerate `src/integrations/supabase/types.ts` after schema changes:

```powershell
npm run supabase:generate-types
```

---

## 7. Decision log (why things are the way they are)

- **HashRouter, not BrowserRouter** — chosen at project start because Vercel SPA fallback is one less config and email/magic-link recovery URLs need a stable hash. Trade-off: SEO on landing pages is poor. Will fix in Phase 4.
- **One cafe per owner (`cafes.owner_user_id` UNIQUE-ish in practice)** — multi-location is opt-in for the Roastery plan but the data model is single-cafe today. When chains land, introduce a `cafe_groups` table and a `cafes.group_id` FK rather than denormalising owner.
- **Chef = paired KDS device, not a user** — kitchens want zero friction; pairing a tablet once and never logging in is realistic for greasy hands. Only runners are real users.
- **Subscription state on `cafes`, not on a separate row?** — separate row (`cafe_subscriptions`). One reason: history. We want to see "this cafe was on Growth from Jan to May, then paused, then upgraded to Roastery". A history table also makes MRR computations clean.
- **Super admin in `user_roles` not a separate table** — keeps the auth model uniform. The check is `is_super_admin(auth.uid())` everywhere.
- **B2B subscription billing reuses Razorpay** — one provider, one webhook contract, one set of secrets. Stripe is a future option only if we go international.
- **Trial doesn't require a card** — measured industry-wide, requiring a card at trial signup ~halves conversion. We accept the cleanup cost of trial-only signups.

---

## 8. Critical "don't do this" list

- ❌ Don't bypass RLS by calling RPCs with the service role key from the frontend.
- ❌ Don't use `confirm()` / `prompt()` / `alert()` — use shadcn `AlertDialog`. (Phase 2 cleanup.)
- ❌ Don't add new features to dead services (FeedbackService etc. are deleted on purpose).
- ❌ Don't write new client-side cart/order math — `place_order_and_update_loyalty` is the truth.
- ❌ Don't trust `cafes.accept_online_orders` alone for ordering — also check `can_accept_orders(cafe_id)` (subscription gate).
- ❌ Don't commit `.env.*` files. Templates with `.example` suffix only.

---

## 9. Glossary (for new agents reading this for the first time)

- **Cafe owner** — the human/business paying CafeBoost. Has one cafe row.
- **Customer** — end user ordering at a cafe. May or may not have an account (`is_guest` profile).
- **Runner** — staff who handles orders / collects payments. Real user account.
- **Chef** — kitchen worker. Doesn't log in; uses a paired KDS tablet.
- **Super admin** — Raj / platform operator. Can see and edit anything.
- **KDS** — Kitchen Display System. The tablet view that shows cooking tickets.
- **Trial** — 14-day free period after signup. Full Growth-plan features.
- **MRR** — Monthly Recurring Revenue. Sum of all `active`-plan prices.

---

*Last updated by an AI agent on 2026-05-18. Update this section's date and the "what's done" list when you ship something.*

---

## 10. Bootstrap & runbook (read this if you've never deployed CafeBoost)

### Local setup

```powershell
# 1. install deps
npm ci

# 2. point .env.local at your Supabase project (template: .env.local.example)
#    - VITE_SUPABASE_URL
#    - VITE_SUPABASE_PUBLISHABLE_KEY
#    - VITE_SUPABASE_PROJECT_ID
#    - VITE_RAZORPAY_KEY_ID  (test key for B2C payments)
#    - VITE_VAPID_PUBLIC_KEY (optional — for push notifications)

# 3. start dev server
npm run dev
```

### Apply migrations to staging / prod

Migrations are applied automatically by GitHub Actions on push to `develop`
(staging) or `main` (production). To run manually:

```powershell
$env:SUPABASE_ACCESS_TOKEN = "<your-access-token>"
npx supabase link --project-ref <project-ref>
npx supabase db push
npx supabase functions deploy
```

### Bootstrap your first super admin (one-time)

Super admin signup is intentionally not exposed in the UI. Run this in
Supabase SQL Editor (replace with your auth user UUID — find it via
`select id, email from auth.users where email = 'you@yours.com'`):

```sql
INSERT INTO public.user_roles (user_id, role)
VALUES ('<your-auth-uuid>', 'super_admin'::public.app_role)
ON CONFLICT DO NOTHING;
```

After that, sign in normally and visit `/admin`.

### Required Supabase edge function secrets

Set these via `npx supabase secrets set --env-file <file>` or via the
Supabase Dashboard → Edge Functions → Secrets:

| Secret | Used by | Notes |
|---|---|---|
| `RAZORPAY_KEY_ID` | razorpay-* | platform-wide |
| `RAZORPAY_KEY_SECRET` | razorpay-* | platform-wide |
| `RAZORPAY_WEBHOOK_SECRET` | razorpay-webhook | for B2C order webhooks |
| `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET` | razorpay-subscription-webhook | rotate independently |
| `RESEND_API_KEY` | send-email | https://resend.com (free tier OK) |
| `FROM_EMAIL` | send-email | optional, defaults to `CafeBoost <hello@cafeboost.app>` |
| `VAPID_PRIVATE_KEY` | send-push (future) | pair of `VITE_VAPID_PUBLIC_KEY` |

### Razorpay webhook setup (one-time)

In Razorpay Dashboard → Settings → Webhooks → Add webhook:

- For B2C orders:
  - URL: `https://<project-ref>.functions.supabase.co/razorpay-webhook`
  - Secret: same value as `RAZORPAY_WEBHOOK_SECRET`
  - Events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.created`

- For B2B subscriptions:
  - URL: `https://<project-ref>.functions.supabase.co/razorpay-subscription-webhook`
  - Secret: same as `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET`
  - Events: `subscription.activated`, `subscription.charged`, `subscription.completed`, `subscription.cancelled`, `subscription.halted`, `subscription.pending`

### How a brand new cafe owner experiences the app

1. Owner lands on `/for-cafes` → clicks "Start Free Trial".
2. Two-step signup at `/for-cafes/auth`: account → cafe details.
3. Trigger creates `cafe_subscriptions(status='trialing', trial_ends_at=now()+14d)`.
4. Owner lands on `/dashboard` with two banners:
   - **SubscriptionBanner**: "X days left in your free trial".
   - **OnboardingChecklist**: "Add at least one menu item, etc." → "Go live" button.
5. Owner clicks "Go live" → `cafes.onboarding_completed = true`, `accept_online_orders = true`.
6. Customers can now scan the QR / hit `/cafe/<slug>` and order.
7. Each paid order earns loyalty points (trigger added in Phase 2 fix).
8. Around day 11–14, owner clicks "Choose plan" on the trial banner → `/owner/billing` → picks Growth → Razorpay subscription.
9. Razorpay sends `subscription.activated` webhook → `cafe_subscriptions.status='active'`.
10. Recurring monthly charges trigger `subscription.charged` → status stays `active` and a billing event is logged.

### How super admin uses `/admin`

- **Dashboard** = MRR + signups + GMV at a glance.
- **Cafes** = search any cafe, extend trial / pause / cancel inline. The
  three actions write to `cafe_subscriptions` and to `billing_events` for
  audit.
- **Plans** = edit pricing + features. Frontend `/owner/billing` reflects
  these immediately.
- **Subscriptions** = quick filters into Cafes (just a router page).
- **Billing events** = full audit log of everything.
- **Platform settings** = trial days, grace days, support email, etc.

### What this codebase intentionally does NOT yet have (Phase 4)

These are deliberate to keep v1 shippable:

- No public super-admin signup. Bootstrap via SQL.
- No multi-location chain support — one cafe per owner.
- No per-cafe Razorpay creds (all customer payments flow through the
  platform's Razorpay account).
- No `send-push` edge function yet (table + UI exist; sender is the only
  remaining piece).
- No SEO-friendly routing (`/#/...` URLs are not crawlable).
- No automated cron job to flip stale `trialing` → `past_due`. Compensated
  for by `can_accept_orders` checking `trial_ends_at` directly.

---

## 11. Production-connect workflow (current state, 2026-05-18)

### Where everything lives

| Concern | Where | Notes |
|---|---|---|
| Production Supabase | project ref `qeocxmqqhhvulfwvahdg` | Mumbai region |
| Staging Supabase | project ref `pyheurtjltwhoubdnsxa` | Tokyo region; built clean on the new baseline |
| Frontend production | Vercel (auto-deploys on push to `main`) | reads `VITE_*` env from Vercel dashboard |
| Frontend staging | Vercel (auto-deploys on push to `develop`) | preview URL |
| DB / edge functions | GitHub Actions `deploy.yml` (auto on push to `main`/`develop`) | uses `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` |
| Razorpay (B2C orders) | platform-wide creds in Supabase edge secrets + Vercel env | env vars: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Razorpay (B2B subscriptions) | same platform-wide creds + separate webhook secret | env var: `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET` |
| Transactional email | Resend (https://resend.com) | env vars: `RESEND_API_KEY`, optional `FROM_EMAIL` |

### How `.env.local` is currently configured

`.env.local` points at the **production** Supabase project so the user can
test payments end-to-end (only the production project has the real Razorpay
keys configured). The local Docker stack config is preserved at
`.env.local.bak` — restore it with:

```powershell
Copy-Item .env.local.bak .env.local -Force
```

**Risk callout for any future agent:** when `.env.local` points at
production, every order, booking, profile change, and admin action you take
locally hits real users and real data. Check `VITE_ENVIRONMENT` in the file
before doing anything destructive.

### The legacy-schema reconciliation that production needed

Production's Supabase project predates the May-16 schema rebaselining.
When we tried to apply the new migrations to it, three things had to be
sorted:

1. **63 legacy migration entries on the remote** that don't exist locally
   (they were compacted into the new baseline). Fixed by:
   ```
   supabase migration repair --status reverted <list of 63 versions>
   ```

2. **The new May-16 baseline migrations couldn't run** on production
   because production already had the same tables/types via the old
   migrations. We marked them as already applied:
   ```
   supabase migration repair --status applied 20260516000001 20260516000002 ... 20260516000014
   ```

3. **The new baseline still added some columns/tables** (e.g.
   `cafes.updated_at`, `cafe_invoice_sequences`) that production was
   missing. Fixed by `supabase/migrations/20260516000020_pre_baseline_reconcile.sql`,
   which is fully idempotent (`IF NOT EXISTS` everywhere) so it's a no-op
   on staging or any new environment.

After that, all May-17+ migrations applied cleanly except
`20260517000003_staff_shifts_select_policy.sql`, which collided with a
policy created by an earlier hotfix. We marked that one as applied too.

### Required Supabase edge function secrets on production

Set these via Supabase Dashboard → Settings → Edge Functions → Secrets,
or `npx supabase secrets set --project-ref qeocxmqqhhvulfwvahdg <KEY>=<value>`:

- ✅ `RAZORPAY_KEY_ID` (already configured)
- ✅ `RAZORPAY_KEY_SECRET` (already configured)
- ✅ `RAZORPAY_WEBHOOK_SECRET` (already configured)
- ⚠️ `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET` (NEW — set before testing
  subscription webhooks; rotate independently from the orders webhook)
- ⚠️ `RESEND_API_KEY` (NEW — needed for order/booking confirmation emails)
- 🔵 optional `FROM_EMAIL` (defaults to `CafeBoost <hello@cafeboost.app>`)
- 🔵 optional `VAPID_PRIVATE_KEY` (for the future `send-push` function)

### Bootstrap the first super_admin

Open `scripts/bootstrap_super_admin.sql` and follow the 3-step procedure
in Supabase Dashboard → SQL Editor (production). The script:

1. Looks up the auth UUID of an existing email
2. Inserts a `('super_admin'::public.app_role)` row in `user_roles` for
   that UUID
3. Verifies the role is set

After that, sign in normally and visit `/admin`.

### Razorpay webhook URLs (production)

Set these in the Razorpay Dashboard once the production deploy is verified:

- **Orders webhook** (already configured for B2C):
  - URL: `https://qeocxmqqhhvulfwvahdg.functions.supabase.co/razorpay-webhook`
  - Events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.created`

- **Subscriptions webhook** (NEW for Phase 3 B2B billing):
  - URL: `https://qeocxmqqhhvulfwvahdg.functions.supabase.co/razorpay-subscription-webhook`
  - Events: `subscription.activated`, `subscription.charged`, `subscription.completed`, `subscription.cancelled`, `subscription.halted`, `subscription.pending`

Both webhook secrets must match the corresponding env var in Supabase
edge function secrets.

*Last updated by an AI agent on 2026-05-18 after Phase 3 production deploy.*
