# 🤝 CafeBoost Session Handoff

> **Read this first** if you (next AI agent or future-Raj) are picking up where the previous session left off. This document captures the *exact* tactical state on **2026-05-21, ~18:00 IST**, so you don't have to dig through chat logs to know what's done, what's half-done, and what to touch next.
>
> For the full project audit, read `FULL_AUDIT_REPORT.md` in the project root.
> For long-term architecture and strategic roadmap, read `docs/ROADMAP.md` AFTER this file.
> For domain rules (auth, RLS, multi-tenancy), read the "Architectural mandates" section in `ROADMAP.md`.

---

## 1. Where everything actually is right now (production)

### Branches and deploys
- `main` HEAD: `94d04f4` ("merge: restore Opus 4.7 security fixes from develop")
- `develop` is in sync with `main`
- Vercel auto-deploys frontend on push to `main` (production) and `develop` (preview)
- GitHub Actions auto-deploys DB migrations + edge functions to Supabase on push

### Live Supabase projects
| | Project ref | Region | Notes |
|---|---|---|---|
| Production | `qeocxmqqhhvulfwvahdg` | Mumbai | Currently linked locally (`supabase/.temp/project-ref`). Real Razorpay live keys configured. |
| Staging | `pyheurtjltwhoubdnsxa` | Tokyo | Built clean on the new May-16 baseline. CI auto-deploys on push to `develop`. |

### `.env.local` currently points to PRODUCTION
- `VITE_SUPABASE_URL=https://qeocxmqqhhvulfwvahdg.supabase.co`
- Anon key only (NEVER service role — service role is in Supabase edge function secrets only)
- Backup of local-Docker config is at `.env.local.bak`. Restore with `Copy-Item .env.local.bak .env.local -Force` to develop offline.
- **Risk callout:** `npm run dev` now hits real production data. Every order, booking, profile change is real.

### Edge function secrets configured on production Supabase
All set via `npx supabase secrets set ... --project-ref qeocxmqqhhvulfwvahdg`:
- ✅ `RAZORPAY_KEY_ID` (live key, starts `rzp_live_Sqo...`)
- ✅ `RAZORPAY_KEY_SECRET`
- ✅ `RAZORPAY_WEBHOOK_SECRET` (for B2C orders webhook)
- ✅ `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET` (for B2B subscription webhook — short string starting `Go..` ending `..00`)
- ✅ `VAPID_PUBLIC_KEY` (`BITGP2qE...UFQ`, 87 chars)
- ✅ `VAPID_PRIVATE_KEY` (43 chars, NEVER commit)
- ✅ `VAPID_SUBJECT` (`mailto:hello@cafeboost.app`)
- ❌ `RESEND_API_KEY` — intentionally skipped. send-email function calls fail-silently. User said "pause email confirmations".

### Vercel env vars
| Var | Production | Preview | Development |
|---|---|---|---|
| `VITE_SUPABASE_URL` | ✅ | ✅ | ✅ |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | ✅ | ✅ | ✅ |
| `VITE_SUPABASE_PROJECT_ID` | ✅ | ✅ | ✅ |
| `VITE_RAZORPAY_KEY_ID` | ✅ | ✅ | ✅ |
| `VITE_PUBLIC_SITE_URL` | ✅ | ✅ | ✅ |
| `VITE_VAPID_PUBLIC_KEY` | ✅ | ✅ | ✅ |

⚠️ **2026-05-20 BOM INCIDENT:** All Vercel env vars had UTF-8 BOM characters (`U+FEFF`) prepended to values. This broke all Supabase fetches in production with "non ISO-8859-1 code point" errors. Fixed by removing and re-adding all affected env vars via `vercel env rm` + `vercel env add`. Always verify env var encoding after copy-pasting into Vercel dashboard.

### Razorpay webhooks (Live mode)
- ✅ Orders webhook: `https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/razorpay-webhook` — works, returns 200
- ✅ Subscription webhook: `https://qeocxmqqhhvulfwvahdg.functions.supabase.co/razorpay-subscription-webhook` — fixed in this session, now returns 200

### Super admin
The user (you, Raj) bootstrapped themselves as super_admin via `scripts/bootstrap_super_admin.sql` early in this session. `/admin` is accessible.

---

## 2. Security fixes merged (2026-05-20)

Four critical security exploits were found and fixed in commit `f6a474e` on `develop`, merged to `main` in commit `94d04f4`:

| # | Vulnerability | Fix | Migration |
|---|---|---|---|
| 1 | `cafes` table publicly readable — `razorpay_key_secret` and `kds_pin_hash` exposed to anon | Dropped public read policy, created `cafes_safe` view excluding secrets, revoked anon access to base table | `20260520000000_critical_security_fixes.sql` |
| 2 | `handle_new_user` trusted client-supplied `raw_user_meta_data.role` — anyone could sign up as `super_admin` | Hardcoded `'customer'` role, ignored client metadata. Owner promotion via `become_cafe_owner()` RPC only | Same migration |
| 3 | `record_payment_refund` used global `has_role('owner')` — any cafe owner could refund any other cafe's orders | Scoped to cafe-level authorization only (`is_cafe_owner` + `has_cafe_staff_role`) | Same migration |
| 4 | Customers could INSERT directly into `orders`/`bookings` bypassing atomic RPCs | Dropped customer INSERT policies, forced use of `place_order_and_update_loyalty` / `create_booking_atomic` | Same migration |

Also merged: CI fix for Supabase db push (`--include-all`), `booking_duration_minutes` column fix.

---

## 3. Everything fixed in earlier sessions (chronological)

| # | Issue | Fix | File / migration |
|---|---|---|---|
| 1 | `/admin/cafes` page errored: `column reference "cafe_id" is ambiguous` | Aliased `orders` table inside the LATERAL subquery in `list_cafes_for_admin` RPC | `supabase/migrations/20260518190000_fix_list_cafes_for_admin_ambiguity.sql` |
| 2 | After a user picked a plan and abandoned checkout, Billing page showed "Current plan: Growth" while super-admin said trialing | (a) `razorpay-create-subscription` no longer sets `plan_id` until webhook activation; (b) added `subscribed_price_monthly_inr` column that snapshots price at activation; (c) UI shows "Free trial" while trialing regardless of plan_id; (d) trigger clears `razorpay_plan_id` on plan price edits | `supabase/migrations/20260518200000_subscription_price_lock_and_cleanup.sql`, `20260518200001_get_my_subscription_locked_price.sql`, `supabase/functions/razorpay-create-subscription/index.ts`, `razorpay-subscription-webhook/index.ts`, `src/pages/owner/Billing.tsx` |
| 3 | Razorpay subscription webhook returning 401 for every delivery | **Root cause**: function was deployed with default JWT verification, but Razorpay can't send a Supabase JWT. Fixed by adding `[functions.razorpay-subscription-webhook] verify_jwt = false` to `supabase/config.toml` and redeploying with `--no-verify-jwt`. **NOT** an HMAC mismatch (the diagnostic data showed Supabase's gateway was rejecting before our function even ran). | `supabase/config.toml`, redeployed `razorpay-subscription-webhook` |
| 4 | User's first paid test sub stuck in `trialing` because of #3 above | Manually activated the row via SQL UPDATE on `cafe_subscriptions` (logged as `admin.manual_activation` event for audit) | One-shot SQL run by user |

### Razorpay testing notes
- Test plan price was set to ₹1 to make payments cheap. After raising the price, the trigger on `subscription_plans` (added in this session) NULLs out `razorpay_plan_id` so the next subscriber gets a fresh Razorpay Plan at the new price. **Existing test sub continues at ₹1** because Razorpay Plans are immutable.
- Two test Razorpay subscriptions exist: `sub_SqvRSHtBeQsZJ7` (currently active in DB), `sub_SqvQ02qJGp652x` (orphan from earlier abandoned attempt — Razorpay still considers it Active too).
- ₹1 was actually debited (Captured in Razorpay Dashboard → Transactions). Settlement scheduled May 20.

---

## 3. Push notifications — current state

### What's done
- ✅ DB: `push_subscriptions` table + RLS (`20260518180000_push_subscriptions.sql`)
- ✅ Frontend opt-in: `src/lib/push.ts` helpers, `src/components/PushNotificationToggle.tsx` shown on `/app/profile` and `/owner/settings`
- ✅ VAPID keys generated locally with `npx web-push generate-vapid-keys --json` — values:
  - public: `BITGP2qEpSPcsXeE7txMnzLabAq2kpiSH2wFFVVTKp5npUnyHSXmWC2evaPZ2o-CnomihzwjVuCLrE2Im7g0UFQ`
  - private: stored ONLY in Supabase edge secrets, never written to disk or commits
- ✅ Supabase edge secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
- ✅ Local `.env.local` has `VITE_VAPID_PUBLIC_KEY` filled in
- ✅ Vercel Production + Development have `VITE_VAPID_PUBLIC_KEY`
- ✅ `supabase/functions/send-push/index.ts` — full sender written. Uses `npm:web-push@3.6.7` for VAPID JWT signing and AES-GCM payload encryption. Auth model: caller must be the cafe owner (audience=cafe), the user themselves (audience=user), or an internal service-role caller (`_internal=true`). Drops 404/410 endpoints automatically.
- ✅ `public/push-handler.js` — service worker push + notificationclick handlers (created in this session, NOT YET WIRED INTO BUILD)

### What's NOT done (this is the next concrete next step)

**🚧 In-flight when session paused:**

1. ⚠️ **Wire `public/push-handler.js` into VitePWA's generated service worker.**
   The file exists but VitePWA isn't loading it yet. Edit `vite.config.ts`, find the `workbox: { ... }` block (~line 95), add `importScripts: ['/push-handler.js']` next to `globPatterns`. Diff:
   ```diff
   workbox: {
     globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
   + importScripts: ['/push-handler.js'],
     runtimeCaching: [...]
   }
   ```
   Then `npm run build` to verify the SW source includes `importScripts('/push-handler.js')`. The edit was attempted in this session but the tool call was cancelled before save.

2. ⚠️ **Deploy `send-push` edge function**:
   ```powershell
   npx supabase functions deploy send-push --project-ref qeocxmqqhhvulfwvahdg --no-verify-jwt
   ```
   *Why `--no-verify-jwt`*: the function does its own auth (checks the `Authorization` header against either a user JWT or service role key). Default JWT verify wouldn't allow internal service-role callers cleanly. Also need a corresponding entry in `supabase/config.toml`:
   ```toml
   [functions.send-push]
   verify_jwt = false
   ```

3. ⚠️ **Wire push triggers** — currently *nothing* calls `send-push`. Two natural places:
   - **Customer order status change** (placed → accepted → ready): notify the customer. Best done in a DB trigger on `orders` UPDATE that calls `send-push` via `pg_net.http_post()` with audience=user and the customer_user_id. Or in the existing `advance_order_workflow` RPC.
   - **New order arrives at cafe**: notify the cafe owner (audience=cafe). Similar trigger on `orders` INSERT.
   - **New booking arrives at cafe**: notify the cafe owner. Trigger on `bookings` INSERT.

   Pick the DB-trigger path (consistent with the "thick database" architecture mandate in ROADMAP.md). Use `supabase.functions.invoke` from inside an `AFTER INSERT OR UPDATE` trigger using `pg_net`. Pass `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>` and `_internal: true` in the body.

4. ⚠️ **Vercel Preview env var** (mentioned in section 1 above). Manual via dashboard.

5. ⚠️ **Test end-to-end**: opt-in on `/app/profile` (or `/owner/settings`), then trigger an order/booking, verify a system notification pops up.

### Uncommitted local changes when session paused

Run `git status` to confirm. Should be:
```
M  .env.local                                                  (NOT to be committed - gitignored)
?? supabase/functions/send-push/index.ts                       (new, ready to commit)
?? public/push-handler.js                                      (new, ready to commit)
?? docs/HANDOFF.md                                             (this file)
```

⚠️ `vite.config.ts` edit was attempted but cancelled before save — verify with `git diff vite.config.ts` whether it's clean or partial. If clean (no diff), apply the importScripts edit from step 1 above. If partial, undo with `git checkout vite.config.ts` and redo.

---

## 4. The exact next-session script

Copy-paste this if you're picking up cold:

```powershell
# 1. Verify state
cd C:\Users\Raj_Golepu\projects\cafeboost
git status
git log --oneline -5
# If working tree dirty, eyeball the diffs and decide what to keep.

# 2. Apply the importScripts edit to vite.config.ts (see section 3 step 1)
#    Then verify build:
npm run build
# Look in dist/sw.js — should contain importScripts('/push-handler.js')

# 3. Add send-push to public function list and deploy
#    Edit supabase/config.toml: add [functions.send-push] verify_jwt = false
npx supabase functions deploy send-push --project-ref qeocxmqqhhvulfwvahdg --no-verify-jwt

# 4. Smoke test send-push via curl from another logged-in session (or from
#    an admin-only page in the app). Easier: test from /admin via fetch in
#    the browser console:
#
#    const { data, error } = await window.supabase.functions.invoke("send-push", {
#      body: { audience: "user", user_id: "<your-uuid>", title: "test", body: "hello" }
#    });
#
#    Should return { delivered: 1, ... } if you've opted in on /app/profile.

# 5. Wire DB triggers (see section 3 step 3) — write a new migration:
#    supabase/migrations/20260519XXXXXX_push_triggers.sql
#    Use pg_net to call send-push from AFTER INSERT/UPDATE triggers.

# 6. Commit + push
git add -A
git commit -m "feat(push): deploy send-push, wire push handlers, add notification triggers"
git push origin main
```

---

## 5. Things that work right now (verified in this session)

- ✅ Customer can sign up, browse cafes, place an order, pay via UPI, see order status
- ✅ Owner can sign up via /for-cafes/auth, get auto-trial, see onboarding wizard, add menu items
- ✅ Owner sees subscription banner on Dashboard (trial countdown, etc.)
- ✅ Owner can pick a plan at /owner/billing, get redirected to Razorpay, pay, and (now that webhook works) the subscription auto-activates
- ✅ Razorpay subscription cancellation webhooks reach our DB
- ✅ Super admin (`/admin`) shows platform metrics, all cafes, can extend trials, pause, cancel
- ✅ Subscription gate on orders insert (RPC `can_accept_orders`) — cafes in `cancelled` or `paused` state cannot take orders
- ✅ Loyalty points are credited automatically when an order's payment_status becomes 'paid' (trigger `credit_loyalty_on_paid` from migration 20260518150000)
- ✅ Invoice numbers are atomic (no race conditions)
- ✅ Dark mode toggle works (header in OwnerLayout, CustomerLayout, SuperAdminLayout)
- ✅ Customer Menu and Owner Menu support image_url field on items

---

## 6. Comprehensive audit results (2026-05-21)

Full audit from 6 perspectives (Lead Engineer, CTO, Cybersecurity, UX, Business, Infrastructure). Full report at `FULL_AUDIT_REPORT.md`.

**Overall: 6/10** — Strong engineering, weak product readiness.

| Area | Score |
|------|-------|
| Backend / Database | 7/10 |
| Frontend / Code Quality | 6.5/10 |
| UX — Customer | 7/10 |
| UX — Owner | 6/10 |
| UX — Staff | 7/10 |
| Security | 5/10 |
| Infrastructure | 5/10 |
| Business / Product | 6.5/10 |

**Critical issues found:**
1. Refund flow broken — owner UI never calls Razorpay API; `record_payment_refund` rejects service_role
2. Loyalty double-deduction — `simulate_payment` + `record_payment_refund` have inline loyalty logic conflicting with trigger
3. Sentry misconfigured — 100% sample rate, wrong trace targets, no source maps
4. No rate limiting on auth endpoints
5. Open redirect via `returnTo` parameter
6. `document.write()` XSS in QR.tsx
7. Missing database indexes on `orders(created_at)`, `payment_status`, `razorpay_payment_id`
8. Near-zero test coverage (3 edge function tests, zero component/hook/service tests)

**Owner-observed issues:**
1. Push notifications not working (DB triggers not wired)
2. UI outdated (needs design system overhaul)
3. Payment triggers not firing after online payment (webhook/RPC issue)
4. Realtime updates slow (KDS 5s polling, customer 30s polling)
5. Analytics need more data for ML/AI integration
6. Single Razorpay account for all cafes (need per-cafe routing)
7. Need search/filters everywhere (Orders, Payments, Bookings, Menu, Customers)

**Priority matrix:**
- P0 (Week 1-2): Payment webhook fix, refund flow, loyalty bug, push notifications, search/filters, Sentry, XSS fix, rate limiting
- P1 (Week 3-4): Per-cafe payments, UI modernization, realtime updates, email notifications, data export, landing page accuracy, help system, legal compliance
- P2 (Month 2-3): Analytics event tracking pipeline, customer reviews, thermal printer, inventory, split bill, tips, i18n, offline support, table UI, automated tests
- P3 (Month 4-6): Multi-location, public API, segmentation, feature flags, APM, backups, audit trail, reports

---

## 7. Things that are still NOT done (Phase 4 backlog, on top of the push items above)

From `docs/ROADMAP.md` § 5:

- BrowserRouter migration for SEO (currently HashRouter)
- Per-cafe Razorpay credentials (currently single platform Razorpay account for all cafes' B2C orders)
- Public pricing page that reads from `subscription_plans` table (currently `/for-cafes` Landing has hardcoded prices)
- Cron job to flip stale `trialing → past_due`
- WhatsApp ordering integration
- Inventory management
- Multi-location / chain support
- i18n
- Capacitor mobile wrapper for native push
- More E2E tests
- Customer feedback UI (`customer_feedback` table + `get_cafe_feedback_analytics` RPC exist, no UI built)
- Resend email integration (`send-email` edge function exists; just needs `RESEND_API_KEY` secret set)

---

## 7. How to talk to the user

- They're a **no-code solo developer** building this product. Tech-savvy but doesn't enjoy long technical explanations.
- They prefer one step at a time over a 4-step wall of text. When walking through manual setup, present steps **one by one** and wait for confirmation.
- They explicitly asked the AI to use the available tools (PowerShell, Vercel CLI, Supabase CLI, GitHub CLI) rather than dictate steps. Default to "do it yourself" unless the action genuinely requires user judgment (picking values, generating personal credentials, choosing trade-offs).
- They prefer **"continue"** as a low-effort prompt. Treat that as license to keep working through the current task list.
- Production is the working environment. They can't test payments on local Docker because Razorpay isn't wired locally.
- They're forgiving of bugs but want clear explanations of *what* changed and *why*. Document every architectural choice.

---

*This document was written by Claude on 2026-05-19 ~12:00 IST. Update or replace it before the next handoff.*
