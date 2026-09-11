# CafeBoost — Contributor Onboarding Guide

> **Active branch:** `backend-v2` (NOT `main`).
> The entire database was rebuilt from scratch in 18 migrations.
> Read `docs/BACKEND_V2.md` before touching any SQL.
> Read `docs/AUDIT_AND_FIXES_2026-09.md` for the latest audit findings.

---

## Step 1: Prerequisites

| Tool | Version | Purpose |
|---|---|---|
| **Node.js** | `v20+` | Frontend + scripts |
| **Docker Desktop** | Latest | Runs local Supabase |
| **Supabase CLI** | Latest | Migrations + edge functions |
| **Git** | Latest | Version control |

```bash
# Install Supabase CLI
npm install -g supabase
# or: brew install supabase/tap/supabase
```

---

## Step 2: Clone & Install

```bash
git clone https://gitlab.com/cafeboost-group/cafeboost.git
cd cafeboost
git checkout backend-v2
npm install
# lefthook pre-commit hooks installed automatically via postinstall
```

---

## Step 3: Environment Setup

```bash
cp .env.local.example .env.local
```

Edit `.env.local` with values from `npx supabase status`:
```
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<anon key from supabase status>
VITE_SUPABASE_PROJECT_ID=qeocxmqqhhvulfwvahdg
VITE_PUBLIC_SITE_URL=http://127.0.0.1:8080
VITE_RAZORPAY_KEY_ID=rzp_test_placeholder
```

For edge functions, create `supabase/functions/.env` (git-ignored):
```
SMS_PROVIDER=console
RAZORPAY_KEY_ID=rzp_test_xxx
RAZORPAY_KEY_SECRET=xxx
```

> **Windows:** Use `127.0.0.1` not `localhost` to avoid `ERR_CONNECTION_REFUSED`.

---

## Step 4: Start Local Supabase

```bash
npm run supabase:start
# Applies all 18 migrations automatically
npx supabase status
# Copy the anon key into .env.local
```

Seed demo data:
```bash
npm run supabase:reset
# Demo owner:      demo@cafeboost.test / demo1234
# Super-admin:     admin@cafeboost.test / admin1234
# Demo cafe:       Brew & Bite with full menu
```

---

## Step 5: Run the App

```bash
npm run dev
# Opens at http://127.0.0.1:8080
```

Other commands:
```bash
npm run typecheck           # must pass before committing
npm run lint                # must pass before committing
npm run test                # unit + integration tests
npm run test:e2e            # playwright e2e (needs dev server running)
npm run supabase:studio     # open local Supabase Studio
npm run supabase:generate-types  # after schema changes
```

---

## Step 6: Before Committing

Lefthook enforces this automatically on pre-commit:
```bash
npm run typecheck && npm run lint
```

After any migration change:
```bash
npm run supabase:generate-types
# Never edit src/integrations/supabase/types.ts by hand
```

---

## Common Issues

**"Failed to fetch" / ERR_CONNECTION_REFUSED**
- Check `.env.local` uses `http://127.0.0.1:54321` (not `localhost`)
- Ensure `npm run supabase:start` is running

**Blank white page**
- Open DevTools Console — look for `ReferenceError`
- All env vars must use `import.meta.env.VITE_*` not `process.env`

**Integration tests skipping**
- Tests skip when no local Supabase DB is reachable
- Run `npm run supabase:start` first, then `npm run test`

**Edge function changes not reflecting**
- `supabase stop && supabase start` (docker restart does NOT re-read `.env`)

**OTP code not arriving (local dev)**
- Set `SMS_PROVIDER=console` in `supabase/functions/.env`
- Read the code from the edge runtime server log

---

## Architecture Quick Reference

See `docs/BACKEND_V2.md` for the full decision log.
See `docs/AUDIT_AND_FIXES_2026-09.md` for the latest audit findings and fixes.

**Authorization model (canonical — never deviate):**
- Ownership: `cafes.owner_user_id` → `is_cafe_owner()`
- Staff: `cafe_staff status='active'` → `is_active_cafe_staff()`
- Platform: `user_roles` → `is_super_admin()`
- `profiles.role` is a **display cache only** — never use for auth
- `profiles.cafe_id` is a **display hint only** — never use for auth

**Money law:** `orders.total_amount` is INR. Paise conversion only in edge functions.

**P0 law:** Never REVOKE-only a function — cluster SEGFAULT on bundled PG 17.6 aarch64.
Always GRANT to anon+authenticated with in-body guards.

## ✅ Step 5: Clear Browser "Ghosts" (Mandatory)

If you have previously worked on this project in a different environment (like WSL), your browser **will** cache old configurations.

1. **Open Chrome/Edge** and go to `http://localhost:8080`.
2. **Open DevTools (F12)** -> **Application Tab**.
3. **Clear Site Data:** Click "Storage" in the left sidebar and then **"Clear site data"**. This wipes Service Workers and old Session Storage tokens that cause "Failed to fetch".

---

## 🚀 Step 6: Launch

1. **Local Mode:**
   ```bash
   npm run dev
   ```
2. **Staging Mode (Cloud):**
   ```bash
   npm run dev -- --mode staging
   ```

---

## 🆘 Common Issues & Fixes

### 1. "Failed to fetch" or "ERR_CONNECTION_REFUSED"
- **Cause:** Browser is trying to hit the wrong IP/Port (often `localhost:5433` or a WSL IP).
- **Fix:** Double-check `.env.local` uses `http://127.0.0.1:54321`. Clear browser storage (Step 5).

### 2. Blank White Page
- **Cause:** A `ReferenceError` (usually `process.env` being used instead of `import.meta.env`).
- **Fix:** Ensure all environment variables in frontend code use `import.meta.env`.

### 3. Integrated VS Code Browser Issues
- **Cause:** Limited network permissions.
- **Fix:** **Always use a standalone browser** (Chrome/Edge) for the most reliable development experience.

---

## 🏛️ The "Dual-Engine" Team Protocol
- **Gemini (CTO):** Manages strategy, CLIs, and project-wide architecture.
- **OpenClaude/Mimo (Engineer):** Manages heavy coding and refactoring.
- **You (Partner):** Drives the vision and performs final verification.
