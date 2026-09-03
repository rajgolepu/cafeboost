# CafeBoost — Launch Readiness Assessment

> Honest state of the product as of 2026-09-01, based on: full code review,
> live end-to-end testing of every surface against a fresh local Supabase,
> and verification of every claim in PRODUCTION_READINESS_PLAN.md (2026-05-23).
> Companion: `docs/PRODUCT_MAP.md`.

## Verdict

**The product works.** Every core flow — owner onboarding, ordering,
realtime order lifecycle, KDS, staff shifts, bookings, loyalty, admin
metrics — ran end-to-end in a fresh environment. Quality gates are green
(lint 0 errors, typecheck, 30/30 tests, production build, lefthook+CI).
The May audit's critical items are now fixed: CSP + Sentry PII scrubbing +
auth resilience (3b0de55), money-path hardening (7c9b80c: cross-order
replay block, refund accumulation, spam-relay lockdown, CORS allowlist,
idempotent payment audit).

What stands between this and "sellable" is **data-correctness bugs in
secondary flows, scattered debt, and launch ops** — not architecture.

## P0 — Bugs that break trust (fix before any paying customer)

Found by live testing, all reproducible locally. **Status: all four fixed**
(2026-09-02) in `20260901130000_fix_p0_product_bugs.sql` + `src/lib/date.ts`,
each with a regression test (`src/test/integration/p0-product-bugs.test.ts`,
`src/test/date.test.ts`). Remaining ops item for prod: the legacy-rows audit
noted inside the migration header (B3).

- **B1 · New cafes have zero tables.** `20260616072943_seed_default_tables.sql`
  backfilled tables only for cafes existing at migration time; nothing seeds
  new cafes. Booking page shows "0 of 0 tables free", Book button disabled —
  and the onboarding checklist never mentions Tables.
  FIXED: `trg_seed_default_tables` trigger on `cafes` INSERT + idempotent
  backfill; "Review your tables" step added to the go-live checklist.
- **B2 · Owner Bookings "Today" tab hides fresh bookings.** Today filter is
  computed in UTC while `booking_date` is stored in the cafe's local date
  (IST). Any booking made 00:00–05:30 IST for that day is invisible under
  Today (visible only under All). Fix: derive "today" from the cafe's
  timezone (`cafes.timezone` exists) consistently on both write and read.
  FIXED: `localDateStr()` helper (local calendar, never UTC) used on every
  read/write site (owner+app Bookings, Payments, Book); unit-tested. The
  multi-region `cafes.timezone` refinement stays open for P2.
- **B3 · GMV/revenue divided by 100.** `get_platform_metrics` +
  `list_cafes_for_admin` (20260621000001) divide `total_amount` by 100
  "because it is paise" — but schema + all write paths store INR. A ₹530
  paid order shows GMV ₹5. A pilot-era data ambiguity got patched as a
  permanent metric bug. Fix: remove /100, one-time audit of legacy rows for
  paise-scale values, and add an assertion comment that total_amount is INR.
  FIXED: both RPCs rewritten (total_amount treated as INR, tripwire-tested);
  legacy-rows audit is a documented pre-prod step in the migration header.
- **B4 · customer_visits is never written.** `place_order_and_update_loyalty`
  stores `login_session_id` on orders, the table + unique constraint exist,
  but no code inserts rows — visit analytics ("1 visit per session") are
  silently dead. Fix: insert on first order per (customer, cafe, session)
  inside the order RPC.
  FIXED: the RPC now records the visit (ON CONFLICT keeps it 1-per-session);
  integration-tested incl. the no-duplicate-on-repeat-order case.
- **B5 · KDS could never see or accept placed orders.** kds_get_orders
  filtered to accepted/preparing/ready and kds_act_on_order had no accept
  action, so a kitchen running only a tablet never saw cash orders until the
  owner accepted them on the phone. FIXED: placed tickets appear under
  "New tickets" with an Accept button (placed → accepted, sets accepted_at).
- **B6 · Modifying a booking's time/date always crashed.**
  modify_booking_atomic computed `(_min_lead / 60) * INTERVAL '1 hour'` —
  interval × interval is a type error, so "Modify booking" failed on every
  use. FIXED (integer minutes → interval cast).
- **B7 · Table-only booking moves skipped the conflict check** (latent,
  same function): _new_end was NULL when only the table changed, so moving a
  booking onto a taken table silently succeeded. FIXED: slot window is
  always resolved.
- **B8 · Menus of non-onboarded cafes leaked to anonymous users.**
  menu_items "Public read menu" was USING (true); now gated on the cafe's
  onboarding_completed, matching the cafes-side rule (anon also got the
  SELECT grant on cafes so policy subqueries evaluate instead of erroring).

B5–B8 were surfaced by `src/test/integration/product-audit.test.ts`, a
19-test full-product audit running every actor (owner/customer/staff/KDS
device/anon/foreign owner) against the real DB, including the RLS
tenant-isolation matrix. All 59 unit+integration tests pass.

## P1 — Ship-blockers for public launch (1–2 weeks)

1. **Payments in staging reality:** verified signatures/logic via unit
   tests, but no Razorpay keys configured anywhere. Do one real ₹1
   test-mode checkout + webhook round-trip on staging; set
   `RAZORPAY_*`, `RESEND_API_KEY`, `EMAIL_INTERNAL_SECRET`, VAPID keys.
2. **Seed/demo story:** no `supabase/seed.sql`. Fresh environments (CI,
   new devs, demos) are empty. Add seed: demo cafe + menu + tables + plans
   + test users (B1 fixes the tables part).
3. **E2E suite in CI:** `live-order-lifecycle.spec.ts` + `smoke.spec.ts`
   exist but don't run in CI and need `.env.e2e` credentials. Wire
   Playwright into ci.yml against local Supabase.
4. **Remote/production DB pipeline:** DEVSETUP is local-first (correct),
   but there is no documented, tested path for migrations → staging →
   prod, no staging project standing, and no remote (pushes deferred).
5. **Password policy inconsistency:** ResetPassword accepts 6 chars while
   all other flows require 8 (also minLength attr mismatch inside the same
   file). One-line fixes.

## P2 — Debt that slows every future change (ongoing)

- **Type safety:** ~39 console.* in src, residual `any`/double-casts
  (FloatingCart, cartContext, owner/staff order hooks), 6 files with
  eslint-disable. Phase 2 of the old plan still open.
- **Component tests:** zero page/component tests; only edge-function,
  integration, and scrubber tests exist. Coverage thresholds not set.
- **Section-level ErrorBoundary** only at top level — one page crash takes
  the whole SPA (old plan 5.2; ErrorBoundary exists but isn't nested per
  route group).
- **SEO:** HashRouter blocks per-cafe SEO (old plan 6.5). Needed before
  "discover cafes" is a real acquisition channel: BrowserRouter + Vercel
  rewrites (already present), per-page meta/OG, sitemap for /cafe/:slug.
- **Bundle:** vendor-charts 406KB and QrScannerDialog 414KB chunks
  (scanner already lazy). Fine to launch; revisit when mobile perf data
  exists.
- **Visitor-facing polish from live test:** after reload on /app/book the
  active-cafe context resets to "Pick a cafe" with an empty page.

## P3 — Later (post-launch)

- Multi-currency (currently INR-hardcoded by design — fine for India GTM).
- Rate limiting on send-email is solved by auth lockdown; revisit if any
  browser caller is ever reintroduced.
- staff_performance_snapshots has RLS enabled but zero policies
  (deny-all) — intentional until the feature ships; document it.
- Version is 0.0.0; set 1.0.0 at launch and surface in the footer.

## What "done" looks like

- P0 bugs fixed with regression tests (each maps to a vitest/SQL check).
- A staging Supabase project + documented promote path; demo seed.
- One real test-mode payment verified end-to-end on staging.
- Playwright in CI against local Supabase (green on PRs).
- Then: flip marketing on, onboard pilot cafes, watch Sentry.

## Working agreement going forward

Trunk-based on `develop` (feature branches → PR → squash), `main` =
releasable. Every schema change = migration + regenerated types. Every bug
fix = a failing test first where feasible. Gates: lint/typecheck/test/build
(pre-commit + CI). This branch (`feat/production-ready`) merges to
`develop` once P0 items land.
