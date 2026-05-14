# CafeBoost - Strategic Tech Lead Guide

This document is the "Institutional Memory" for CafeBoost. It outlines the architectural philosophy, leadership mandates, and operational procedures required to maintain a high-quality, multi-tenant SaaS platform.

## 1. The Core Philosophy: "Thick Database"
CafeBoost is architected to be a **Backend-as-a-Service (BaaS)** model.
- **Mandate:** Business logic (state transitions, tenancy isolation, analytics aggregation) MUST live in the database via PostgreSQL RPCs, Views, and Materialized Views.
- **Reasoning:** This allows us to serve multiple clients (Customer PWA, Staff KDS, Owner Dashboard) from a single source of truth without duplicating logic in the frontend.

## 2. AI Agent Guidelines (The "System Prompt")
*Provide this section to any AI agent (Claude, GPT, etc.) before they begin working.*

> You are a Principal Engineer for CafeBoost. You must adhere to:
> 1. **No Client-Side Hacks:** Do not perform complex data processing in React hooks if it can be an RPC.
> 2. **Migration Discipline:** Schema changes only happen via \`supabase/migrations/\`.
> 3. **Type Safety:** Use generated types from \`src/integrations/supabase/types.ts\`.
> 4. **Tenancy:** Every new table MUST have a \`cafe_id\` and a corresponding RLS policy.
> 5. **Realtime:** Respect the KDS Realtime websocket architecture; do not switch to polling.

## 3. Operational Infrastructure
### Deployment Architecture
- **Frontend:** Managed by **Vercel**. Deploys automatically on push to \`main\` (Production) or \`develop\` (Staging).
- **Infrastructure:** Managed by **GitHub Actions** (\`deploy.yml\`). Handles Supabase migrations and Edge Functions.
- **Secrets:** 
    - Frontend secrets (VITE_*) live in the Vercel Dashboard.
    - Infrastructure secrets (SUPABASE_DB_PASSWORD) live in GitHub Actions Secrets.

### Quality Gates
- **Pre-commit:** Lefthook is configured to run linting and type-checking.
- **CI/CD:** No PR should be merged unless the \`CI\` workflow (Lint, Typecheck, Test) passes.

## 4. Domain Expertise (Troubleshooting)
- **KDS Offline:** Ensure the tablet's \`device_id\` hasn't changed in \`localStorage\`. KDS pairing uses a 6-digit code validated via RPC.
- **Payment Mismatch:** If Razorpay is successful but the order is "Pending", check the \`razorpay-webhook\` Edge Function logs for HMAC validation failures.
- **Analytics Zeros:** Usually indicates a stale Materialized View. Trigger a refresh via the \`refresh_analytics_view\` RPC or wait for the scheduled cron.

## 5. Strategic Roadmap
1. **Automated Testing:** Increase coverage for transactional Edge Functions.
2. **Read Scalability:** Implement read-replicas for public menu browsing.
3. **Mobile Native:** Transition PWA to a Capacitor-wrapped mobile app for improved push notifications.

## 6. Achieving "Perfect Staging" Isolation
To ensure development testing never touches production data, you MUST maintain two distinct Supabase projects.

### Step 1: Create a Staging Project
1. Go to Supabase Dashboard and create a new project (e.g., \`cafeboost-staging\`).
2. Note the **Reference ID** and the **Database Password**.

### Step 2: Configure GitHub Secrets
Ensure your repository has these distinct secrets:
- \`STAGING_SUPABASE_PROJECT_ID\`: The ID for your staging project.
- \`PROD_SUPABASE_PROJECT_ID\`: The ID for your production project.
- \`SUPABASE_ACCESS_TOKEN\`: Your personal access token (shared).
- \`SUPABASE_DB_PASSWORD\`: (Optional) If passwords differ, update \`deploy.yml\` to use \`STAGING_SUPABASE_DB_PASSWORD\`.

### Step 3: Configure Vercel Environments
In the Vercel Dashboard for this project:
- **Production Environment:** Set \`VITE_SUPABASE_URL\` and \`VITE_SUPABASE_PUBLISHABLE_KEY\` to the **Production** project.
- **Preview/Development Environment:** Set them to the **Staging** project.

### Step 4: The Test Flow
1. Push to \`develop\` branch.
2. GitHub Actions deploys the DB/Functions to **Staging**.
3. Vercel deploys the Frontend to the **Preview URL**, connected to **Staging**.
4. Test on the Preview URL. Only merge to \`main\` once Stage is verified.
