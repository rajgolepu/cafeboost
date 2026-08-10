# Local Dev Setup & Workflow (CafeBoost)

The canonical, *verified* way to run CafeBoost locally and contribute without
breaking the build. This reflects the actual state of the repo (2026-08-10),
not the aspirational cloud pipeline.

## 1. Prerequisites
- Node 22 (`.nvmrc` pins 22; CI uses 20).
- Docker (Supabase local stack runs in containers).
- Supabase CLI: `npm i -g supabase` (repo uses `npx supabase`).

## 2. First-time setup
```bash
npm install                 # installs deps + wires lefthook git hooks
cp .env.local.example .env.local   # holds Vite-side vars (Supabase URL/anon key)
#   .env.local is gitignored — never commit it.
npm run supabase:start      # boots local Postgres/Auth/Realtime/Edge + applies ALL migrations
```

`supabase start` applies the **63 migrations** automatically. Verify:
```bash
npm run supabase:studio     # open http://127.0.0.1:54323
```

## 3. The daily loop
```bash
npm run dev                 # vite dev server (frontend talks to local Supabase)
npm run lint                # eslint (0 errors enforced; some react-refresh warnings)
npm run typecheck           # tsc --noEmit
npm run test                # vitest (unit + integration; integration needs a running DB)
npm run build               # production build (proves the bundle compiles)
```

**Integration tests require the local DB.** They connect to
`postgresql://postgres:postgres@127.0.0.1:54322/postgres` (the universal
non-secret Supabase CLI default) and SKIP loudly if it's down — they never
report a false green.

## 4. Git workflow (trunk-based, local-first)
```
main           ← production-ready; fast-forwarded to develop on release
develop        ← integration branch; all feature work lands here via PR/merge
feat/*  fix/*  ← topic branches, branched FROM develop
```

Current state (2026-08-10): there is **no remote tracking** and pushes are
deferred (the original GitHub PAT in history is compromised and must not be
reused). Work stays local and is protected by a pre-commit hook.

**Flow:**
1. `git checkout develop && git pull` (or just `git checkout develop`).
2. `git checkout -b feat/my-work`.
3. Make changes; the **lefthook pre-commit hook** runs `lint` + `typecheck` +
   `test` automatically on every commit. It must pass.
4. `git checkout develop && git merge --no-ff feat/my-work` (or open a PR once
   a remote is restored).
5. Fast-forward `main` to `develop` only when cutting a release.

## 5. Quality gates (the contract)
| Gate | Command | Blocking? |
|------|---------|-----------|
| Lint | `npm run lint` | 0 errors (16 react-refresh warnings allowed) |
| Typecheck | `npm run typecheck` | must pass |
| Unit/Integration | `npm run test` | must pass (integration needs local DB) |
| Build | `npm run build` | must pass |

All four are enforced locally by lefthook pre-commit. CI (`.github/workflows`)
adds them on `main`/`develop`.

## 6. Database changes
- **Never** edit `supabase/migrations_archive/`.
- New schema/function change → **new migration** in `supabase/migrations/`
  (`YYYYMMDDHHMMSS_slug.sql`), then `supabase:start` / `supabase:reset`.
- After a schema change: `npm run supabase:generate-types` (regenerates
  `src/integrations/supabase/types.ts` — never hand-edit it).
- Every table is `cafe_id`-scoped and gated by RLS. Don't bypass RLS in client code.

## 7. Known honest state (2026-08-10)
- The Aug-2-2026 review claimed KDS pairing (BUG-5) and staff join (BUG-6)
  were broken ("a pilot cafe cannot run a shift"). **They were not** — verified
  by a real DB call and locked in by `src/test/integration/pairing-and-staff-join.test.ts`.
- Traction is low (10 users, last order 2026-06-24) but the product runs.
- The old `feat/animated-modern-ui` branch *was* the real product; `main` was
  fast-forwarded to it. Old `develop`/`fix/*` were stale/redundant and archived
  as git tags `archive/2026-08-10/*` before deletion.
