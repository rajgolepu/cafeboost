# CafeBoost - Project Intelligence (Shared Rules)

This file is the primary context for any AI agent or developer working on CafeBoost.

## 1. Architectural Mandates
- **Logic Location:** Thick-Database pattern. Business logic lives in Postgres RPCs/Views.
- **Tenancy:** RLS is mandatory for all tables. Filter by `cafe_id` or `owner_user_id`.
- **Deployment:** Vercel (Frontend) + GitHub Actions (Supabase Infra).

## 2. Tech Stack Constants
- **Frontend:** React 18, Vite, TypeScript, Tailwind, Radix UI.
- **Backend:** Supabase (Auth, DB, Realtime, Functions).
- **Payments:** Razorpay integration via Edge Functions.

## 3. Communication & Memory Rule
- **Self-Documentation:** Whenever a significant architectural decision, database change, or workflow update is finalized, the agent MUST update this file or the private `MEMORY.md` immediately.
- **Context Preservation:** Before ending a task, provide a "Memory Snapshot" for the next session.
