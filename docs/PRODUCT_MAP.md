# CafeBoost — Product Map

> Single source of truth for what the product IS: every surface, role, flow,
> and data entity. Regenerate after major structural changes.
> Verified against the running product on 2026-09-01 (local end-to-end test).

## 1. What CafeBoost is

An all-in-one **B2B2C SaaS** for independent cafes in India:
each cafe gets its own branded ordering PWA + loyalty program + table
bookings + kitchen display + CRM, on a shared multi-tenant backend
(Supabase). Customers get one app for all their local cafes.

- **Currency:** INR (₹), GST-aware invoicing, UPI + Razorpay + cash.
- **Monetization:** cafe subscriptions (14-day trial → paid plans),
  enforced **in the database** (`can_accept_orders` fail-closed RLS/RPC),
  not just the UI.
- **Multi-tenancy:** every row is scoped by `cafe_id`; RLS is the tenancy
  boundary. Owner roles live in `user_roles` + `cafe_staff`.

## 2. The four fronts (verified live)

```
CafeBoost
├── CUSTOMER PWA (mobile-first, bottom-nav shell)
│   ├── Landing / (marketing, live platform stats)
│   ├── Discover /discover (cafe directory)
│   ├── Cafe page /cafe/:slug[/table/:no] (QR entry point → Order | Book)
│   ├── Auth /auth (email+password, magic link, guest browsing)
│   └── App shell /app/*
│       ├── Home, Menu (cart w/ stepper + floating cart)
│       ├── Orders (live tracking timeline Placed→Accepted→Preparing→Ready→Done,
│       │            pay-at-counter / UPI, cancel, refund request, reorder, invoice)
│       ├── Book / Bookings (smart booking: party size, seating prefs, occasions,
│       │            accessibility needs, per-table availability, waitlist, check-in code)
│       ├── Rewards (points from orders: points_per_currency × subtotal)
│       ├── Favorites, Profile, Invoice (GST)
├── OWNER DASHBOARD (desktop sidebar shell) /for-cafes/auth + /dashboard
│   ├── Dashboard — trial banner, setup checklist (menu→details→QR→Go live),
│   │   revenue/orders/avg-ticket/new-customers, trend+hourly+weekly charts,
│   │   hero items, staff speed, command center
│   ├── Orders — Live Board / Completed / Cancelled, accept→prepare→ready→
│   │   complete, collect cash or show UPI QR, refund, cancel, ETA
│   ├── Bookings — Today/Upcoming/Waitlist/Past, assign table, check-in,
│   │   no-show tracking
│   ├── Customers, Loyalty (rewards config), Menu (CRUD), QR codes
│   │   (single-cafe + per-table), Tables (floor plan), Staff (invite links),
│   │   Payments, Billing (plan selection), Settings (general/features/KDS/
│   │   notifications)
├── STAFF / KDS
│   ├── Staff portal /staff/* — runner queue, history, stats, shift
│   │   (clock in/out, breaks). Join via owner invite link /staff/join?invite=…
│   └── KDS /kds — login-less kitchen tablet; pairing via one-time code
│       (+ PIN fallback) from Settings→KDS; Kanban New→Cooking→Ready
└── SUPER-ADMIN /admin/* — MRR, cafe count, signups, GMV(30d),
    subscription breakdown, cafe browser, subscriptions, plans,
    billing events, platform settings
```

## 3. Roles

| Role | How granted | Where used |
|------|-------------|-----------|
| customer | self-signup | /app/* |
| owner | signup via /for-cafes/auth (creates cafe) | /dashboard, /owner/* |
| runner/manager/chef/waiter/cashier | owner invite link | /staff/* |
| super_admin | manual DB grant | /admin/* |
| guest | anonymous session | browse only |
| kds device | pairing code → device token, no user | /kds |

Sessions are **tab-isolated** (per-tab sessionStorage bucket + per-tab
storage key, BroadcastChannel disabled) so owner + customer can coexist in
one browser — deliberate, verified working.

## 4. Data model (36 tables, 63 migrations)

Core: `cafes`, `profiles`, `user_roles`, `menu_items`, `orders`,
`order_items`, `bookings`, `tables`.

Commerce: `cafe_subscriptions`, `subscription_plans`, `billing_events`,
`payment_attempts` (idempotent audit), `cash_drawer_transactions`,
`cash_collections`, `cafe_invoice_sequences`.

People: `cafe_staff`, `cafe_staff_codes`, `staff_shifts`, `staff_breaks`,
`staff_performance_snapshots`.

Loyalty/CRM: `loyalty_memberships`, `loyalty_rewards`, `loyalty_transactions`,
`reward_redemptions`, `customer_favorites`, `customer_visits` (1 row per
(customer, cafe, session), written by the order RPC), `customer_feedback`, `referrals`,
`notifications`, `push_subscriptions`.

Ops/meta: `kds_devices`, `kds_pairing_attempts`, `activity_logs`,
`security_audit_log`, `platform_settings`, `split_bills`.

Money rules enforced in SQL: `place_order_and_update_loyalty` (price
recalculation server-side, rate limits), `record_payment_capture`
(amount check ±₹1), `record_payment_refund` (accumulating partial refunds),
loyalty crediting via trigger on payment capture (no double-credit).

## 5. Edge functions (8, Deno)

`razorpay-create-order` → checkout session · `razorpay-verify` → marks paid
(signature + rzp-order binding + API re-fetch) · `razorpay-webhook` →
payment events (HMAC) · `razorpay-create-subscription` → plan signup ·
`razorpay-subscription-webhook` → lifecycle · `razorpay-refund` → owner
refunds · `send-email` → transactional (server-to-server only) ·
`send-push` → VAPID web push.

Shared helpers in `supabase/functions/_shared/http.ts` (CORS allowlist,
json, input guards). Secrets via `supabase secrets set`, never in repo.

## 6. Verified end-to-end flows (2026-09-01, local)

✅ Owner signup → cafe creation → go-live checklist → menu CRUD → live
✅ Customer signup (returnTo honored) → cart → cash order placed
✅ Realtime: order appears on owner Live Board + notification badge
✅ Lifecycle: accept → preparing → ready → collect cash → complete;
   customer timeline + poll reflects it; loyalty +53 pts auto-credited
✅ Owner dashboard analytics update (revenue, orders, hero items)
✅ KDS pairing (code) → Kanban board
✅ Staff invite → join → runner portal → clock in/out
✅ Booking: tables → slot → confirmation code → owner "All" tab + actions
✅ Admin: metrics, subscription breakdown (super_admin via DB grant)
✅ Landing stats update live (cafes, orders, cities)

Known product bugs found during that pass are tracked in
`docs/LAUNCH_READINESS.md` (B1–B4).

## 7. Where things live

```
src/pages/{app,owner,staff,admin}   # route pages by audience
src/components/{ui,design-system}   # Radix primitives / motion DS
src/hooks + src/services            # data layer (react-query + supabase)
src/integrations/supabase           # client (tab-isolated) + generated types
supabase/migrations                 # 63 SQL migrations — source of truth
supabase/functions                  # 8 edge functions + _shared/
src/test/{functions,integration,e2e}# vitest suites + playwright
docs/                               # this file, DEVSETUP, ARCHITECTURE, ROADMAP
```

Quality gates (enforced by lefthook pre-commit + CI):
`npm run lint` (0 errors) · `npm run typecheck` · `npm run test` (30 tests,
incl. live-DB integration) · `npm run build` · `npm run supabase:db push`.
