# Contributing to CafeBoost

Thank you for your interest in contributing! To ensure a smooth experience for everyone, please follow our established workflows.

## 🚀 Getting Started

If you are new to the project, please **start with our [Onboarding Guide](docs/ONBOARDING.md)**. It contains step-by-step instructions for setting up your local environment.

For the verified, local-first run loop and current git workflow, see [Local Dev Setup & Workflow](docs/DEVSETUP.md).

## 🚀 Development Workflow

We follow a strict **Pull Request (PR) model** supported by automated CI/CD.

### 1. Branch Strategy & Automation
- **`develop`**: The primary integration branch.
  - **Automation:** Every push or merge to `develop` automatically triggers a deployment to the **Staging Supabase Project** (Migrations + Edge Functions).
  - **Frontend:** Vercel automatically deploys the `develop` branch to the Staging URL.
- **`main`**: Production-ready code.
  - **Automation:** Merging `develop` into `main` triggers the **Production Supabase Deployment**.
- **`feat/*`** or **`fix/*`**: Developer working branches. Branch from `develop`.

### 2. Contributor Flow
1. **Local Dev:** Use `npx supabase start` and `.env.local`. Ensure tests pass locally.
2. **Push & PR:** Push your branch and open a PR to `develop`.
3. **CI Validation:** GitHub Actions will run Linting, Typechecking, and Unit Tests.
4. **Staging Review:** Once merged to `develop`, verify your changes on the Staging environment.
5. **Prod Release:** Maintainers will merge `develop` to `main` for production release.

## 🗄️ Database Management

All database changes must be tracked via migrations. 
- **Local:** `npx supabase migration up`
- **Automation:** The CI/CD pipeline handles `supabase db push` to remote environments using repository secrets (`SUPABASE_ACCESS_TOKEN`, `STAGING_SUPABASE_PROJECT_ID`).

## 🧪 Testing Standards

- All new features must include unit or integration tests in `src/test/`.
- Transactional logic (Edge Functions) must be tested in `src/test/functions/`.
- Ensure `npm run test` passes before submitting a PR.

## 🎨 Coding Standards

- Use **TypeScript** with explicit types (avoid `any`).
- Follow the existing **Tailwind CSS** and **Radix UI** patterns.
- Keep components focused and modular.
- Business logic belongs in **Database RPCs** or **Edge Functions**, not React hooks.

---

For architectural guidance, refer to [ARCHITECTURE.md](docs/ARCHITECTURE.md).
