# AGENTS.md — CafeBoost

> Auto-generated project briefing for AI coding agents. Keep this file in sync
> with the codebase. Regenerate with `/init` after major structural changes.

## What this is

**CafeBoost** is an all-in-one **B2B2C SaaS** platform for modernizing cafe
operations. It connects three fronts on one multi-tenant backend:

- **Customer PWA** — QR-table ordering, live order tracking, bookings, loyalty,
  GST invoices. No app download (installable PWA).
- **Kitchen Display System (KDS)** — paired kitchen tablet, Kanban order
  tickets (New/Cooking/Ready), device pairing via code + PIN (no login).
- **Owner / Staff / Admin dashboards** — orders, analytics, staff, subscriptions,
  cash drawer, platform super-admin metrics (MRR, cafes, GMV).

Architecture: **React PWA frontend + Supabase** (Postgres + Auth + Realtime +
Edge Functions). Multi-tenant: every cafe is an isolated tenant; subscription
gating is **enforced in the database**, not just the UI.

## Tech Stack

| Layer | Choice |
|-------|--------|
| Language | TypeScript 5 (`strict`, `tsc --noEmit`) |
| UI Framework | React 18 + Vite 5 (PWA via `vite-plugin-pwa`) |
| Styling | Tailwind CSS 3 + `tailwindcss-animate`, `tailwind-merge`, `clsx`, `class-variance-authority` |
| Primitives | Radix UI (`@radix-ui/react-*`), `lucide-react` icons |
| Animation | Framer Motion 11, GSAP 3 (`@gsap/react`) |
| Routing | `react-router-dom` 6 |
| Data/Async | `@tanstack/react-query` 5 |
| Charts | `recharts` 2 |
| QR | `qrcode` (generate), `@zxing/browser` + `@zxing/library` (scan) |
| Toasts | `sonner` |
| Error Monitoring | `@sentry/react` (+ `@sentry/vite-plugin`) |
| Backend | Supabase (hosted or local Docker) — Postgres, Auth, Realtime, Edge Functions (Deno) |
| Payments | Razorpay (8 edge functions, see below) |
| Testing | Vitest (unit), Playwright (e2e) |
| Lint/Format | ESLint 9 (flat config), lefthook git hooks |
| CI | GitHub Actions: `ci.yml`, `deploy.yml`, `security.yml` |

## Project Structure

```
src/
  pages/            # ~50 route pages, grouped by audience
    app/            # customer-facing PWA
    owner/          # cafe owner dashboard
    staff/          # staff/runner KDS + shift views
    admin/          # platform super-admin
  components/       # shared components
    ui/             # low-level Radix-based primitives
    design-system/  # AnimatedCounter, BentoGrid, CommandPalette,
                    # MetricTile, MotionContainer, SurfaceCard, ...
  lib/              # utilities, helpers
  hooks/            # React hooks
  services/         # API/service clients
  integrations/supabase/  # supabase client + generated types.ts
  test/             # mocks, function tests, e2e specs
supabase/
  migrations/       # 13 v2 migrations (2026-09-10) — the ENTIRE schema
  migrations_v1_archive/  # v1's 90 migrations — frozen, do NOT edit
  functions/        # 10 Deno edge functions (see below)
  config.toml       # Supabase local config (note project_id points at a
                    # reference prod project — harmless for local dev)
docs/               # ARCHITECTURE.md, ONBOARDING.md, BACKEND_V2.md, schema/
```

## Common Commands

```bash
npm install                 # installs deps + lefthook hooks (postinstall)
npm run dev                # vite dev server (local mode)
npm run dev:local          # vite --mode development
npm run dev:staging        # vite --mode staging
npm run build              # vite production build
npm run lint               # eslint .
npm run lint:fix           # eslint . --fix
npm run typecheck          # tsc --noEmit (run before committing)
npm run test               # vitest run (unit)
npm run test:watch         # vitest
npm run test:e2e           # playwright test
npm run preview            # vite preview of build
```

### Supabase (local)

```bash
npm run supabase:start         # docker compose up local Supabase
npm run supabase:stop
npm run supabase:push          # apply migrations to linked remote
npm run supabase:pull          # pull remote schema -> migrations
npm run supabase:reset         # wipe + reapply all migrations (DESTRUCTIVE)
npm run supabase:generate-types  # refresh src/integrations/supabase/types.ts
npm run supabase:studio        # open local Studio
```

## Environment Setup

- `.env.example`, `.env.local.example`, `.env.production.example`,
  `.env.staging.example`, `.env.e2e.example` — copy the relevant one to the real
  file (e.g. `cp .env.local.example .env.local`).
- `.env.local` is **gitignored** and holds the real Vite-side vars
  (Supabase URL/anon key, Razorpay publishable key, VAPID public key, etc.).
- **Required before most work:** a running Supabase (local `supabase:start` or a
  remote project) with migrations applied. The app talks to Supabase directly
  from the browser via the anon key + RLS.
- Edge functions need Supabase CLI + Deno; secrets are set via
  `supabase secrets set` (not committed).

## Backend: Edge Functions (Deno)

Located in `supabase/functions/`. All Razorpay flows are server-side here so the
secret key never touches the browser:

- `razorpay-create-order` — create a payment order (**per-cafe keys** via
  `_shared/razorpayKeys.ts`: cafe's own account first, platform fallback)
- `razorpay-create-subscription` — subscription signup (platform keys —
  SaaS is always platform-billed)
- `razorpay-verify` — verify payment signature (same resolved account that
  created the order verifies + re-fetches it)
- `razorpay-refund` — refund (issued by the account that took the payment)
- `razorpay-webhook` — payment webhook (HMAC vs the cafe's webhook secret
  when configured, else platform's)
- `razorpay-subscription-webhook` — subscription lifecycle webhook
  (insert-first idempotency via `billing_events` UNIQUE
  (razorpay_payment_id, event_type), compensation delete on failure)
- `send-email` — transactional email
- `send-push` — push notifications (VAPID; `PUSH_INTERNAL_SECRET` does NOT
  default to the service-role key — unset = X-Push-Secret path disabled)
- `otp-send` — issue a phone-OTP login code (rate-limited service-role RPC:
  5 sends/60s per phone, 30/hour per device fingerprint; swappable SMS
  adapter: console / android-sms-gateway; see `supabase/functions/_shared/sms.ts`)
- `otp-verify` — verify the code and bootstrap the session via
  `generateLink(magiclink)` on a deterministic synthetic email
  `<digits>@otp.cafeboost.app`. gotrue issues a SIGNUP-type token when this
  call creates the user (first-ever login) and a MAGICLINK token afterwards —
  the response's `verification_type` is passed through to the client and MUST
  be used in `verifyOtp`, or gotrue 403s with "Email link is invalid or has
  expired". Also returns `needs_details` for first-time users (details step:
  name required, email/DOB optional).

`_shared/` also has `tenancy.ts` (caller auth + ownership/staff checks —
the single source; do not hand-roll copies in functions) and
`razorpayKeys.ts` (the per-cafe key resolver).

> Customer auth (`/auth`) is **phone-OTP only** since 2026-09-05 — email
> signup/login/magic links were removed for customers. Owners and staff
> still sign in with email at `/for-cafes/auth`. The OTP code never appears
> in the HTTP response or the UI (no dev-code hint; `OTP_DEV_EXPOSE_CODE`
> is gone). Tests mint codes via the service-role RPC instead.

> Local edge-function env (SMS gateway creds, provider, poll interval) lives
> in git-ignored `supabase/functions/.env` — `supabase start` loads it into the
> edge-runtime container (docker restart does NOT re-read it; a full
> `supabase stop && start` cycle does). Remote projects use
> `supabase secrets set`.

## Testing & Quality Gates

- **Unit:** Vitest, config in `vite.config.ts`; specs live under `src/test/*`.
- **E2E:** Playwright (`playwright.config.ts`); specs under `src/test/e2e`.
- **CI runs** `ci.yml` (lint + typecheck + test) on PRs; `security.yml` for
  dependency/secret scans; `deploy.yml` for Vercel deploy.
- **Before committing:** `npm run typecheck && npm run lint`. Lefthook enforces
  this on pre-commit.

## Conventions & Gotchas

- **Backend v2 (2026-09-09, branch `backend-v2`):** the entire database
  layer was rewritten from scratch — 13 migrations in
  `supabase/migrations/` (20260910000001–13) replace v1's 90 (archived in
  `migrations_v1_archive/`). Read `docs/BACKEND_V2.md` for the full
  decision log. The canonical authorization model is exactly three
  sources: `cafes.owner_user_id` (owner), `cafe_staff status='active'`
  (staff), `user_roles` (platform). `profiles.role` is a trigger-maintained
  display cache — NEVER read it for authorization. `profiles.id` is
  GENERATED from `user_id`. `customer_favorites.customer_id` is renamed
  `customer_user_id` (RPC arg stays `p_customer_id`).
- **Per-cafe payments:** `cafe_payment_accounts` holds each cafe's own
  Razorpay keys (RPC-only access, secrets never returned; owner UI in
  Settings → Payments). Edge functions resolve cafe keys → platform
  fallback. SaaS subscriptions always bill platform keys.
- **Multi-tenancy is DB-enforced.** RLS policies use the shared
  predicates (`is_cafe_owner` / `is_active_cafe_staff` / `has_cafe_staff_role`)
  — do not hand-roll inline-EXISTS variants. Money tables (`orders`,
  `order_items`, `payment_attempts`) are SELECT-only for humans; all
  mutations go through guarded RPCs.
- **Subscription gating** lives in SQL (`can_accept_orders` +
  `can_accept_bookings` triggers), not just UI.
- **types.ts is generated**, not hand-written. After schema changes run
  `supabase:generate-types` and never edit it by hand.
- **Tailwind + Radix** is the styling baseline; new primitives go in
  `components/ui`, composite/reusable pieces in `components/design-system`.
- **Animations:** prefer Framer Motion for component transitions, GSAP for
  complex timeline/timeline-driven sequences (see `design-system/MotionContainer`).
- **Do not edit `supabase/migrations_v1_archive/`** — it is frozen history.
  (v1's active migrations now live there; the active set is the 13 v2
  files in `supabase/migrations/`.)
- **`config.toml` project_id** references a production project ID; it's a
  harmless default for local dev but don't treat it as your deploy target.
- **NEVER ship a REVOKE-only function (P0, 2026-09-05).** The bundled
  Supabase Postgres 17.6 (aarch64) SEGFAULTS the whole cluster when a role
  with NO entry in a function's `proacl` executes it — one anon request to
  `/rest/v1/rpc/<name>` crashes every connection. PostgREST exposes RPCs as
  `anon`, so the crash-safe pattern is: `GRANT EXECUTE ... TO anon,
  authenticated` + reject inside the body (service-role/ownership guard).
  This is how `kds_pair_device`, the OTP RPCs, and the refund RPCs are
  shaped; see `20260905030000_function_acl_crash_safety.sql` and
  `src/test/integration/p0-crash-safety.test.ts` (the regression suite
  fails the build if any function regresses to the crash-prone shape).
- **Service-role checks must be NULL-safe.** With new-style publishable
  keys (non-JWT), `current_setting('request.jwt.claim.role')` is NULL, so
  `IF _u IS NULL AND NOT _is_service` silently SKIPS itself (NULL guard
  bypass — let anon claim refunds on paid orders). COALESCE the claim, or
  check `current_setting('role', true)` which PostgREST always sets.
- **supabase-js in edge functions:** `admin.rpc(...)` returns a thenable
  builder, NOT a real Promise — `builder.catch(...)` throws
  `TypeError: .catch is not a function`. Wrap: `await
  Promise.resolve(admin.rpc(...)).catch(...)`.
- **Indian carriers scrub OTP-pattern SMS from personal SIMs.** A bare
  6-digit run with "verification code" wording fails at the radio level
  (`RESULT_ERROR_GENERIC_FAILURE`, verified live on Jio 2026-09-05) while
  plain text from the same SIM delivers. The `otp-send` template splits
  the code into pairs ("XX XX XX") with neutral wording and `otp-verify`
  normalizes spaced input — do NOT revert either. Production volume needs
  a DLT-registered sender (MSG91/Twilio), not a personal SIM.
- **Direct inserts into `auth.users` need the full gotrue heap** (see
  `supabase/seed.sql`): `aud`/`role` = 'authenticated', the local
  `instance_id`, an `auth.identities` row (email provider, `provider_id` =
  the email), and EMPTY string — not NULL — token columns. NULL token
  columns crash gotrue's row scanner ("converting NULL to string is
  unsupported") and break sign-in for the whole instance.
- **gotrue `admin.generateLink(magiclink)` issues a SIGNUP token when it
  creates the user** (first-ever login), MAGICLINK afterwards. The client
  must verify with the matching `type` or every first-time login fails with
  "Email link is invalid or has expired" — masked in manual testing because
  the second attempt (user now exists) succeeds. `otp-verify` passes the
  real `verification_type` through; keep it that way.

## Current Branch State

- Active branch: **`backend-v2`** — the database was rebuilt from scratch in
  13 fresh migrations (`supabase/migrations/2026091000000[1-9]*`,
  `2026091000001[0-3]*`); v1's 90 migrations are frozen in
  `supabase/migrations_v1_archive/`. Local-only — NOT pushed; the decision log
  (canonical tenancy model, every drop/rename/fix, per-cafe payments, cutover
  options) is `docs/BACKEND_V2.md`.
- Local dev DB can be reseeded with `supabase/seed.sql` (demo owner
  `demo@cafeboost.test` / `demo1234`, super-admin `admin@cafeboost.test` /
  `admin1234`, Brew & Bite cafe with menu) via `npm run supabase:reset`;
  demo analytics via `scripts/seed-demo-analytics.sql`.
- **plpgsql gotcha:** in SECURITY DEFINER RPCs, `RAISE` rolls back everything
  the function did — including audit/attempt-log INSERTs. Log-then-fail flows
  must return in-band `{"error": ...}` instead of RAISE (see
  `kds_pair_device` / `join_staff_with_code` for the pattern).
- **No DB migrations in UI-only commits** — schema changes, if any, must be
  separate and applied via Supabase, not bundled with frontend work.

## Where to look first

- Product/architecture intent → `docs/ARCHITECTURE.md`, `docs/ONBOARDING.md`
- Current launch state → `docs/FULL_PRODUCT_AUDIT_2026-09.md` (supersedes
  LAUNCH_READINESS.md; Appendix A lists what's already fixed)
- Schema details → `docs/schema/` + the latest `supabase/migrations/*.sql`
- Deploy pipeline → `.github/workflows/deploy.yml` (Vercel) + `PRODUCTION_READINESS_PLAN.md`
