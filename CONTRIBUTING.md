# Contributing to CafeBoost

Thank you for your interest in contributing! To ensure a smooth experience for everyone, please follow our established workflows.

## 🚀 Getting Started

If you are new to the project, please **start with our [Onboarding Guide](docs/ONBOARDING.md)**. It contains step-by-step instructions for setting up your local environment.

## 🛠️ Development Workflow

We follow a strict **Pull Request (PR) model** to maintain code quality and stability.

### 1. Branch Strategy
- **`main`**: Production-ready code. Never push directly here.
- **`develop`**: Staging environment. All features and fixes should be merged here first.
- **`feat/*`** or **`fix/*`**: Your working branches. Always branch from `develop`.

### 2. Creating a PR
1. Branch from `develop`.
2. Implement your changes.
3. Run `npm run test` and `npm run lint` locally.
4. Push your branch and open a PR to `develop`.
5. Ensure CI checks pass.
6. Tag a maintainer for review.

## 🗄️ Database Management

All database changes must be tracked via migrations. **Never** modify the database schema through the Supabase Dashboard.

- **Create a migration:** `npx supabase migration new your_description`
- **Apply migrations locally:** `npx supabase migration up`
- **Reset local DB:** `npx supabase db reset`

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
