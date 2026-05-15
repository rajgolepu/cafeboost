# CafeBoost - Collaboration & Branch Governance

This document outlines the strict operational protocols for branching, environment configuration, and our automated CI/CD pipeline.

---

## 🏛️ 1. The Branch Commandments (Non-Negotiable)

We follow a strict "Safety-Tiered" workflow. No code reaches production without passing through every layer.

| Branch | Tier | Target Environment | Rule |
| :--- | :--- | :--- | :--- |
| **`main`** | **Production** | Live Users | **DO NOT TOUCH.** Only for verified Milestones. Pushes are forbidden. |
| **`develop`** | **Staging** | Pre-release Testing | Primary integration point. Automatically syncs to Staging DB. |
| **`feat/*`** | **Preview** | Active Development | Sandbox for features. Trigger Vercel Preview URLs. |

---

## 🛠️ 2. Environment Configuration by Stage

Every stage uses a different configuration. Use the following commands to switch:

### A. Local Development (Your Machine)
- **Branch:** `feat/your-feature`
- **Command:** `npm run dev`
- **Backend:** Local Docker Supabase (`127.0.0.1:54321`)
- **Use Case:** Building and unit testing UI components and local SQL logic.

### B. Staging / Integration (Cloud Testing)
- **Branch:** `develop` (or local `feat/*` connecting to cloud)
- **Command:** `npm run dev -- --mode staging`
- **Backend:** Cloud Staging Project (`pyheurtjltwhoubdnsxa`)
- **Use Case:** Testing Edge Functions, Payments, and OAuth in a real cloud environment.

### C. Production (The Live App)
- **Branch:** `main`
- **Command:** Handled by GitHub Actions. **Manual deployment is prohibited.**
- **Backend:** Production Cloud Project.
- **Use Case:** Live customers.

---

## 🚀 3. The "Success Loop" Workflow

1.  **Branching:** Always branch from `develop`.
    ```bash
    git checkout develop && git pull
    git checkout -b feat/my-new-feature
    ```
2.  **Coding:** Use **OpenClaude/Mimo** for heavy refactoring.
3.  **Local Test:** Verify code with `npm run test` and `npm run typecheck`.
4.  **PR to Develop:** Push your branch and open a PR.
    - GitHub Actions will automatically push your SQL migrations to the **Staging DB**.
    - Vercel will give you a **Preview Link**.
5.  **Audit:** The CTO (@golepu) or AI-Lead reviews the Staging deployment.
6.  **Merge to Main:** Once a Milestone is reached, `develop` is merged into `main`.

---

## 🆘 Recovery: If you accidentally touch Main
1.  **Stop immediately.**
2.  Do not push.
3.  Reset your local branch: `git reset --hard origin/main`.
4.  Switch to a feature branch.

**Remember: Production stability is our #1 metric of success.**
