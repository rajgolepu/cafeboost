# CafeBoost - Developer Documentation

## 🚀 Getting Started

If you are new to the project, follow the **[Step-by-Step Onboarding Guide](docs/ONBOARDING.md)**.

## 🛠️ Quick Reference

| Task | Command |
| :--- | :--- |
| Install | `npm install` |
| Dev Server | `npm run dev` |
| Run Tests | `npm run test` |
| Lint | `npm run lint` |
| Type Check | `npm run typecheck` |
| Build | `npm run build` |

## 🗄️ Supabase (Local Infrastructure)

We use the project-local CLI via `npx` for consistency. **Ensure Docker is running.**

| Task | Command |
| :--- | :--- |
| Start DB | `npx supabase start` |
| Stop DB | `npx supabase stop` |
| Reset DB | `npx supabase db reset` |
| Status/Keys | `npx supabase status` |
| New Migration | `npx supabase migration new <name>` |
| Push Migrations | `npx supabase db push` |
| Sync Types | `npm run supabase:generate-types` |

## 📁 Directory Structure

```
src/
├── components/          # Shared UI components
├── hooks/               # Custom React hooks (useAuth, etc.)
├── integrations/
│   └── supabase/       # Supabase client & types
├── lib/                 # Utilities (cartContext, etc.)
├── pages/              # App screens (Customer, Owner, Staff)
├── services/           # API service layer (orderService, etc.)
└── test/               # Unit & Integration tests
```

## 🏗️ Architectural Mandates

1. **Thick-Database:** Business logic belongs in PostgreSQL (RPCs, Views, RLS).
2. **Tenancy:** All tables must have `cafe_id` and strict RLS policies.
3. **PR Workflow:** Always branch from `develop`. No direct pushes to `main`.
4. **Testing:** New features must include tests in `src/test/`.

---

For detailed workflow and collaboration rules, see [COLLABORATION.md](docs/COLLABORATION.md).
