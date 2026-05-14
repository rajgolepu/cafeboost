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