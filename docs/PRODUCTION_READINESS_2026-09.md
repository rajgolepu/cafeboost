# CafeBoost — Production Readiness Audit (Final)

**Date:** 8 September 2026 · **Branch:** `feat/production-hardening` (11
commits ahead of `main`) · **Scope:** the 12-task production sprint
(profile, push, stepper, perf, security, DPDP compliance, docs×3,
business, readiness, final review).

**Verification state at time of writing (all this session, local stack
+ live browser):**
- `typecheck` 0 errors · `lint` 0 errors · unit+integration **139/139
  green** (21 files) · Playwright e2e **3/3 green** including the full
  live customer→owner order lifecycle (phone-OTP login → order →
  accept → prepare → ready → cash-collect → complete → customer sees
  Done).
- Live browser verification across personas: customer (phone-OTP both
  new+returning, orders stepper, profile, privacy tools), owner
  (dashboard, sign-in), KDS (pairing screen), admin (privacy queue,
  resolve workflow), anonymous (menus, cafe pages).

## Verdict

**Feature-complete for a controlled pilot launch.** The product can
take real customers through real orders with real money mechanics
(cash + online), and the engineering surfaces (security, data rights,
performance, observability basics) are in their best state ever. What
remains before charging money or onboarding strangers is a short,
well-defined owner/legal list — none of it is code the sprint could
have shipped alone (registrations, keys, entity identity, SMS channel).

## Must fix before launch (owner actions — not code)

| # | Item | Why it blocks | Where |
|---|---|---|---|
| M1 | **Real Razorpay keys + webhooks + KYC** | Zero revenue can flow without them; no real subscription has ever been paid | BUSINFRA §5 |
| M2 | **DLT-registered OTP SMS sender** (MSG91/Twilio) | The personal-SIM gateway is down right now, is a single point of failure, and carriers scrub OTP-pattern SMS from personal SIMs — customer login itself is unreliable in production until this is fixed | LEGAL §6.5 |
| M3 | **Registered business identity + contact published** on /privacy + /terms (currently placeholder "CafeBoost / hello@cafeboost.app") | DPDP notice + Consumer-Rules entity disclosure require the real legal name/address; also the grievance-officer name | LEGAL §6.1 |
| M4 | **CA engagement on the payments-model fork** (single platform Razorpay account = e-commerce-operator GST exposure vs per-cafe accounts) | Affects GST liability, TCS, Consumer-Rules classification — the highest-consequence open structural decision | LEGAL §3 |
| M5 | **Check Supabase/Vercel plan tiers** (5 min) | Free-tier Supabase auto-pauses after 1 week of inactivity = full platform outage on day 8 of a quiet pilot | BUSINFRA §5 |

## Should fix soon (post-pilot, pre-scale)

| # | Item | Notes |
|---|---|---|
| S1 | **"SMS marketing" in Growth plan features doesn't exist** | Either build it, reword to "push marketing" (push exists), or soften — don't charge for vapor (BUSINFRA §1) |
| S2 | **Breach-notification runbook** (who/when/templates, 72h Board clock) | DPDP Rule 7 commences ~May 2027; a 30-min doc once a person is named (LEGAL §6.4) |
| S3 | **Processor contracts (DPAs) collected** — Supabase/Razorpay/Resend/SMS/Vercel/Sentry | Mostly vendor-standard terms; collect + review (LEGAL §6.3) |
| S4 | **Custom domain + prod VAPID key sanity** | Still on `*.vercel.app`; `cafeboost.app` domain not attached; VITE_VAPID_PUBLIC_KEY must be set in Vercel env for prod push |
| S5 | **Demo/seed credentials in prod** | demo@cafeboost.test + known passwords + seeded demo cafe exist in the prod DB (deploy log 2026-09-06); rotate or drop before strangers arrive |
| S6 | **KOT/WhatsApp order notification** | Repeatedly deferred by owner decision — fine, but it's the most-requested owner-side feature gap |
| S7 | **Erasure-vs-tax-retention policy** | Needed before "Erase my data" requests can be fully honored (accountant's answer) |

## Recommended (quality-of-life, no blocker)

- Staging Supabase project exists (Tokyo) but is outside the pipeline —
  either wire it in or drop it (it costs money either way).
- e2e env (`.env.e2e`) is manual — CI secrets would make the live-order
  spec run in CI (currently only smoke runs there).
- Realtime connection-count dashboard widget once KDS tablets multiply.
- Analytics matview refresh: add a staleness alert (the cron silently
  failed for months before the 2026-09-07 fix).

## Future improvement

- Per-cafe Razorpay accounts (the M4 fork, if deferred) → also fixes
  refund/tenancy structural coupling.
- pgbouncer/read-replica scale-out path when concurrent users grow
  (BUSINFRA §4 has the ordered pressure-point list).
- Consent-manager interop (DPDP Rule 4, ~Nov 2026) — no action until
  the ecosystem exists.
- PWA install prompts / offline menu caching for repeat customers.

## What this sprint delivered (evidence-based)

| Task | Result | Commit |
|---|---|---|
| #1 Safe development | All work on `feat/production-hardening`; local stack; nothing deployed to prod | — |
| #2 New-customer profile bug | Fixed (refresh-before-navigate + placeholder-name/synthetic-email display rules) | a8e84af |
| #3 Push notifications | Rotation healing, DB-drift repair, upsert RLS, urgency+topic; caught the topic-validation bug that would have killed all pushes | c2a8a97, 187bc9c |
| #4 Order stepper spacing | Fixed twice — final fix measured at real 375px render width (the first assumed a wider container) | 0b28f3b, 6daa0fa |
| #5 Performance | Precache −810KB (~30%), orders composite index, analytics cron resurrected | 187bc9c |
| #6 Security audit | Anon full-row cafes leak (pairing code/owner id) fixed; verified-closed list documented; CVEs assessed non-exploitable | a286011, d5ca8f8 |
| — Multi-tab identity corruption (mid-sprint report) | Root-caused (supabase-js broadcast + shared storage); per-identity slot model + foreign-identity guard; full live matrix verified | 187bc9c |
| #7 DPDP compliance | /privacy + /terms, data export RPC, privacy-request queue with admin workflow; honest applicability doc | 8a2ba8a, de02b43 |
| #8 Developer docs site | 13-page local site (`npm run docs`) + engineering reference + decision register | 3016848 |
| #9/#10 Business & infra docs | Labeled-numbers baseline; scaling pressure points ranked | 454b756 |
| #11 This audit | — | — |
| #12 Final quality review | Gates + e2e + cross-persona live checks (see Verification state above) | — |

## Deployment sequence (when the owner is ready)

Per the sprint brief: promote only after everything is verified, and
deploy only after promotion.

1. Owner completes M1–M5 (keys, SMS, identity, CA fork decision, tier check).
2. Final re-run of gates on this branch (10 min: typecheck/lint/139
   tests/e2e).
3. Merge `feat/production-hardening` → `main` (fast-forward; the branch
   is linear on top of main).
4. Apply the 6 new migrations to prod
   (`20260907120000`–`20260907170000`: push RLS+index, analytics cron
   fix, orders index, cafes anon-leak fix, privacy_requests,
   export_my_data) — none destructive; apply in order; verify
   `relrowsecurity` on privacy_requests after (the RLS-enable gotcha
   bit once — DR in DECISIONS.md).
5. Vercel auto-deploys from `main` (deploy.yml).
6. Verify prod: `/privacy` renders, anon RPC rejection returns
   `{"error":"Access denied"}`, menus still anon-readable, push toggle
   works with the prod VAPID key.
7. Rotate/drop demo seed credentials in prod.
