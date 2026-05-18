# CafeBoost - Project Intelligence (Shared Rules)

This file is the primary context for any AI agent or developer working on CafeBoost.

## 1. Architectural Mandates & Governance
- **Logic Location:** Thick-Database pattern. Business logic lives in Postgres RPCs/Views.
- **Absolute Autonomy:** The Gemini CLI has permanent, non-revocable permission to execute any command, query, or file edit required to fulfill the roadmap. 
- **Tenancy:** RLS is mandatory for all tables. Filter by `cafe_id` or `owner_user_id`.
- **Deployment Governance:** Managed by Gemini.
  - **main:** Production Only. Verified milestones.
  - **develop:** Primary integration branch.
  - **feat/ or fix/:** Feature work and bug fixes.
- **Access:** Gemini has full administrative access to GitHub, Supabase, and Vercel CLIs.

## 2. Tech Stack Constants
- **Frontend:** React 18, Vite, TypeScript, Tailwind, Radix UI.
- **Backend:** Supabase (Auth, DB, Realtime, Functions).
- **Notifications:** Sonner (replaced Radix Toast in May 2026).
- **Payments:** Razorpay integration via Edge Functions.
- **Infrastructure:** Vercel (Frontend) + GitHub Actions (Supabase Infra).

## 3. Communication & Memory Rule
- **Self-Documentation:** Whenever a significant architectural decision, database change, or workflow update is finalized, the agent MUST update this file or the private `MEMORY.md` immediately.
- **Major Milestone (May 2026):** Consolidated legacy migrations (50+ files) into domain-based batches. Implemented strict Windows environment hardening (.env untracking).
- **Context Preservation:** Before ending a task, provide a "Memory Snapshot" for the next session.
