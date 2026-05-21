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

**Status**: Proposed (Gradual Migration)

**Context**
Currently strict mode is disabled. High risk of type errors in production.

**Decision**
1. Create `tsconfig.strict.json` that's stricter
2. Gradually fix errors file by file
3. Eventually enable strict in main config

**Current Configuration**
- `strict: false`
- `noImplicitAny: false`
- `noUnusedLocals: false`
- `noUnusedParameters: false`

**Recommendation**: Enable `strict: true` in stages, starting with new files.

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

**Migration**: `20260520000000_critical_security_fixes.sql`

**Consequences**
- Stronger tenant isolation
- No self-promotion to super_admin possible
- Refund flow broken (service_role auth issue) — needs follow-up fix
- Loyalty double-deduction (inline logic + trigger conflict) — needs follow-up fix

---

## ADR-007: Privilege Manifest Pattern

**Status**: Implemented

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