# Architecture Decision Records

## ADR-001: Multi-Environment Setup

**Status**: Proposed

**Context**
Currently, there's only a production environment with direct deployment from main. This creates risk for:
- Untested production deployments
- No way to validate changes before production
- No safe rollback mechanism

**Decision**
Implement three environments:

| Environment | Branch | Supabase Project | Use Case |
|-------------|--------|------------------|----------|
| Development | Local (Docker) | Local | Local testing |
| Staging | develop | staging-* | Pre-release testing |
| Production | main | prod-* | Live users |

**Consequences**
- More infrastructure to manage
- Requires separate Supabase projects
- CI/CD complexity increases

---

## ADR-002: Pre-Commit Hooks

**Status**: Implemented

**Context**
Currently, no local code quality enforcement. PRs can have obvious issues that CI catches.

**Decision**
Use lefthook for pre-commit hooks:
- ESLint on staged files
- TypeScript type check
- Run relevant tests

**Consequences**
- Developers must install lefthook (handled via npm postinstall)
- Slightly slower commits (worth it for better code quality)

---

## ADR-003: Database Testing Strategy

**Status**: Proposed

**Context**
Database changes are only tested in production when migrations run. This can cause:
- Failed migrations
- Broken RLS policies
- Data integrity issues

**Decision**
1. Use local Supabase for development testing
2. Add migration validation in CI
3. Add test suite that exercises core database functions

**Timeline**
- Phase 2: Local Supabase testing
- Phase 3: CI-based migration validation

---

## ADR-004: Feature Flags

**Status**: Proposed

**Context**
All code is deployed immediately. No way to:
- Gradually rollout features
- Kill switches for bugs
- A/B test features

**Decision**
Defer to Phase 3. Consider:
- Supabase config flags in database
- Environment-based feature detection
- No external dependency needed initially

---

## ADR-005: TypeScript Strict Mode

**Status**: Implemented (2026-09-09, backend-v2)

**Context**
Strict mode was disabled in v1. High risk of type errors in production.

**Decision**
Enabled `strict: true` in `tsconfig.json` as part of the backend-v2 rebuild.

**Current Configuration**
- `strict: true` — all strict checks enabled
- `tsc --noEmit` runs in CI and as a pre-commit hook via lefthook
- Zero `@ts-ignore` or `as any` in production code (verified by September 2026 audit)

**Consequences**
- All new code must be fully typed
- `tsc --noEmit` must pass before any commit

---

## ADR-006: Security Hardening (Critical Exploits)

**Status**: Implemented (2026-05-20)

**Context**
Four critical security vulnerabilities were identified in a security audit:
1. `cafes` table publicly readable — `razorpay_key_secret` and `kds_pin_hash` exposed to anonymous users
2. `handle_new_user` trusted client-supplied `raw_user_meta_data.role` — anyone could sign up as `super_admin`
3. `record_payment_refund` used global `has_role('owner')` — cross-tenant refund authorization
4. Customers could INSERT directly into `orders`/`bookings` bypassing atomic RPCs

**Decision**
1. All public reads go through `cafes_safe` view (excludes secret columns)
2. `handle_new_user` always assigns `'customer'` role; owner promotion via `become_cafe_owner()` RPC only
3. `record_payment_refund` scoped to cafe-level authorization only
4. Customer INSERT policies dropped; must use atomic RPCs

**Migration**: `20260520000000_critical_security_fixes.sql` (v1; superseded by ADR-009 for the `cafes.razorpay_key_*` columns — v2 moved per-cafe keys to `cafe_payment_accounts`, see ADR-010)

**Consequences**
- Stronger tenant isolation
- No self-promotion to super_admin possible
- Refund flow broken (service_role auth issue) — needs follow-up fix
- Loyalty double-deduction (inline logic + trigger conflict) — needs follow-up fix

---

## ADR-007: Privilege Manifest Pattern

**Status**: Implemented (v1) — **reversed for FUNCTIONS in v2 (see ADR-009/ADR-011). Tables keep deny-by-default; FUNCTIONS must always be granted to anon+authenticated (P0 crash-safety law — bundled PG 17.6 aarch64 SEGFAULTs the cluster on REVOKE-only functions).**

**Context**
Supabase default grants are permissive. Need a deny-by-default approach for security.

**Decision**
Use a privilege manifest pattern:
1. `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA PUBLIC FROM PUBLIC, anon, authenticated`
2. Explicit `GRANT EXECUTE` per function per role
3. This is the gold standard for Supabase security

**Migration**: `00000000000099_grants/01_privilege_manifest.sql`

**Consequences**
- New functions must be explicitly granted or they're inaccessible
- Prevents accidental exposure of internal functions
- Clear audit trail of who can call what

---

## ADR-008: Subscription Gate at Database Level

**Status**: Implemented

**Context**
Need to prevent cafes with expired/cancelled subscriptions from accepting new orders. Client-side checks are bypassable.

**Decision**
1. `BEFORE INSERT` trigger on `orders` table calls `enforce_subscription_gate()`
2. Gate calls `can_accept_orders(_cafe_id)` which checks subscription status
3. If subscription is expired/cancelled/paused, INSERT fails with exception
4. Fail-closed: no subscription row = no orders

**Consequences**
- Subscription enforcement is server-side, cannot be bypassed
- Adds latency to every order INSERT (queries cafe_subscriptions)
- If subscription table is corrupted, all orders fail (tight coupling)
---

## ADR-009: Backend v2 — Canonical Tenancy Model

**Status**: Implemented (2026-09-09, branch `backend-v2`)

**Context**
v1 accumulated 90 migrations over four months of parallel workstreams, leaving
7 competing identity→tenant mechanisms (owner flags on profiles, role strings,
cafe_staff rows, user_roles rows, staff invites with inline EXISTS checks,
…), 3 generations of RLS policy styles coexisting, duplicate identity/role
columns, and staff `FOR ALL` policies on money tables that bypassed the
guarded RPCs. Fixing in place meant archaeology on every change.

**Decision**
Rebuild the schema from scratch in 13 migrations (v1 archived to
`supabase/migrations_v1_archive/`) with ONE authorization model:

- Ownership = `cafes.owner_user_id` (checked via `is_cafe_owner(cafe, user)`)
- Staff tenancy = `cafe_staff(status='active')` (via `has_cafe_staff_role`)
- Platform roles = `user_roles` rows ONLY (`is_super_admin`, `is_cafe_owner_user`)
- `profiles.role` is a trigger-maintained display cache
  (`sync_profile_role_cache`, precedence super_admin>owner>manager>cashier>
  chef>waiter>runner>customer) — NEVER read for authorization
- `profiles.id` is `GENERATED ALWAYS AS (user_id) STORED`
- ONE RLS style: shared helper predicates, no inline-EXISTS variants

Money tables (`orders`, `order_items`, `payment_attempts`,
`cash_drawer_transactions`) are SELECT-only under RLS — every mutation goes
through guarded SECURITY DEFINER RPCs, closing the staff-bypass hole. The
subscription gate was extended to bookings via `can_accept_bookings()`.
Frontend contract preserved verbatim: all ~60 RPC names/args/returns, error
strings, camelCase stats keys, plan codes, realtime channels.

Full decision log: `docs/BACKEND_V2.md`.

**Consequences**
- Single mental model for "who can do what" — new policies/predicates compose
- ~60 RPCs + all enums survived unchanged, so the frontend needed only 3
  mechanical edits (split-bill display removal, favorites rename, types regen)
- Prod cutover requires a joint-session decision (wipe + reapply is the
  recommended pre-launch option — no real customer data yet)

---

## ADR-010: Per-Cafe Razorpay Accounts (food money)

**Status**: Implemented (2026-09-09, branch `backend-v2`)

**Context**
Every cafe's food payments went through the platform's single Razorpay
account. Owners want their money settled to their own account.

**Decision**
New table `cafe_payment_accounts` (key_id, key_secret encrypted via pgsodium's
 authenticated encryption using a per-row `cafe` grants-key, webhook_secret,
 configured_at) with ZERO browser-facing policies — read/write only via
`get_cafe_payment_account` (returns only configured/key_id/has_webhook_secret/
configured_at — never the secret) and `set_cafe_payment_account`
(owner-only, write-only). Edge functions resolve keys in order:
order → cafe → cafe keys → platform fallback. Whichever account created a
payment verifies it and can refund it; webhooks HMAC with the cafe's secret
when configured, else the platform's. SaaS subscriptions stay platform-billed
by design.

The encryption uses pgsodium `crypt` (authenticated encryption) with a key id
"cafe" — the seeded grants-key. Secrets are unrecoverable without the key,
and never leave the DB unencrypted.

**Consequences**
- Each cafe settles its own food revenue; platform keys are a fallback
- Owner UI: Settings → Payments tab (write-only fields, Connect/Replace/
  Disconnect)
- Webhook routing: cafe-configured secrets take precedence — a forged body
  claiming another cafe fails the HMAC against that cafe's secret anyway
- Secrets never appear in any API response, log, or the browser

---

## ADR-011: Function ACLs — Grant-All + In-Body Guard (the P0 crash law)

**Status**: Law (2026-09-05, re-asserted in v2 migration 12)

**Context**
The bundled Supabase Postgres 17.6 (aarch64) SEGFAULTS the whole cluster when
a role with NO entry in a function's `proacl` executes that function. ADR-007's
REVOKE-only manifest made every PostgREST-exposed RPC a cluster-crasher: one
anonymous request to an ungranted `/rest/v1/rpc/<name>` took down all
connections.

**Decision**
Every public function is granted `EXECUTE` to both `anon` AND `authenticated`
and rejects unauthorized callers inside the body (NULL-safe service-role /
ownership check via `current_setting('role', true)`). Table-level REVOKEs are
SAFE and still used (OTP tables are deny-all for browser roles). Migration 12
asserts the crash-safe shape for every public function via
`has_function_privilege`, and `src/test/integration/p0-crash-safety.test.ts`
fails the build on regression.

**Consequences**
- Anonymous probes get clean in-band `{"error": ...}` rejections, never a crash
- The "privilege manifest" now applies to TABLES only; functions always
  carry the anon grant + guard pair
