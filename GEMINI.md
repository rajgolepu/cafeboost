# CafeBoost - Project Intelligence (Shared Rules)

This file is the primary context for any AI agent or developer working on CafeBoost.

## 1. Architectural Mandates & CTO Governance
- **Logic Location:** Thick-Database pattern. Business logic lives in Postgres RPCs/Views.
- **Tenancy:** RLS is mandatory for all tables. Filter by `cafe_id` or `owner_user_id`.
- **Deployment Governance (The Branch Commandments):**
  - **1. main:** PRODUCTION ONLY. Reserved for verified Milestones. **DIRECT PUSH IS FORBIDDEN.**
  - **2. develop:** STAGING ONLY. Primary integration branch. All features must pass here before main.
  - **3. feat/ (or fix/):** LOCAL/PREVIEW. Work here. Open a PR to `develop` when finished.
- **Environment Mapping:**
  - `feat/*` → Vercel Preview URLs + Cloud Staging DB.
  - `develop` → Staging Backend (Auto-pushed).
  - `main` → Production Backend (Auto-pushed).
- **Access:** CTO has full administrative access to GitHub, Supabase (Local/Remote), and Vercel.

## 2. Tech Stack Constants
- **Frontend:** React 18, Vite, TypeScript, Tailwind, Radix UI.
- **Backend:** Supabase (Auth, DB, Realtime, Functions).
- **Payments:** Razorpay integration via Edge Functions.
- **Infrastructure:** Vercel (Frontend) + GitHub Actions (Supabase Infra).

## 3. Communication & Memory Rule
- **Self-Documentation:** Whenever a significant architectural decision, database change, or workflow update is finalized, the agent MUST update this file or the private `MEMORY.md` immediately.
- **Context Preservation:** Before ending a task, provide a "Memory Snapshot" for the next session.
