# AGENTS.md — CafeBoost

> Briefing for AI coding agents working in this repo. Keep in sync with the
> codebase; if code and this file disagree, trust the code and fix the file.

## What this is

**CafeBoost** is a multi-tenant B2B2C SaaS for cafe operations: customer
PWA (QR ordering, bookings, loyalty, GST invoices), kitchen display (KDS,
paired devices, no login), and owner/staff/admin dashboards, on one
Supabase backend. **Deployed and real-money verified** — production runs
at `cafeboost.golepu.in` (the Razorpay-approved checkout origin;
`cafeboost.vercel.app` 308-redirects to it and is not an app origin);
operations details in `docs/RUNBOOK.md`.

## Stack

| Layer | Choice |
|-------|--------|
| Language | TypeScript 5 (`strict`; ratchet in `scripts/typecheck-baseline.txt`) |
| UI | React 18 + Vite 5, Tailwind 3 + Radix, PWA via `vite-plugin-pwa` |
| Data | `@tanstack/react-query` 5; Supabase client |
| Backend | Supabase: Postgres (RLS + RPCs), Auth (phone-OTP customers, email owners), Realtime, Edge Functions (Deno) |
| Payments | Razorpay — per-cafe keys for food money, platform keys for subscriptions |
| Tests | Vitest (unit + DB integration), Playwright (E2E incl. money path) |

## Commands

```bash
npm run dev:local        # dev server against LOCAL supabase
npm run test             # vitest (integration suites hit the local DB)
npm run test:e2e         # playwright (lifecycle + money-path specs)
npm run typecheck        # ratchet gate — fix errors, don't raise the count
npm run lint && npm run build
npx supabase start       # local stack (DB + auth + edge functions)
npx supabase functions deploy --use-api   # deploy ALL functions to cloud (manual step)
scripts/backup-dump.sh   # full-cluster dump + restore rehearsal (dockerized pg_dump 17)
```

E2E notes: `RUN_RZP_E2E=1` arms the online-payment spec (needs local stack
+ test keys). `E2E_TARGET_CAFE` is a cafe **name** ("Brew & Bite"); the
specs resolve slug/name via the DB. The mock Razorpay bank page opens as a
**second browser page** — scan `page.context().pages()`, not just frames.

## Project structure

```
src/
  pages/          app/ (customer) · owner/ · staff/ · admin/ · auth pages
  components/     ui/ (primitives) · design-system/
  services/ hooks/ lib/          # supabase access, hooks, domain helpers
  integrations/supabase/         # client + generated types.ts
  test/           unit + integration (vitest) · e2e (playwright) · mocks
supabase/
  migrations/     the ENTIRE schema (v2, 20260910+); never edit applied files
  functions/      12 Deno edge functions (Razorpay, OTP, email, push)
  seed.sql        demo owner/admin + Brew & Bite menu (local only)
docs/             RUNBOOK (prod ops) · ARCHITECTURE · BACKEND_V2 · DECISIONS
scripts/          setup.sh · typecheck.sh · strip-source-maps.mjs · seed SQL
```

## Canonical authorization model

Exactly three sources of authority — never hand-roll variants:
`cafes.owner_user_id` (owner), `cafe_staff status='active'` (staff),
`user_roles` (platform). `profiles.role` is a trigger-maintained display
cache, NEVER authorization. Public directory reads go through the
`cafes_safe` view (SELECT-only, owner-privilege by design — it bypasses
`cafes` RLS deliberately; that view must never gain write grants).

## Non-negotiable gotchas
- **Background jobs go through `maintenance-tick`** (edge function, invoked by
  `ops-cron.yml` every 30min) — pg_cron is DEAD on hosted Supabase. Anything
  that must run on a schedule joins maintenance-tick, never a pg_cron job.
- **Outbound fetches in edge functions need `timeoutSignal()`**
  (`_shared/http.ts`) — a hung Razorpay/Resend connection otherwise leaks
  refund reservations or holds webhooks open.
- **Alert money-path failures via `_shared/opsAlert.ts`** (`alertOps`) —
  console.error is invisible in production. ops_alerts + email are the
  on-call surface.

- **Thick DB**: money/order mutations go through guarded RPCs with
  `FOR UPDATE` locks; money tables are SELECT-only for humans. Subscription
  gating is DB-enforced (`can_accept_orders`), not UI.
- **Webhook trust chain** (`razorpay-webhook`): HMAC identifies the cafe
  only — amounts/existence are re-fetched from Razorpay's REST API
  (fail-closed 500 on any doubt). REST responses are **top-level entities**;
  the wrapped `payload.payment.entity` shape exists only in webhook bodies
  (contract test: `src/test/integration/razorpay-wire-shape.test.ts`).
- **Same-payment replays** are idempotent; a DIFFERENT payment id on a paid
  order auto-refunds (mirror logic in `razorpay-verify` and the webhook).
- **NEVER ship a REVOKE-only function** (P0 2026-09-05): the bundled
  Postgres SEGFAULTS when a role missing from a function's `proacl` calls
  it. Grant `anon, authenticated` + reject inside the body.
- **Service-role checks must be NULL-safe** (new-style publishable keys
  leave `request.jwt.claim.role` NULL).
- **supabase-js in edge functions**: `admin.rpc(...)` is a thenable builder,
  not a Promise — `builder.catch(...)` throws. Wrap in `Promise.resolve()`.
- **plpgsql SECURITY DEFINER**: `RAISE` rolls back everything including
  audit INSERTs — return in-band `{"error": ...}` instead.
- **Plan price changes**: null `subscription_plans.razorpay_plan_id` when
  changing `price_monthly_inr`, or create-subscription reuses the old
  minted plan at the old amount.
- **Never key UI text into analytics or copy**: user-facing numbers render
  through `lib/numbers` (fmtCompact/fmtInt/fmtStat) and money through
  `lib/currency` — raw `toLocaleString()` is device-locale-dependent.
- **OTP**: customer auth is phone-OTP only; codes never appear in responses
  or the UI (tests mint via `public.otp_create_request` with service role).
- **types.ts is generated** — regenerate after schema changes, never edit.
- **No DB migrations inside UI commits**; migrations are separate and
  applied via Supabase.
- **Test hygiene**: unit/integration suites wipe parts of the local DB
  (e.g. `cafe_payment_accounts`) — specs that need it re-seed their own.
- **E2E binds to `data-testid`, not labels** (menu-add, view-cart,
  pay-online, pay-counter, wf-* on owner workflow buttons, order-card,
  owner-order-card, order-short-id…). The UI redesign may change any
  visible string; these testids are the contract — change them only with
  the specs in the same commit.

## Quality gates (pre-commit via lefthook, full set in CI)

`npm run lint` (0 errors) · `npm run typecheck` (ratchet — fix errors, don't
raise the count) · `npm run test` · `npm run build` · Playwright
money-path (`RUN_RZP_E2E=1 npx playwright test
src/test/e2e/online-payment.spec.ts` against the local stack). CI also runs
the money path nightly against production (smoke, read-only).

## Where to look first

- Production ops, deploy/rollback, per-cafe onboarding → `docs/RUNBOOK.md`
- Architecture intent / ADRs → `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`
- Backend v2 decision log → `docs/BACKEND_V2.md`
- Schema details → `docs/schema/` + latest `supabase/migrations/*.sql`
- Product surfaces → `docs/PRODUCT_MAP.md`
