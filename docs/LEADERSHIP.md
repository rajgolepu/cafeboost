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
