# CafeBoost — Standalone Source Setup

This archive is **source only**. No `node_modules`, no build output, no git history,
no credentials. Everything below is what you need to get it running from scratch.

## Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | 20.x | see `.nvmrc` |
| npm | 10+ | ships with Node 20 |
| Docker | any recent | only if you want the local Supabase stack |

## 1. Install dependencies

```bash
npm ci --legacy-peer-deps
```

> `--legacy-peer-deps` matches the committed `.npmrc`. Plain `npm install` also works.

## 2. Configure environment

No real credentials ship with this archive. Create your own `.env.local`:

```bash
cp .env.local.example .env.local
```

Then fill in real values:

| Variable | Where to get it |
|---|---|
| `VITE_SUPABASE_URL` | Supabase dashboard → Project Settings → API |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | same page — the **anon / publishable** key |
| `VITE_SUPABASE_PROJECT_ID` | your project ref |
| `VITE_PUBLIC_SITE_URL` | `http://127.0.0.1:8080` for local dev (used by QR links) |
| `VITE_RAZORPAY_KEY_ID` | Razorpay dashboard — use an `rzp_test_…` key locally |
| `VITE_SENTRY_DSN` | optional, leave blank to disable error reporting |

**Never put a `service_role` key in any `VITE_*` variable.** Anything prefixed
`VITE_` is compiled into the client bundle and is publicly readable. Server-side
secrets belong in Supabase Edge Function secrets only.

## 3. Bring up the database

### Option A — local Supabase (Docker)

```bash
npx supabase start          # boots Postgres + Auth + Storage + Studio
npx supabase db reset       # applies every migration in supabase/migrations/
npx supabase status         # prints the local anon key for .env.local
```

### Option B — point at an existing cloud project

Put the cloud URL and anon key in `.env.local`, then push the schema:

```bash
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

## 4. Run

```bash
npm run dev -- --host 0.0.0.0 --port 8080
```

App: <http://127.0.0.1:8080>

## Verify the checkout is healthy

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
npm run test        # vitest unit tests
npm run build       # production bundle
```

All four pass on a clean checkout. The `db.test.ts` suite self-skips when no
database is reachable — that is expected without Docker running.

## What is in here

```
src/                    application code (React + TypeScript)
  components/           shared UI + design system
  pages/                routes: customer app, owner, staff, admin, KDS
  hooks/                data-fetching and auth hooks
  services/             business-logic wrappers over Supabase RPCs
  integrations/         generated Supabase client + types
supabase/
  migrations/           63 sequential schema migrations (source of truth)
  functions/            8 Deno edge functions (Razorpay, email, push)
  config.toml           local stack configuration
docs/                   architecture, roadmap, onboarding
scripts/                setup helpers + SQL utilities
public/                 static assets, PWA manifest, service worker
```

## Architecture in one paragraph

Business logic lives in **PostgreSQL**, not React. State transitions, tenancy
isolation, and analytics are implemented as `SECURITY DEFINER` RPCs guarded by
row-level security; every table is scoped by `cafe_id`. The frontend is a thin
client that calls those RPCs. When you add a feature, prefer a migration + RPC
over logic in a component — see `docs/schema/ARCHITECTURE.md`.

## Deliberately excluded from this archive

`node_modules/`, `dist/`, `.git/`, `.vercel/`, test artefacts, and every file
containing real credentials (`.env.local`, `.env.production.live`). Only
`.env.*.example` templates are included.
