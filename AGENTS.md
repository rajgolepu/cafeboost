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
  migrations/       # 73 SQL migrations (source of truth for schema)
  migrations_archive/  # archived/old migrations — do NOT edit
  functions/        # 8 Deno edge functions (see below)
  config.toml       # Supabase local config (note project_id points at a
                    # reference prod project — harmless for local dev)
docs/               # ARCHITECTURE.md, ONBOARDING.md, ROADMAP.md, SANDBOX.md, schema/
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

- `razorpay-create-order` — create a payment order
- `razorpay-create-subscription` — subscription signup
- `razorpay-verify` — verify payment signature
- `razorpay-refund` — refund
- `razorpay-webhook` — payment webhook handler
- `razorpay-subscription-webhook` — subscription lifecycle webhook
- `send-email` — transactional email
- `send-push` — push notifications (VAPID)

## Testing & Quality Gates

- **Unit:** Vitest, config in `vite.config.ts`; specs live under `src/test/*`.
- **E2E:** Playwright (`playwright.config.ts`); specs under `src/test/e2e`.
- **CI runs** `ci.yml` (lint + typecheck + test) on PRs; `security.yml` for
  dependency/secret scans; `deploy.yml` for Vercel deploy.
- **Before committing:** `npm run typecheck && npm run lint`. Lefthook enforces
  this on pre-commit.

## Conventions & Gotchas

- **Multi-tenancy is DB-enforced.** Row Level Security policies in migrations
  gate every table by `cafe_id`. Don't bypass RLS in client code.
- **Subscription gating** lives in SQL, not just UI — check the relevant
  migration before assuming a feature is free/paid.
- **types.ts is generated**, not hand-written. After schema changes run
  `supabase:generate-types` and never edit it by hand.
- **Tailwind + Radix** is the styling baseline; new primitives go in
  `components/ui`, composite/reusable pieces in `components/design-system`.
- **Animations:** prefer Framer Motion for component transitions, GSAP for
  complex timeline/timeline-driven sequences (see `design-system/MotionContainer`).
- **Do not edit `supabase/migrations_archive/`** — it is frozen history.
- **`config.toml` project_id** references a production project ID; it's a
  harmless default for local dev but don't treat it as your deploy target.

## Current Branch State

- Active branch: **`develop`** — production-readiness line ahead of `main`
  (audit fixes, security hardening, CI/pipeline safety; see
  `docs/FULL_PRODUCT_AUDIT_2026-09.md` + its Appendix A fix log).
- Local dev DB can be reseeded with `supabase/seed.sql` (demo owner
  `demo@cafeboost.test` / `demo1234`, Brew & Bite cafe with menu) via
  `npm run supabase:reset`.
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
