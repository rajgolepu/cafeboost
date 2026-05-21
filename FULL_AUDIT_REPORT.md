# CafeBoost — Full Project Audit Report

**Date:** 2026-05-21  
**Auditor:** OpenClaude (mimo-v2.5-pro)  
**Scope:** Entire codebase — frontend, backend, database, security, infrastructure, business  
**Perspectives:** Lead Engineer, CTO, Cafe Owner, Cybersecurity Expert, Startup Founder, Customer

---

## PROJECT OVERVIEW

### What CafeBoost Is
A multi-tenant **B2B2C SaaS platform** for independent cafes in India. Cafe owners pay a monthly subscription to manage their cafe (menu, orders, bookings, staff, analytics, payments). Customers order via QR codes at tables, earn loyalty rewards, and book reservations. Staff use a paired Kitchen Display System (KDS) tablet and a runner dashboard.

### Who It's For
- **Cafe Owners (B2B)** — Pay ₹999-4,999/month. Manage menu, orders, bookings, staff, loyalty, analytics.
- **Customers (B2C)** — Scan QR at table, browse menu, order, pay via UPI, earn loyalty, book tables.
- **Cafe Staff** — Runners handle orders/payments. Kitchen uses KDS (no login, device pairing).
- **Super Admin (Platform Operator)** — Manages all cafes, subscriptions, plans, platform settings.

### Business Model
Three subscription tiers (configurable):
| Plan | Price | Highlights |
|------|-------|------------|
| Starter | ₹999/mo | 500 customers, loyalty, basic bookings |
| Growth | ₹2,499/mo | Unlimited customers, QR ordering, SMS marketing, advanced analytics |
| Roastery | ₹4,999/mo | Up to 5 locations, custom branding, API access |

14-day free trial, no card required. Subscription gate enforced at database trigger level (no subscription = no new orders).

---

## TECH STACK

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React 18 + Vite + TypeScript | SPA with lazy-loaded routes |
| UI | Tailwind CSS + Radix UI (shadcn/ui) | Component library |
| State | React Query + Context + useSyncExternalStore | Server state + client state |
| Backend | Supabase (PostgreSQL + Auth + Realtime + Edge Functions) | Full backend-as-a-service |
| Database | PostgreSQL 15 with RLS | Multi-tenant data isolation |
| Payments | Razorpay | B2C orders + B2B subscriptions |
| PWA | VitePWA + Workbox | Offline caching + push notifications |
| Monitoring | Sentry (EU region) | Error tracking + session replay |
| Deployment | Vercel (frontend) + GitHub Actions (DB + edge functions) | CI/CD |
| Email | Resend | Transactional emails (NOT configured) |

---

## DATABASE SCHEMA OVERVIEW

**30 tables** across 11 domains:

| Domain | Tables | Key Relationships |
|--------|--------|-------------------|
| Identity | `profiles`, `user_roles` | 1:1 with auth.users |
| Cafe | `cafes`, `cafe_staff`, `cafe_staff_codes` | Multi-tenant root |
| Menu | `menu_items`, `customer_favorites` | Per-cafe menu |
| Orders | `orders`, `order_items`, `payment_attempts`, `split_bills` | Full lifecycle |
| Bookings | `bookings`, `tables` | Reservations + table management |
| Loyalty | `loyalty_memberships`, `loyalty_transactions`, `loyalty_rewards`, `reward_redemptions`, `referrals` | Points + rewards |
| Staff | `staff_shifts`, `staff_breaks`, `cash_collections`, `cash_drawer_transactions`, `staff_performance_snapshots` | Shift + performance tracking |
| KDS | `kds_devices`, `kds_pairing_attempts` | Device pairing |
| Notifications | `activity_logs`, `notifications` | Audit + alerts |
| Security | `security_audit_log` | Security events |
| Subscriptions | `subscription_plans`, `cafe_subscriptions`, `billing_events`, `platform_settings` | Billing + platform config |

**52 RPCs** covering: ordering, booking, loyalty, staff, KDS, analytics, subscriptions, security.

**Key architectural patterns:**
- Every table has `cafe_id` for tenant isolation
- RLS enabled on all tables
- Privilege manifest: blanket REVOKE + explicit GRANT per function
- Atomic RPCs with FOR UPDATE locks for race condition prevention
- Subscription gate enforced via BEFORE INSERT trigger on orders

---

## HOW TO RUN / TEST / DEPLOY

### Local Development
```bash
npm ci                          # Install dependencies
npm run dev                     # Start dev server on :8080
npm run typecheck               # TypeScript strict check
npm run lint                    # ESLint
npm run test                    # Vitest unit tests
npm run build                   # Production build (Vite + PWA)
```

### Database (Local Docker)
```bash
npx supabase start              # Start local Postgres
npx supabase db reset           # Apply all migrations from scratch
npx supabase status             # Get local keys
```

### Deployment
- **Frontend:** Auto-deploys to Vercel on push to `main` (production) or `develop` (staging preview)
- **DB + Edge Functions:** Auto-deploys via GitHub Actions on push to `main` or `develop`
- **Manual deploy:** `npx supabase db push` + `npx supabase functions deploy`

### Environment Variables
| Variable | Purpose | Where Set |
|----------|---------|-----------|
| `VITE_SUPABASE_URL` | Supabase API URL | Vercel dashboard |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon key | Vercel dashboard |
| `VITE_RAZORPAY_KEY_ID` | Razorpay publishable key | Vercel dashboard |
| `VITE_VAPID_PUBLIC_KEY` | Push notification public key | Vercel dashboard |
| `VITE_SENTRY_DSN` | Sentry error tracking DSN | Vercel dashboard |

---

## EXECUTIVE SUMMARY

CafeBoost is a technically impressive MVP built by a capable engineer. The database architecture, RLS policies, and order lifecycle are production-quality. The multi-tenant design with cafe_id scoping is correct. The security posture has been actively hardened through multiple audit cycles.

However, the product has critical business gaps that block paying customers: broken refund flow, false feature promises on the landing page, no in-app help, no legal compliance, and a basic discovery page. The codebase needs 2-3 more months of product work (not engineering work) before it is ready for paying customers.

**Overall Score: 6/10** — Strong engineering, weak product readiness.

---

## SCORECARD

| Area | Score | Verdict |
|------|-------|---------|
| Backend / Database | 7/10 | Solid schema, good RLS, missing indexes, some N+1 queries |
| Frontend / Code Quality | 6.5/10 | Good organization, near-zero tests, monolithic components |
| UX — Customer | 7/10 | Clean flow, good cart/orders, broken favorites, crowded nav |
| UX — Owner | 6/10 | Rich dashboard, monolith settings, no image upload, hostile refund UX |
| UX — Staff | 7/10 | Clean join, good KDS, no sound alerts, dead chef role code |
| Security | 5/10 | Critical exploits patched, but open redirects, XSS, no rate limiting |
| Infrastructure | 5/10 | CI works but no migration validation, Sentry misconfigured, no vercel.json |
| Business / Product | 6.5/10 | Impressive features, broken billing, false promises, no flywheel |

---

## WHAT IS GENUINELY GOOD

### 1. Database Architecture (8/10)
- 30 tables, well-normalized with proper foreign keys
- Multi-tenant with `cafe_id` on every table
- RLS enabled on all tables with consolidated policies
- Privilege manifest with blanket REVOKE + explicit GRANT (gold standard)
- Atomic RPCs (`place_order_and_update_loyalty`, `create_booking_atomic`) with FOR UPDATE locks and temp tables
- Subscription gate enforced at database trigger level (fail-closed)
- Materialized views for analytics
- Append-only audit trails (`billing_events`, `activity_logs`, `loyalty_transactions`)

### 2. Security Fixes (7/10)
Four critical exploits were found and patched:
- Razorpay key leak via `cafes` table public read → `cafes_safe` view
- Role escalation via signup metadata → hardcoded 'customer'
- Cross-tenant refunds → cafe-scoped authorization
- Direct order INSERT bypass → RLS blocks, RPC-only

Also: timing-safe HMAC on webhooks, service_role-only payment capture, KDS rate limiting

### 3. Order Lifecycle (8/10)
- Full workflow: placed → accepted → preparing → ready → completed
- Real-time updates via Supabase channels
- Stuck-order alerts with configurable thresholds
- ETA countdown on customer side
- Cancellation request/approve/deny workflow
- Refund request/approve/reject/override workflow
- Invoice generation with GST/GSTIN support

### 4. KDS Feature (8/10)
- Device pairing via code + PIN fallback
- Three-column Kanban (New/Cooking/Ready)
- Age-based hot order highlighting
- ETA preset buttons
- No login required (device token auth)
- Rate limiting on pairing attempts

### 5. Subscription System (7/10)
- Auto-creation on cafe signup
- Fail-closed order gate (no subscription = no orders)
- Trial → active → past_due → cancelled lifecycle
- Grace period (configurable)
- Price locking on subscription
- Super admin controls (extend trial, change plan, pause/cancel)
- Billing event audit trail

### 6. Code Organization (7/10)
- Role-based directory structure (admin/app/owner/staff)
- Clean separation of services/hooks/pages
- All pages lazy-loaded
- Manual chunk splitting for optimal loading
- React Query with sensible defaults
- Tab-scoped session storage (multi-tab isolation)
- Zod validation schemas for server-bound writes

---

## CRITICAL ISSUES (Must Fix Before Production)

### CRIT-1: Refund Flow Is Broken End-to-End
**Impact:** Customers cannot get their money back.

Owner UI calls `finalize_order_refund` which only updates the database — never calls Razorpay Refund API. The `record_payment_refund` RPC rejects service_role callers (`auth.uid()` is NULL). The `razorpay-refund` edge function exists but is disconnected from the UI.

**Fix:** Either add service_role bypass to `record_payment_refund` or wire the owner UI to call the edge function.

### CRIT-2: Loyalty Double-Credit on Refunds
**Impact:** Points are deducted twice on refund.

`record_payment_refund` has inline loyalty reversal logic AND fires the `trg_credit_loyalty_on_paid` trigger. (Note: `simulate_payment` was already removed in migration `20260517000001_security_fixes.sql`.)

**Fix:** Remove inline loyalty logic from both functions, rely only on the trigger.

### CRIT-3: Sentry Is Misconfigured
**Impact:** Production errors are hard to debug.

- `tracesSampleRate: 1.0` (100%) — will burn through quota
- `tracePropagationTargets` still has placeholder `yourserver.io`
- No `environment` tag — all events mixed together
- No source maps uploaded — stack traces are minified
- `@sentry/vite-plugin` installed but not wired up

**Fix:** Lower sample rate to 0.1, add environment tag, configure vite plugin for source maps.

### CRIT-4: No Rate Limiting on Auth Endpoints
**Impact:** Brute-force attacks, password spraying, email enumeration.

Zero rate limiting on login, signup, magic link, or password reset. Supabase has some built-in but it's not configured or documented.

**Fix:** Add Supabase rate limiting config or edge function middleware.

### CRIT-5: Open Redirect via `returnTo` Parameter
**Impact:** Phishing attacks via crafted auth URLs.

`Auth.tsx` and `staff/Join.tsx` pass `returnTo` URL parameter directly to `navigate()` without validation.

**Fix:** Whitelist allowed paths or validate that `returnTo` starts with `/`.

---

## HIGH ISSUES (Should Fix Soon)

### HIGH-1: `document.write()` XSS in QR.tsx
Cafe name is interpolated into HTML without escaping. A malicious cafe owner could inject script via cafe name.

### HIGH-2: Missing Database Indexes
No index on `orders(created_at)`, `orders(payment_status)`, `orders(razorpay_payment_id)`. Analytics queries will slow down significantly at scale.

### HIGH-3: N+1 Query Patterns
`get_staff_performance()` and `get_live_ops_board()` run correlated subqueries per staff member. With 20 staff, that's 80-140 queries per call.

### HIGH-4: Near-Zero Test Coverage
One placeholder test, one integration test that skips itself, 3 edge function tests. Zero component, hook, or service tests. For a payment-handling SaaS, this is a serious risk.

### HIGH-5: `send-email` Has No Authorization
Any authenticated user can send emails to any address. No rate limiting. Email spam vector.

### HIGH-6: `cafes_safe` View Bypasses RLS
Recreated without `security_invoker = on` in the security fix migration. Runs as view owner, not calling user. All cafe rows readable by anon.

### HIGH-7: Multiple RPCs Lack Authorization
`start_order_timer`, `pause_order_timer`, `resume_order_timer`, `send_booking_reminder`, `complete_referral`, `generate_referral_code` — all callable by any authenticated user without ownership checks.

### HIGH-8: `simulate_payment` — ALREADY REMOVED
~~Granted to `authenticated` users. Double-credits loyalty.~~ **RESOLVED:** `simulate_payment` was dropped in migration `20260517000001_security_fixes.sql`. The GRANT was also removed. Frontend has zero references. This issue is already fixed.

---

## MEDIUM ISSUES (Should Fix Before Scale)

### MED-1: Settings Page Is a Monolith
346 lines, 50+ settings in a single Card with no tabs. Owners will get lost.

### MED-2: Favorites Cannot Be Added From Menu
The Menu page has no heart/favorite icon. The Favorites page tells users to "browse the menu" but there's no way to add favorites there.

### MED-3: No Skeleton Loading States
`Skeleton` component exists but is never used. Every page uses a bare spinner, causing layout jank.

### MED-4: Error Messages Expose Technical Details
`toast.error(error.message)` shows raw Supabase errors like "violates row-level security policy" to cafe owners and customers.

### MED-5: Dashboard Bypasses React Query
Analytics fetched via raw `useEffect` + `supabase.rpc()`. No caching, no deduplication, no background refetch.

### MED-6: `bookings.booking_time` Is TEXT
No format validation. Could store "banana" and the booking system would accept it.

### MED-7: No Focus Management on Route Changes
Screen reader users stay focused on the nav item while page content changes.

### MED-8: Customer Bottom Nav Overcrowded
6 items in `grid grid-cols-6` on a 360px phone. Industry standard is 4-5 max.

### MED-9: Owner Menu Has No Image Upload
Only accepts URLs. Cafe owners need to upload photos, not paste URLs.

### MED-10: Loyalty Double-Credit in `simulate_payment` — ALREADY REMOVED
~~Manual loyalty insert + trigger both fire.~~ **RESOLVED:** `simulate_payment` was dropped in migration `20260517000001_security_fixes.sql`. This issue is already fixed.

---

## LOW ISSUES (Nice to Have)

### LOW-1: No Content Security Policy (CSP) Headers
No `vercel.json` with security headers. No CSP meta tags.

### LOW-2: Password Minimum Length Only 6 Characters
Industry standard is 8+.

### LOW-3: No `HttpOnly` Cookie for Session Management
Auth tokens in sessionStorage, accessible to XSS.

### LOW-4: `console.error` Logging in Production
30+ calls across codebase. Should use a logger abstraction or remove for production.

### LOW-5: Dead "chef" Role Code in Staff Dashboard
References `role === "chef"` but the role no longer exists.

### LOW-6: Duplicate Migration Directories
Both `00000000000000_*` and `20260516*` directories exist. Confusing about source of truth.

### LOW-7: No Rollback Scripts for Migrations
60 migration files, zero rollback procedures. Aggressive `DROP ... CASCADE` operations.

### LOW-8: Landing Page Says "30-Day Free Trial" But Config Says 14 Days

---

## BUSINESS / PRODUCT ASSESSMENT

### What Cafe Owners Will Love
1. QR-first, zero-hardware model (no POS terminal needed)
2. KDS with device pairing (competitors charge extra for this)
3. GST-compliant invoicing with GSTIN
4. Staff performance tracking with shift management
5. Real-time order updates with ETA countdown
6. Loyalty program with configurable earn rates

### What Will Block Cafe Owners From Paying
1. **Razorpay subscription flow is not live** — founder must manually activate
2. **No in-app help or documentation** — cafe owners are not developers
3. **Marketing promises are false** — "SMS marketing," "Auto Marketing," "Win-back campaigns" don't exist
4. **Discover page is too basic** — no ratings, photos, location-based sorting
5. **Email confirmation kills onboarding** — many owners will never come back after bouncing to email

### The Biggest Gap: No Flywheel
CafeBoost has tools for a cafe to operate, but no mechanism where each cafe's success drives platform growth. No referral rewards, no social sharing, no network effects, no marketplace. Growth depends entirely on outbound sales.

---

## SECURITY SUMMARY

| Category | Score | Status |
|---|---|---|
| Authentication | 6/10 | Good Supabase auth, no rate limiting, weak password policy |
| Authorization / RLS | 7/10 | Comprehensive RLS, recent critical patches, KDS anon access concerning |
| Input Validation | 5/10 | Zod on client, server relies on RLS, XSS via document.write |
| API Security | 6/10 | Good HMAC on webhooks, error leakage, no replay protection |
| Secret Management | 3/10 | Live key prefix in committed files, HANDOFF.md leaks infra details |
| CORS/CSP | 4/10 | Wildcard CORS on all edge functions, no CSP headers |
| Rate Limiting | 2/10 | Only KDS pairing has rate limiting |

**Overall Security: 5/10** — Critical exploits have been patched, but significant gaps remain in input validation, rate limiting, and secret management.

---

## INFRASTRUCTURE SUMMARY

| Area | Status | Score |
|------|--------|-------|
| CI/CD Pipeline | Functional but no migration validation, no approval gates | 5/10 |
| Environment Management | .env.local points at production | 3/10 |
| Vercel Config | Missing entirely | 4/10 |
| Sentry Monitoring | Misconfigured | 3/10 |
| Database Migrations | Good idempotency, no rollback, no CI validation | 5/10 |
| Edge Functions | Well-structured, email non-functional | 6/10 |
| Documentation | Excellent roadmap/handoff, missing API docs | 8/10 |

**Overall Infrastructure: 5/10** — Works for a solo developer, will break under team scaling.

---

## TOP 10 RECOMMENDATIONS (Priority Order)

1. **Fix refund flow** — Wire owner UI to call Razorpay Refund API via edge function. Fix `record_payment_refund` service_role auth.
2. **Fix loyalty double-deduction** — Remove inline loyalty logic from `record_payment_refund` (note: `simulate_payment` was already removed).
3. **Fix Sentry** — Lower sample rate, add environment tag, configure source map uploads.
4. **Add rate limiting** — Supabase config or edge function middleware on auth endpoints.
5. **Fix open redirect** — Validate `returnTo` parameter with path whitelist.
6. **Escape HTML in QR.tsx** — Prevent stored XSS via `document.write()`.
7. **Add missing indexes** — `orders(created_at)`, `orders(payment_status)`, `orders(razorpay_payment_id)`.
8. **Write tests for payment paths** — `orderService.placeOrder`, `cartContext.submitOrder`, booking creation.
9. **Remove false promises** — Update landing page to only claim features that exist.
10. **Add in-app help** — Cafe owners need guided onboarding, tooltips, and a help center.

---

## VERDICT

**For pilot testing: GREEN** — The app is functional, secure enough for a controlled pilot, and the core order lifecycle works end-to-end.

**For paying customers: YELLOW** — Needs refund flow fix, Sentry tuning, rate limiting, and landing page accuracy before charging money.

**For scale (100+ cafes): RED** — Needs missing indexes, N+1 query fixes, Sentry source maps, migration CI validation, and a proper ops runbook.

---

# PRODUCTION-READINESS ROADMAP

## Owner-Observed Issues (Added 2026-05-21)

### 1. Push Notifications Not Working
**Status:** Code exists but not fully wired. `send-push` edge function is deployed but DB triggers to invoke it may be missing. `PUSH_INTERNAL_SECRET` falls back to service role key. No in-app push prompt (browser permission request). No push notification settings UI for customers beyond a single toggle.

**Fix needed:** Wire order status change triggers to call `send-push`. Add browser permission prompt on first visit. Test end-to-end push delivery. Add push notification preferences (order updates, promotions, new items).

### 2. UI Is Outdated / Not Modern Enough
**Status:** Uses shadcn/ui (Radix primitives) + Tailwind. The component library is modern but the design language is generic. No custom branding, no animations beyond basic transitions, no micro-interactions. Dashboard charts use recharts (functional but dated). The landing page is template-like.

**Fix needed:** Design system overhaul — custom color palette, typography scale, spacing system. Add micro-interactions (page transitions, card hover effects, skeleton shimmer). Modern dashboard with glassmorphism or neumorphism. Custom illustrations instead of stock icons. Dark mode needs polish (currently toggles but some components have poor contrast).

### 3. Payment Triggers Not Working After Online Payment
**Status:** The Razorpay webhook calls `record_payment_capture` RPC. If the RPC fails, the webhook throws (500) and Razorpay retries. But the `record_payment_capture` function may have issues: it's restricted to `service_role` only, and the webhook uses the admin client correctly. The likely issue is the RPC itself failing silently or the webhook signature mismatch.

**Fix needed:** Debug the webhook end-to-end. Check Supabase Edge Function logs for `razorpay-webhook`. Verify `RAZORPAY_WEBHOOK_SECRET` matches the secret configured in Razorpay dashboard. Add Sentry capture in the webhook catch block. Add a manual "sync payment status" button for owners as a fallback.

### 4. Realtime Updates Are Slow
**Status:** KDS uses 5-second polling (not realtime). Owner orders use Supabase realtime channels but with debounced invalidation. Customer orders use 30-second polling. The Supabase realtime connection may have latency issues.

**Fix needed:** Switch KDS from polling to Supabase realtime channels (requires auth on the channel). Reduce customer order polling to 10 seconds. Add optimistic UI updates for order status changes (update UI immediately, confirm via server). Consider using Supabase's `postgres_changes` with proper RLS for instant updates.

### 5. Analytics Need More Data Collection
**Status:** `get_owner_analytics` RPC returns: revenue, orders, peak hours, day-of-week, staff performance, top items, avg prep time, cancellation rate, customer LTV. Materialized view `mv_cafe_daily_stats` refreshes every 30 minutes. No event-level tracking, no funnel analysis, no cohort analysis.

**Fix needed:**
- **Event tracking table:** Create `analytics_events` table to capture every user action (page view, item view, add to cart, remove from cart, order placed, payment started, payment completed, booking created, reward redeemed). This is the foundation for ML/AI.
- **Customer behavior tracking:** Session duration, visit frequency, items browsed vs ordered, cart abandonment rate.
- **Cafe performance metrics:** Revenue per seat, table turnover rate, peak hour staffing efficiency, menu item profitability (revenue minus estimated cost).
- **Platform-level metrics:** Customer retention cohort analysis, churn prediction signals, cross-cafe behavior patterns.
- **Data pipeline:** Export analytics events to a data warehouse (BigQuery, ClickHouse, or Supabase's upcoming analytics) for ML/AI work. Add a `data_export` RPC for bulk export.

### 6. All Payments Wired to Single Razorpay Account
**Status:** Currently all cafe payments go through a single Razorpay account (`rzp_live_Sqo...`). The `razorpay-create-order` edge function uses the platform's `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Cafe owners do not have their own Razorpay accounts.

**Fix needed:** Implement Razorpay Route (split payments) or Razorpay Sub-merchants:
- **Option A — Razorpay Route:** Platform receives payment, automatically splits to cafe owner's linked bank account minus platform commission. Requires each cafe to provide bank details.
- **Option B — Sub-merchants:** Each cafe creates their own Razorpay account. Platform acts as aggregator. More complex but gives each cafe full payment control.
- **Option C — Connected accounts (Stripe model):** If switching from Razorpay to Stripe Connect, each cafe gets a connected account with automatic payouts.
- **Database changes needed:** Add `razorpay_account_id` to `cafes` table. Add `platform_commission_rate` to `subscription_plans`. Modify `razorpay-create-order` to route payments per cafe. Add payout tracking table.

### 7. Search and Filters Everywhere
**Status:** Orders page has no search. Payments page has no search. Bookings page has no search. Customer list has basic name search. Menu has category filter only. No global search.

**Fix needed:**
- **Orders:** Search by order number, customer name, phone, item name. Filter by status, payment status, date range, payment method, staff member. Sort by date, total, prep time.
- **Payments:** Search by order number, transaction ID, customer name. Filter by method, date range, refund status. Sort by amount, date.
- **Bookings:** Search by customer name, phone, table number. Filter by date, status, party size. Sort by date, time.
- **Menu:** Search by item name, description. Filter by category, availability, price range. Sort by name, price, popularity.
- **Customers:** Search by name, email, phone. Filter by visit count, loyalty points, last visit date, spend range. Sort by LTV, visits, recency.
- **Global search:** Command palette (Cmd+K) that searches across orders, customers, menu items, bookings.

---

## Additional Production-Readiness Issues (From Audit)

### 8. No Multi-Language Support
India has 22 official languages. The app is English-only. Cafe owners in Tier 2/3 cities need Hindi, Tamil, Telugu, etc. Customer-facing UI (menu, orders, rewards) must be in the local language.

**Fix needed:** i18n framework (react-i18next or next-intl). Translate all UI strings. Allow cafe owners to set their cafe's language. Auto-detect customer language from browser.

### 9. No Offline Support
The PWA service worker caches static assets but not API data. If a customer loses connectivity mid-order, they see nothing. If the kitchen KDS loses connectivity, orders stop appearing.

**Fix needed:** Cache menu items, cafe info, and active orders in IndexedDB. Show cached data when offline with a "You're offline" banner. Queue order submissions and sync when back online. KDS should show last-known orders when disconnected.

### 10. No Thermal Printer Integration
KDS works on tablets but many cafes use thermal printers for kitchen tickets. No integration with Bluetooth/WiFi thermal printers (Epson, Star, Bixolon).

**Fix needed:** Add a print endpoint that generates ESC/POS commands. Support Bluetooth thermal printers via Web Bluetooth API. Add a "Print ticket" button on order acceptance. Support auto-print on new orders.

### 11. No Inventory/Stock Management
Cafe owners cannot track ingredient stock. If they run out of an item, they must manually toggle availability. No low-stock alerts. No wastage tracking.

**Fix needed:** Add `inventory_items` table linked to menu items. Track stock levels. Auto-disable menu items when stock hits zero. Low-stock alerts via push notification. Wastage logging.

### 12. No Table Management UI for Customers
Customers cannot see which tables are available. They book by time slot but cannot choose a specific table. No visual floor plan.

**Fix needed:** Add a table map view for customers showing available/occupied/reserved tables. Allow table selection during booking. Cafe owners can design their floor plan (drag-and-drop table placement).

### 13. No Split Bill UI
The database has `split_bills` and `orders.split_parent_id` but there is no UI for splitting bills. Customers cannot split an order by items or by amount.

**Fix needed:** Add "Split bill" button on customer order page. Support split-by-item and split-evenly. Generate separate payment links for each split.

### 14. No Tip/Gratuity Feature
No way for customers to add a tip when paying. This is a significant revenue opportunity for cafe staff and a differentiator.

**Fix needed:** Add tip option during payment flow (percentage presets: 5%, 10%, 15%, custom). Track tips per order. Include tips in staff performance metrics. Payout tips to staff (requires payment splitting).

### 15. No Customer Reviews/Ratings
Customers cannot rate menu items or leave reviews. No social proof on the Discover page or cafe profiles.

**Fix needed:** Add `reviews` table (customer_id, cafe_id, rating 1-5, text, created_at). Show average rating on Discover page and cafe profile. Allow cafe owners to respond to reviews. Flag inappropriate reviews.

### 16. No Email/SMS Notifications to Customers
Order confirmation, booking confirmation, and reward redemption only show in-app. No email receipt, no SMS confirmation. The `send-email` function exists but `RESEND_API_KEY` is not set.

**Fix needed:** Set up Resend API key. Send order confirmation email with invoice. Send booking confirmation email. Send reward redemption email. Add SMS via Twilio/MSG91 for Indian phone numbers.

### 17. No Data Export for Cafe Owners
Owners cannot export their data (orders, customers, menu, analytics) to CSV/Excel. Accountants need this. Business analysis needs this.

**Fix needed:** Add export buttons on Orders, Payments, Customers, and Analytics pages. Generate CSV with proper headers. Support date range selection for exports. Add scheduled daily/weekly email reports.

### 18. No API for Third-Party Integrations
No REST or GraphQL API for external tools (accounting software, delivery platforms, marketing tools). CafeBoost is a closed system.

**Fix needed:** Create a public API with API key authentication. Expose: orders, menu, bookings, customers (with consent), analytics. Rate limiting per API key. API documentation (OpenAPI/Swagger). Webhooks for external systems (order placed, payment received).

### 19. No Multi-Location Management
The "Roastery" plan promises up to 5 locations but there is no UI for managing multiple cafes. An owner with 2 cafes must log out and log back in.

**Fix needed:** Add cafe switcher in the owner dashboard. Show combined analytics across all cafes. Allow per-cafe settings overrides. Centralized menu management (share items across locations).

### 20. No Backup/Disaster Recovery
No automated database backups documented. No point-in-time recovery procedure. No failover plan.

**Fix needed:** Enable Supabase daily backups (Pro plan feature). Document restore procedure. Test restore quarterly. Add monitoring for backup success/failure.

### 21. No Performance Monitoring
No APM tool (no New Relic, Datadog, or Vercel Analytics). No visibility into page load times, API latency, or Core Web Vitals.

**Fix needed:** Add Vercel Analytics for Core Web Vitals. Add Sentry Performance for API latency tracking. Monitor Supabase query performance via `pg_stat_statements`. Set up alerts for slow queries (>500ms).

### 22. No Feature Flags
No way to enable/disable features per cafe or for a percentage of users. All features are all-or-nothing.

**Fix needed:** Integrate a feature flag system (GrowthBook, LaunchDarkly, or Supabase-based). Enable gradual rollouts. A/B test pricing pages, onboarding flows, and UI variations.

### 23. No Customer Segmentation / Targeting
Cafe owners cannot target specific customer segments (high-value, at-risk, new, lapsed). No "send offer to customers who haven't visited in 30 days" capability.

**Fix needed:** Build customer segments engine: last visit date, total spend, visit frequency, loyalty tier. Allow cafe owners to create custom segments. Trigger automated actions per segment (push notification, email, loyalty bonus).

### 24. No Audit Trail for Settings Changes
When a cafe owner changes pricing, toggles features, or modifies opening hours, there is no log of who changed what and when.

**Fix needed:** Add `settings_audit_log` table. Trigger on `cafes` UPDATE to log changed columns, old value, new value, changed_by. Show audit history in settings page.

### 25. No Automated Testing in CI
The CI pipeline runs lint, typecheck, and test, but the test suite is near-empty. No component tests, no integration tests, no E2E tests in CI.

**Fix needed:** Write tests for payment-critical paths. Add Playwright E2E tests for order lifecycle. Run E2E tests against staging in CI. Add test coverage threshold (minimum 60% for critical paths).

---

## PRIORITY MATRIX

### P0 — Must Fix Before Any Customer (Week 1-2)
1. Fix payment webhook triggers (online payment not marking as paid)
2. Fix refund flow (wire to Razorpay API)
3. Fix loyalty double-deduction
4. Fix push notifications
5. Add search/filters to Orders, Payments, Bookings pages
6. Fix Sentry configuration
7. Fix QR.tsx XSS
8. Add rate limiting to auth endpoints

### P1 — Must Fix Before Charging Money (Week 3-4)
1. Per-cafe payment routing (Razorpay Route or sub-merchants)
2. UI modernization (design system, micro-interactions, dark mode polish)
3. Realtime order updates (reduce polling, add optimistic UI)
4. Email notifications (order confirmation, booking confirmation)
5. Data export (CSV for orders, customers, analytics)
6. Remove false marketing promises from landing page
7. Add in-app help / onboarding guide
8. Legal compliance (ToS, privacy policy, cookie consent)

### P2 — Must Fix Before Scale (Month 2-3)
1. Analytics event tracking pipeline (foundation for ML/AI)
2. Customer reviews/ratings
3. Thermal printer integration
4. Inventory/stock management
5. Split bill UI
6. Tip/gratuity feature
7. Multi-language support
8. Offline support (IndexedDB caching)
9. Table management UI for customers
10. Automated testing (E2E in CI, payment path unit tests)

### P3 — Must Fix Before 100 Cafes (Month 4-6)
1. Multi-location management
2. Public API for integrations
3. Customer segmentation / targeting
4. Feature flags system
5. Performance monitoring (APM)
6. Backup/DR procedures
7. Settings audit trail
8. Scheduled email reports
9. Cross-cafe analytics for platform owner
10. Automated database backup monitoring

---

*Report generated by 6 parallel audit agents covering 100+ files across the entire codebase.*
*Owner observations and production-readiness roadmap added 2026-05-21.*
