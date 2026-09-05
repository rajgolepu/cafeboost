# CafeBoost — Full Product Audit & Launch Plan (September 2026)

> Complete audit of branch `develop` (commit `bd97330` + 3 uncommitted UI files),
> run 2026-09-04/05. Methodology: 4 parallel deep audit sweeps (backend & security,
> frontend code quality, product completeness & India-market readiness, performance
> & testing/CI) + direct verification of all quality gates + live browser
> verification of the app. Every finding below cites file:line evidence from the
> sweep that verified it. This doc supersedes LAUNCH_READINESS.md as the current
> launch assessment.

---

## 1. Executive summary

| Dimension | Score | Verdict |
|---|---|---|
| Backend & security | **8 / 10** | No P0 tenant-bypass or secret-leak remains; money-path hardening is textbook. 3 concrete P1s left. |
| Frontend code quality | **7 / 10** | Clean strict types, zero suppression, good routing/PWA. Architectural consistency debt (service layer bypassed). |
| Performance | **7 / 10** | Effective code-splitting, sane query defaults, no N+1. But zero pagination and zero memoization anywhere. |
| Testing & CI | **5 / 10** | 59/59 pass but ~26 highest-value tests silently skip in CI; e2e never runs in CI; deploy pipeline has real gaps. |
| Product completeness | **7 / 10** | The full B2B2C loop (QR order → pay → kitchen → loyalty → analytics → subscription) is DONE. |
| India-market fit | **4 / 10** | Payments/IST pass; auth (no phone OTP), localization, GST slabs, FSSAI, notifications all fail or gap. |
| **Overall product** | **≈ 6.5 / 10** | **A genuinely solid beta-grade product ~4–6 weeks of focused work from a launchable pilot beta in India (~8–10 weeks to competitive parity).** |

**One-line verdict:** CafeBoost is *sellable-soon* but not *launch-ready-today*. The
money paths and multi-tenant security are unusually strong for a product at this
stage — stronger than typical competitor v1s — but the product has never
processed a real payment, Indian customers can't sign in the way they expect to,
the marketing page contradicts the actual billing price, and the deploy pipeline
can push unreviewed code and migrations to production.

### Gates verified directly (this audit)

- `tsc --noEmit`: **PASS**, 0 errors, 0 `@ts-ignore`/`as any` in production code
- `eslint`: **PASS**, 0 errors / 16 warnings (all `react-refresh/only-export-components`)
- `npm run build`: **PASS** in 13.4s, dist 3.2 MB
- `npm run test`: **59/59 pass** — *but see testing caveat below*
- Live browser check: `/` (customer landing), `#/for-cafes` (marketing), and the
  new "See it live" button → `#/cafe/brew-and-bite` all render fully, no crashes.
  The 3 uncommitted UI files (hover/z-index polish on landing pages) are verified
  working and safe to commit.

---

## 2. What is genuinely good (keep and protect)

1. **Thick-database money integrity** — server-side price recalculation on
   `place_order_and_update_loyalty` (client can't forge prices), constant-time
   HMAC verification + Razorpay API re-fetch in `razorpay-verify`, cross-order
   replay blocked, accumulating partial refunds, idempotent payment audit,
   DB-enforced subscription gate on order INSERT
   (`20260518170001_subscriptions_schema.sql:495`).
2. **RLS everywhere, verified** — all 36 tables enabled, 173 policies audited;
   cafe_id scoping via `is_cafe_owner`/`cafe_staff`; historical exploits
   (role escalation, secret columns, global refund auth) all found and fixed
   in the migration trail (`20260520000000_critical_security_fixes.sql`).
3. **Least-privilege SQL manifest** — blanket `REVOKE ... FROM PUBLIC, anon,
   authenticated` then grant-by-grant (`20260516000013_grants.sql`); every
   SECURITY DEFINER function pins `search_path`.
4. **Loginless KDS** — code+PIN pairing with server-side rate limiting
   (`kds_pair_device_v3`), stale-token self-healing, full ticket lifecycle.
5. **Smart booking engine** — party-size slot grids, scarcity signals,
   auto-waitlist with position, atomic conflict-checked modify.
6. **Frontend hygiene** — zero `any`/`@ts-ignore`/`console.log`/TODO rot in
   production; excellent "why" documentation in `useAuth.tsx`, `cafeContext.tsx`,
   `owner/Orders.tsx` realtime pattern; effective lazy routing with idle preloading.
7. **Sentry privacy engineering** — PII scrubbing with 8 unit tests, masked
   inputs, DPDP-aware defaults.
8. **Deep owner analytics** — `get_owner_analytics` RPC covers revenue, peak
   hours, staff performance, LTV, cancellation/refund rates, WoW growth.

---

## 3. Consolidated findings (cross-sweep, de-duplicated, ranked)

### P0 — launch blockers (money, legality, or pipeline safety)

| # | Finding | Evidence | Fix |
|---|---|---|---|
| 0.1 | **No real payment has ever been verified** — no Razorpay keys configured anywhere; signature logic proven only by unit tests; no test-mode ₹1 checkout or webhook round-trip has ever run on staging | LAUNCH_READINESS P1.1; no keys in env examples | Stand up a staging Supabase project + Razorpay test account; run and record a full checkout → webhook → capture → refund round-trip before any cafe goes live |
| 0.2 | **Marketing pricing contradicts the database** — landing says Growth ₹1,999/mo yearly and Roastery ₹3,999/mo yearly; DB (what billing charges) says ₹24,990/yr and ₹49,990/yr | `src/pages/Landing.tsx:308-327` vs `20260518170001_subscriptions_schema.sql:515-524` | Make the landing read live from `subscription_plans`; until then, fix the hardcoded numbers |
| 0.3 | **Refund double-spend race (TOCTOU)** — two concurrent refund calls both read `refunded_amount = 0`, both pass the cap check, both refund the full amount at Razorpay | `supabase/functions/razorpay-refund/index.ts:59-75` (read before Razorpay call, no row lock) | `SELECT ... FOR UPDATE` on the order row before computing the cap, or move the whole cap-check+refund into one sequential SECURITY DEFINER RPC |
| 0.4 | **Deploy pipeline can ship broken/unreviewed code to prod** — deploy.yml does not depend on CI passing; prod DB migrations auto-push on merge to `main` with `--include-all`; security scans (npm audit with `continue-on-error`, trufflehog) don't run on PRs at all | `deploy.yml:57,75`; `security.yml:26` | Gate deploy on CI success (`workflow_run`); drop `--include-all`; run security scans on `pull_request` and make critical findings fail |
| 0.5 | **No phone OTP login** — email/password + magic link only; phone field is optional profile metadata with a US placeholder ("+1 555 123 4567"). Indian QR walk-ins won't convert | `src/pages/Auth.tsx` | Supabase phone provider + SMS gateway (MSG91/Twilio) + OTP-first auth UI; keep email as secondary |
| 0.6 | **The highest-value test suite silently skips in CI** — ~26 tests covering RLS/tenancy/booking/loyalty (the core of a multi-tenant SaaS) skip when no DB is provisioned and report as "passed" | `src/test/integration/product-audit.test.ts:95-99` skip guard; no `supabase start` in ci.yml | CI job with a real Postgres/Supabase before `npm run test`; convert internal skips to `ctx.skip()` so they surface |

### P1 — must fix before charging real money

| # | Finding | Evidence | Fix |
|---|---|---|---|
| 1.1 | **KDS device tokens never expire, never rotate, can't be revoked per device** — a stolen tablet keeps full order authority forever; token alone is the entire credential (granted to `anon`) | `20260516000009_kds.sql:71-77`; `20260902000000_kds_accept_placed_orders.sql:24`; `src/lib/kdsDevice.ts:17` | Add `expires_at`, rotate on pairing/idle, add `revoke_kds_device(device_id)` RPC, enforce expiry in both token-gated functions |
| 1.2 | **Subscription webhook: unhandled DB error path leaks internals + no idempotency on `subscription.charged` status updates** (only `billing_events` is deduped) | `razorpay-subscription-webhook/index.ts:83-89` (lookup before try), `:183-186` (raw error text in response) | Move lookup inside try; return generic body; add dedup guard to charged updates |
| 1.3 | **No subscription dunning/trial-expiry cron** — failed B2B payments halt silently to `past_due` with no owner notification; expired trials rely on a direct `trial_ends_at` check; only 1 cron job exists (analytics) | `razorpay-subscription-webhook/index.ts:144`; `20260516000014_realtime_and_cron.sql:56` | Add pg_cron jobs: trial-expiry sweep, past-due dunning emails/pushes |
| 1.4 | **No e2e coverage of the online money path, KDS pairing, or bookings — and Playwright never runs in CI** | `ci.yml` has no playwright job; only 2 specs exist, cash-path only, secret-gated | Add CI e2e job (playwright config is already headless-ready); write Razorpay-test-mode, pairing, and booking specs |
| 1.5 | **Zero pagination strategy** — 139 `.from()` calls, 0 `.range()`; owner bookings loads `limit(500)` and computes stats client-side; loyalty member lists unbounded | `owner/Bookings.tsx:80`; `owner/Loyalty.tsx:66` | Move booking stats into the existing `get_owner_analytics` RPC pattern; add `.range()` pages to heavy lists |

### P2 — should fix before/soon after launch

| # | Finding | Evidence |
|---|---|---|
| 2.1 | Staff invite codes are 6 chars of client-side `Math.random()` (~31 bits) with no join attempt limiting — brute-forceable to become staff of an arbitrary cafe | `owner/Staff.tsx:28`; `20260516000003_cafe.sql:98-131`; granted to authenticated `20260516000013_grants.sql:135` |
| 2.2 | `start/pause/resume_order_timer` have no tenancy check (the read function got the fix, the three writers never did) — any signed-in user can mutate any tenant's timers | `20260516000005_ordering.sql:661-689` vs `20260810000001_fix_order_timer_status_tenancy.sql` |
| 2.3 | `simulate_payment` body still exists in DB (grant removed, but a future migration could re-grant it — this class of accident already happened once) | `20260516000005_ordering.sql:398-436`; cf. `20260519170000` |
| 2.4 | Subscription activation trusts `notes.internal_plan_id` and re-reads *current* plan price — no checkout-time price persistence, no `is_active` revalidation at activation | `razorpay-subscription-webhook/index.ts:98-121` |
| 2.5 | `get_public_platform_stats` granted to `anon`, bypasses RLS — competitors can probe platform-wide growth live | `20260614160000_public_platform_stats_for_landing.sql` |
| 2.6 | Customer Orders page triple-refetches (staleTime 0 + 15s poll + focus refetch) when a realtime channel pattern already exists to copy | `app/Orders.tsx:139-142`; pattern in `FloatingCart.tsx:103` |
| 2.7 | No `React.memo` anywhere — realtime order board re-renders every ticket on each payload; owner order search has no debounce | grep count 0; `owner/Orders.tsx:58` |
| 2.8 | Both landing pages pay ~51 KB gzip for GSAP in a shared chunk misleadingly named after a 30-line component; framer-motion (already loaded) could do the reveals | `dist/assets/ScrollToSection-*.js`; `Landing.tsx:13-14` |
| 2.9 | `preloadAllCustomerChunks()` idle-downloads the entire customer app for landing-only visitors, negating code-splitting | `App.tsx:80`; `main.tsx:42` (also invoked twice — one site is redundant) |
| 2.10 | 4 of 8 edge functions have zero tests, including `razorpay-create-subscription` and the subscription webhook that gates revenue | no colocated tests; src/test/functions covers only 4 |
| 2.11 | No Web Vitals reporting, no offline UI (no `navigator.onLine` handling anywhere), no PWA install prompt | grep 0 hits |
| 2.12 | GST invoice gaps: no financial-year series reset (`INV/24-25/00001`), no IGST, no per-item GST slabs (single cafe-level rate), no HSN codes, no credit-note series for refunds, invoice "download" is only `window.print()` | `20260518150000_invoice_race_and_loyalty_credit.sql:20-33`; `app/Invoice.tsx:91-189` |
| 2.13 | No FSSAI license field (competitors print it on invoices; every cafe legally needs one) | grep 0 hits |
| 2.14 | No seed.sql / demo environment — every sales demo starts from a blank DB | `supabase/seed.sql` missing |

### P3 — hygiene & polish

- Customers can SELECT `orders.razorpay_signature` (low-value leak; strip from client projections).
- `orders_customer_select` was dropped; `Customer own orders` policy verified safe — no action, just keep an eye.
- 7 `select()` (select-all) sites should enumerate columns; `public/logo.jpeg` is 94 KB while a 7 KB webp exists.
- Cash drawer: tables exist (`cash_drawer_transactions`, `cash_collections`) but zero UI reads/writes them.
- Takeaway is implicit (no table number) — no explicit takeaway/pickup mode; delivery absent entirely (fine for v1, note for roadmap).
- Dark mode configured but only ~8 pages carry `dark:` variants — decide the baseline and document it.
- 16 `react-refresh/only-export-components` lint warnings (extract shared constants from component files).
- INR formatting inconsistent: `lib/currency.ts` uses plain `toFixed(2)` while admin pages use `en-IN` grouping; dashboard ticks show "₹5k".

---

## 4. The launch plan

### Phase 0 — "Prove the money works" (Week 1 — gate for everything else)

1. Commit the verified UI polish (3 files, browser-verified this audit).
2. **Real Razorpay test-mode round-trip on a staging project**: configure keys as
   Supabase secrets, run ₹1 checkout → webhook → capture → partial refund →
   verify signature/amount/idempotency end-to-end. Record the evidence. (P0.1)
3. Fix the refund TOCTOU race (P0.3) — one migration/edge-function change, then
   add a concurrency regression test.
4. Fix landing pricing to read from `subscription_plans` (P0.2) — 1 day.
5. Pipeline safety (P0.4): deploy gated on CI; security scans on PRs;
   `npm audit` no longer `continue-on-error`.
6. CI DB (P0.6): provision Postgres/Supabase in the test job so the ~26
   integration tests actually run and skips are visible.

**Exit criteria:** a real (test-mode) payment captured and refunded with CI
green and every prior integration test genuinely executing.

### Phase 1 — India launch blockers (Weeks 2–4)

1. **Phone OTP auth** (P0.5): Supabase phone provider + MSG91/Twilio; OTP-first
   signup on QR entry; keep email magic link as secondary. ~1 week.
2. **KOT/thermal printing**: browser-print KOT on order accept (80/20 for
   v1 — no printer agent needed) — covers the "tablet dies" failure mode. ~3 days.
3. **WhatsApp/SMS notifications** via MSG91/Gupshup for owner order alerts and
   booking confirmations. ~4 days.
4. **GST invoice hardening** (P2.12): FY series, per-item GST slabs + HSN,
   IGST support, proper PDF download (not print), credit-note series on refunds.
   ~1 week.
5. **Security P1s**: KDS token expiry/rotation/revocation (1.1), subscription
   webhook hardening (1.2), staff invite server-side crypto codes + rate limit
   (2.1), timer tenancy guards (2.2), drop `simulate_payment` (2.3). ~4 days total.
6. **seed.sql + demo cafe** (2.14) — makes sales demos and e2e deterministic.

### Phase 2 — Trust, performance, and operations (Weeks 4–6)

1. Subscription dunning + trial-expiry cron + owner payment-failure alerts (1.3).
2. E2E in CI + new specs: online payment (Razorpay test), KDS pairing, booking (1.4).
3. Pagination on the three hot lists (bookings, completed orders, loyalty) (1.5).
4. Customer Orders → realtime channel instead of 15s poll (2.6);
   memoize KDS/order-board ticket components + debounce search (2.7).
5. Per-layout ErrorBoundaries (owner/staff/customer) so one page crash
   degrades that page only.
6. Web Vitals → Sentry, offline banner, PWA install prompt (2.11).
7. FSSAI field on cafe profile → printed on invoices (2.13).

**Exit criteria: pilot beta with 2–3 real cafes in one city, charging real money
(Razorpay live keys), with owner WhatsApp alerts and printed KOTs.**

### Phase 3 — Contributor experience (parallel track, ongoing)

The goal: a new engineer ships a correct first PR within day one.

1. **Enforce the service layer** — today 35 page files query Supabase inline,
   bypassing `src/services/` (which only ~3 pages import). Extract queries into
   services/hooks over time, starting with the duplicated domains:
   favorites (`app/Menu.tsx:38-65` vs `customerFavoritesService.ts`),
   tables (`owner/Tables.tsx` + `owner/Bookings.tsx` vs `tableManagementService.ts`).
   Then add an ESLint `no-restricted-imports` rule on
   `@/integrations/supabase/client` outside `services/`+`hooks/`.
2. **Standardize on react-query** — ~20 pages still hand-roll
   `useEffect + useState + setLoading`; the query-key convention
   (`["entity", cafeId?]`) is already good, extend it everywhere.
3. **Decompose `app/Book.tsx`** (844 lines, ~25 useState) into step components
   (`book/SlotGrid`, `TablePicker`, `ConfirmationCard`) + a wizard reducer.
4. **One `loading` prop on the Button primitive** — removes ~61 duplicated
   inline `Loader2 + disabled` pairs.
5. **Use generated DB types** — derive row types from
   `Database["public"]["Tables"]["x"]["Row"]` (the pattern `cartContext.tsx:8`
   already does correctly) instead of 125 hand-rolled interfaces; kills the
   `as unknown as` casts in `Menu.tsx:99`.
6. **Test the 4 untested edge functions** (create-subscription,
   subscription-webhook, send-email, send-push) using the existing
   mock-harness pattern from `src/test/functions`.
7. **Docs refresh**: AGENTS.md branch claim is stale (`feat/animated-modern-ui`
   vs actual `develop`), migration count drifted (docs say 63/68, disk has 71),
   ROADMAP still lists refund-flow and push-trigger items as open though they're
   done — while its "Phase 4 later" items (WhatsApp, thermal, inventory) are the
   actual launch blockers. Regenerate `/init`.

### Phase 4 — competitive parity (Months 2–3, post-launch)

- Zomato/Swiggy/UrbanPiper aggregation (the biggest parity gap vs Petpooja/POSist)
- Inventory & wastage logging
- Offline mode (IndexedDB caching) for customer PWA + KDS
- Per-cafe settlement (Razorpay Route) — today money flows through the
  platform account with no payout tooling
- Hindi i18n framework
- Cash drawer UI (tables already exist), explicit takeaway mode, referral/split-bill

---

## 5. Rating rationale in one paragraph each

**Why not launch-ready today:** the product has never moved real (even test-mode)
money end-to-end; its marketing page quotes prices the billing system won't
charge; Indian customers can't sign in with a phone number; the kitchen has no
paper fallback; and the deploy pipeline can push unreviewed migrations to
production independently of CI. Each of these is individually small — together
they're the difference between a demo and a business.

**Why closer than it looks:** every blocker is concrete, well-scoped, and
unblocked by patterns that already exist in the codebase. The realtime channel
that fixes customer-order polling already ships in FloatingCart. The service
layer that should own all queries already exists and is well-typed. The refund
cap check that needs a row lock already exists in the DB RPC — the edge function
just needs to use it. Nothing in this plan requires architectural rework; the
architecture is the part that's already right.

---

*Audit artifact. Findings verified against code as of 2026-09-05; supersedes
LAUNCH_READINESS.md assessments. Regenerate after Phase 0–1 land.*

---

## Appendix A — Fix log (2026-09-05 night sprint)

Fixes landed on `develop` (uncommitted working tree) following this audit and
cross-checking the Gemini audit report. Gemini's claims were verified one by
one before acting: refund race **TRUE**, timer tenancy **TRUE**, KDS/staff
weaknesses **TRUE**, `simulate_payment` **STALE** (already dropped in
`20260517000001`). Live-DB verification also found one bug BOTH audits
missed (A6 below).

| # | Fix | Finding | Files |
|---|-----|---------|-------|
| A1 | Refund TOCTOU double-spend closed: `claim_refund_amount` takes the row lock and reserves the balance BEFORE the Razorpay call; `release_refund_claim` gives it back on Razorpay failure; `record_payment_refund` finalises | P0.3 / Gemini §1.1 | `supabase/migrations/20260905000000`, `razorpay-refund/index.ts` |
| A2 | Timer tenancy guards on start/pause/resume + **dropped the stale one-arg `get_order_timer_status`** that kept the "fixed" read hole open in live DBs | P2.2 / Gemini §1.2 (+extra) | `20260905000000` |
| A3 | KDS tokens: `expires_at` (90-day pairing, 30-day staleness) enforced in both token-gated RPCs; new pairings get explicit expiry | P1.1 / Gemini §1.3 | `20260905000000` |
| A4 | Staff invites: `generate_staff_invite` RPC (10-char CSPRNG, owner-only); `join_staff_with_code` per-user rate limit; Staff.tsx no longer mints codes client-side | P2.1 / Gemini §1.5 | `20260905000000`, `owner/Staff.tsx` |
| A5 | Subscription webhook: lookup moved inside try/catch, generic 500 body (no internals leak), checkout-time price locked in Razorpay notes | P1.2 + P2.4 | `razorpay-subscription-webhook`, `razorpay-create-subscription` |
| A6 | **Brute-force limiters were dead code** — plpgsql `RAISE` rolled back the attempt-log INSERTs, so neither the KDS pairing limiter nor the new staff-join limiter ever persisted an attempt. All user-input failures in both RPCs now return in-band `{"error": ...}` so the log commits; callers updated | found during live testing | `20260905000000`, `KDS.tsx`, `staff/Join.tsx` |
| A7 | FY invoice series `INV/26-27/000001` (Apr–Mar), composite `(cafe_id, fy)` PK; existing numbering continues monotonically | P2.12 | `20260905010000` |
| A8 | Trial-expiry sweep + dunning cron (`sweep_subscription_lifecycle`, hourly) with `billing` notification kind; platform stats served from a 10-min-cached materialized view instead of live anon counts | P1.3 + P2.5 | `20260905010000` |
| A9 | Deploy gated on CI success (`workflow_run`), pins the exact CI-validated SHA, drops `--include-all`; security scans run on PRs and `npm audit` no longer `continue-on-error` | P0.4 / Gemini §2 | `.github/workflows/{deploy,security}.yml` |
| A10 | CI provisions a real Supabase stack (`test-db` job) so the 26 integration tests actually run; new `e2e-smoke` job runs Playwright; silently-skipping tests converted to visible `ctx.skip()` | P0.6 / Gemini §2 | `ci.yml`, `src/test/integration/*` |
| A11 | Landing pricing reads live from `subscription_plans` (anon-readable) — monthly ₹999/₹2,499/₹4,999, yearly ₹833/₹2,083 (24,990/12) — matching what billing charges; hardcoded numbers remain only as offline fallback | P0.2 / Gemini §3 | `Landing.tsx` |
| A12 | Per-layout ErrorBoundaries (customer/owner/staff) so one page crash degrades only that page; offline banner + PWA install prompt; customer Orders realtime channel replaces 15s polling; KDS tickets memoized | P2.6/2.7/2.11, frontend audit #5/#10 | `ErrorBoundary.tsx`, 3 layouts, `ConnectivityBanner.tsx`, `app/Orders.tsx`, `KDS.tsx` |
| A13 | `supabase/seed.sql` — demo owner (`demo@cafeboost.test` / `demo1234`), Brew & Bite cafe (opening hours included — fixes the L2 gap for fresh installs), 7 menu items, all idempotent | P2.14 / Gemini §4 | `supabase/seed.sql` |
| A14 | 10 new integration regression tests covering every fix above (concurrent-claim race, tenancy, KDS expiry/revocation, invite entropy/lockout, FY series, sweep) | — | `src/test/integration/audit9-security-fixes.test.ts` |

**Verification state:** `tsc` 0 errors · ESLint 0 errors (16 pre-existing
warnings) · 71/71 tests (36 integration genuinely executed against the live
DB) · build OK (3.2 MB) · Playwright smoke 2/2 · live browser: pricing
monthly+yearly DB-verified, KDS bogus-code in-band error toast confirmed,
orders/staff-join pages render.

**Still open for the user:** Phase 0 remainder — staging Supabase + real
Razorpay test keys + ₹1 checkout round-trip (P0.1, needs secrets), KOT
print + WhatsApp (Phase 1), committing/pushing this work. Phone OTP (P0.5)
shipped and verified with REAL SMS through the owner's android-sms-gateway
rig — see Appendix B.1 (production DLT sender still a commercial-growth
decision).

## Appendix B — Phone-OTP login + two P0s found while building it (2026-09-05, day session)

### B.1 Phone-OTP login shipped (P0.5)

- **Flow:** customer Auth page now has an Email/Phone toggle. Phone: enter
  10-digit Indian mobile (auto `+91`; full E.164 also accepted) → `otp-send`
  edge function issues a 6-digit CSPRNG code via the service-role RPC
  `otp_create_request` (stored ONLY as salted sha256; 5-min expiry;
  1 send/60s/phone, 3 sends/15min/phone, 8/hour/device-fingerprint) and
  relays it via the **swappable SMS adapter** (`_shared/sms.ts`):
  `console` (dev log) / `sms-gateway` (capcom6/android-sms-gateway — cloud
  `https://api.sms-gate.app/3rdparty/v1` or LAN local server, Basic auth;
  POST `/messages` with `{textMessage:{text}, phoneNumbers, ttl}`,
  202-accepted then a short GET `/messages/{id}` delivery poll so phone-side
  failures surface as a retryable 502) / future MSG91 or Twilio. → user
  types the code (spaced "XX XX XX" input accepted) → `otp-verify` checks
  via `otp_verify_request` (5 wrong attempts burn it; atomic single-use
  consume) and bootstraps the session through gotrue itself:
  `admin.generateLink(magiclink)` on the deterministic synthetic email
  `<digits>@otp.cafeboost.app` + client `verifyOtp(token_hash)` — real JWT
  session with refresh rotation, no manual token minting. First-ever login
  creates the user; `handle_new_user` builds the customer profile with the
  phone populated.
- **Migrations:** `20260905020000_phone_otp_login.sql` (tables + RPCs +
  crash-safe grants + `otp_service_only()` guard).
- **Files:** `supabase/functions/{otp-send,otp-verify}`,
  `supabase/functions/_shared/sms.ts`, `src/services/otp.ts`,
  `src/pages/Auth.tsx` (toggle, OTP entry, resend countdown, dev-code hint),
  `src/test/functions/otp.test.ts` (12 unit tests),
  `src/test/integration/phone-otp.test.ts` (12 integration).
- **Verified live, with REAL SMS (2026-09-05 evening):** owner's vivo/Jio
  phone running android-sms-gateway in Cloud Server mode. Full curl flow on
  +918686688346 (real SMS delivered → verify → gotrue session with
  access+refresh tokens, role=customer) and the full browser flow (phone
  tab → number → real SMS "CafeBoost login code 83 85 06. Valid 5 min." →
  code typed spaced as the SMS shows it → /discover signed in, "Welcome
  back!" toast). Owner-account guard, wrong-code attempt counter, cooldown,
  and resend countdown all shown working. Credentials live in git-ignored
  `supabase/functions/.env` (`supabase start` loads them into the local
  edge-runtime container).
- **Carrier-scrubbing discovery (important for any Indian deployment):**
  Indian carriers (TRAI DLT scrubbing) REJECT OTP-pattern SMS sent from a
  personal SIM — a bare 6-digit run with "verification code" wording fails
  at the radio level (`RESULT_ERROR_GENERIC_FAILURE`), while the same SIM
  happily delivers plain text. Controlled A/B verified live on Jio. Fix:
  the otp-send template splits the code into pairs ("XX XX XX") with
  neutral wording; otp-verify + UI normalize spaced input back to 6 digits.
  For a production volume, a registered DLT sender (MSG91/Twilio) is still
  the real answer — see below.
- **Known v1 limitation:** an email-signup customer who typed the same
  phone in their profile gets a second, phone-only account on first phone
  login (deterministic thereafter). Merge flow deferred.
- **What's still needed from the owner:** nothing for testing — real SMS
  works end-to-end through his own phone. For production volume: gateway
  choice (MSG91 vs Twilio) + India DLT registration (a personal SIM rig is
  fine for pilot/beta but not a commercial sender). Phone permission note:
  the gateway phone must keep the app's SEND_SMS permission granted and
  stay charged/online, or sends fail with the 502 retryable error.

#### B.1.1 Phone-ONLY rewrite + first-login fix (2026-09-05 night session)

Supersedes the toggle/dev-code-hint flow above:

- **Customer auth is phone-OTP ONLY.** Email signup/login/magic links and
  the Email/Phone toggle were removed from `/auth` (`src/pages/Auth.tsx`
  fully rewritten: phone → code → details, 12s resend cooldown). Owners
  and staff still use email at `/for-cafes/auth` (untouched).
- **First-time details step:** after first-ever login the customer lands on
  "One last thing" — name (required), email + birthday (optional) — saved
  through the own-profile RLS policy via `saveDetails()` in
  `src/services/otp.ts` (no privileged RPC). `otp-verify` reports
  `needs_details` (profile incomplete ⇔ placeholder full_name = phone).
  "Skip for now" navigates without saving.
- **The code never appears in the response or UI.** `OTP_DEV_EXPOSE_CODE`
  and the dev-code hint are gone entirely; `otp-send` returns only
  `{ok, expires_in, provider}`. Tests mint codes through the same
  service-role RPC the edge function uses.
- **Rate limits relaxed for real UX (migration `20260905040000`):**
  5 sends/rolling 60s per phone (was 1/60s + 3/15min), 30/hour per device
  fingerprint (was 8). Verified live: 6th send inside the window denied.
- **Faster:** SMS gateway poll now exits at "Processed" (device ack) —
  returns ~2–4s before radio-level "Sent"; default poll interval 1200ms.
- **P0 fix — first-ever login was broken (caught by the fresh-DB e2e):**
  gotrue's `admin.generateLink({type:"magiclink"})` issues a **signup**-type
  token when it creates the user, **magiclink** only for existing users.
  The client hardcoded `type:"magiclink"`, so every brand-new customer got
  403 "Email link is invalid or has expired" on their first attempt —
  masked in manual testing because the retry (user now exists) succeeds
  and confirms the email. `otp-verify` now validates and passes gotrue's
  `verification_type` through, and `verifyOtp()` uses it. Unit tests cover
  both paths (signup/magiclink) plus the 502 on unexpected types.
- **E2E green on both paths:** `live-order-lifecycle.spec.ts` passes for a
  brand-new phone (signup token + details step) and an existing one
  (magiclink), full customer→owner order workflow, 2/2 smoke. Playwright
  gotcha fixed in the spec: `locator.isVisible()` does NOT wait (the
  timeout arg is ignored) — use `waitFor({state:'visible'})`.
- **seed.sql demo owner now actually signs in on a fresh reset:** the
  direct `auth.users` insert gained the full gotrue heap (aud/role =
  'authenticated', instance_id, fixed `$2b$10$` bcrypt hash, empty-string
  token columns — NULLs crash gotrue's scanner) + an `auth.identities` row
  (provider_id = email; unique on (provider_id, provider)). Validated live
  with a real gotrue password login against a throwaway user built by the
  exact seed SQL, then cleaned up.

### B.2 P0 #1 (found while testing): one anon HTTP request could crash the ENTIRE database

The bundled Supabase Postgres 17.6 (aarch64) SEGFAULTS the whole cluster
when a session whose role has NO entry in a function's `proacl` executes
that function. The "permission denied" path never runs — the backend dies,
Postgres restarts into recovery, and every connection in the platform is
dropped. Reproduced via plain SQL (`set role anon; select
public.merge_guest_into_user(...)`) AND the real production path
(`POST /rest/v1/rpc/record_payment_capture` with only the publishable key).
Every function the night-sprint migrations had "hardened" with REVOKE was
actually a **one-request full-platform DoS**: claim_refund_amount,
record_payment_capture, record_payment_refund, release_refund_claim,
sweep_subscription_lifecycle, merge_guest_into_user. Trigger-arg functions
(handle_new_user, set_updated_at, notify_*) 404 harmlessly in PostgREST —
not exploitable, left revoked. Fix: `20260905030000` — GRANT EXECUTE to
anon/authenticated (ACL resolves normally) + in-body guards that reject
non-service callers. All 7 crash vectors replayed post-fix: clean 400/401
errors, zero crashes; service-role money paths and the pg_cron sweep still
work. Regression suite: `src/test/integration/p0-crash-safety.test.ts`
(includes a standing check that fails the build if ANY non-trigger
function ever regresses to the crash-prone ACL shape). The segfault itself
is an engine bug worth reporting upstream / tracking against the Supabase
Postgres pin — the guards stay regardless (defense-in-depth).

### B.3 P0 #2 (found while fixing #1): anonymous callers could claim refunds on any paid order

`claim_refund_amount` / `record_payment_refund` computed
`_is_service := current_setting('request.jwt.claim.role') = 'service_role'`.
With the new-style publishable keys (non-JWT) an anon request carries NO
claims → the setting is NULL → `_is_service` is NULL → the guard
`IF _u IS NULL AND NOT _is_service` evaluates to NULL and silently SKIPS,
as does the ownership branch. Reproduced live: one unauthenticated curl
claimed a ₹100 refund reservation on a paid order (the crash bug had been
"protecting" it — anon never reached the guard before dying in the ACL
check). Fix: COALESCE'd, NULL-safe service check (also falls back to
`current_setting('role')`, which PostgREST always sets) in
`20260905030000`; verified anon now gets "Not signed in" while the
service-role claim→record→release flow still works.
