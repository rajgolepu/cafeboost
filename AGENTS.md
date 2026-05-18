# CafeBoost — agent instructions

## Cursor Cloud specific instructions

This repo is configured for **Cursor Cloud Agents** (isolated Ubuntu VMs). Use these rules when running in the cloud, not on a developer laptop.

### Backend: use staging Supabase (not local Docker)

Cloud VMs should **not** rely on `npx supabase start` for day-to-day work. Staging/production are deployed via GitHub Actions + Vercel. Point the app at **staging** using secrets configured in the [Cloud Agents dashboard](https://cursor.com/dashboard/cloud-agents):

| Secret | Purpose |
|--------|---------|
| `VITE_SUPABASE_URL` | Staging project API URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Staging anon/publishable key |
| `VITE_SUPABASE_PROJECT_ID` | Staging project ref |
| `VITE_PUBLIC_SITE_URL` | Staging Vercel preview/production URL (for QR links) |
| `VITE_ENVIRONMENT` | `staging` |

Razorpay keys for **customer payments** live in Supabase edge secrets and Vercel; cloud agents do not need local Razorpay unless explicitly testing payments.

### Commands

```bash
npm ci
npm run typecheck
npm run lint
npm run test
npm run build
npm run dev -- --host 0.0.0.0 --port 8080
```

### Branch workflow

- Branch from `develop`; open PRs to `develop`.
- Do not push to `main` directly.
- DB migrations: `supabase/migrations/` — deployed by CI, not hand-applied to production from agents without review.

### Architecture

- Business logic belongs in PostgreSQL (RPCs, RLS). See `docs/schema/ARCHITECTURE.md`.
- Every table is tenant-scoped with `cafe_id`.
- Prefer fixing broken **current** flows before new features (owner onboarding, QR env, staff/KDS alignment).

### Local-only (skip in cloud unless Docker environment is configured)

- `npx supabase start` / `db reset` — use only if the cloud environment has Docker enabled and you intentionally need a local stack.
- Windows-specific `127.0.0.1` notes in `docs/ONBOARDING.md` do not apply on Linux cloud VMs.

### Testing

- Unit tests: `npm run test` (no live DB required for most).
- E2E (`npm run test:e2e`): needs app URL + staging credentials via secrets; do not commit real passwords.

See also `CLAUDE.md` and `docs/COLLABORATION.md`.
