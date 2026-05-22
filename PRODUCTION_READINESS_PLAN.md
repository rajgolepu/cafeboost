# CafeBoost — Production Readiness Master Plan
## Date: 2026-05-23 | Goal: Transform from pilot to sell-ready SaaS

---

## EXECUTIVE SUMMARY

Full audit completed across frontend (161 files, 16.5K lines), backend (33 tables, 8 edge functions, 20 migrations), and infrastructure (Vercel, Supabase, GitHub Actions).

**Total Issues Found: 150+**
- Critical: 5
- High: 25
- Medium: 45
- Low: 75+

The codebase has good bones — architecture is solid, security has been hardened (4 critical financial exploits already patched). But it needs polish across type safety, error handling, testing, SEO, performance, and UX consistency to be sell-ready.

---

## PHASE 1: CRITICAL FIXES (Week 1) — "Stop the bleeding"
These are must-fix before any real customer touches the product.

### 1.1 Security: Content-Security-Policy Header [CRITICAL]
- No CSP anywhere (not in vite.config, not in vercel.json)
- XSS attacks are unmitigated
- **Fix:** Add CSP to vercel.json headers
- **Kiro task:** Yes

### 1.2 Security: Sentry PII Filtering [CRITICAL]
- No `beforeSend` filter — emails, tokens, phone numbers leak to Sentry
- GDPR compliance risk
- **Fix:** Add PII scrubbing in Sentry init
- **Kiro task:** Yes

### 1.3 Bug: Cart Crash on Expired Session [CRITICAL]
- `src/lib/cartContext.tsx` line 79: `user!.id` crashes if session expires during checkout
- **Fix:** Add null check, redirect to auth if user is null
- **Kiro task:** Yes

### 1.4 Bug: Auth Infinite Loading State [CRITICAL]
- `src/hooks/useAuth.tsx` line 102: Missing `.catch()` on profile fetch
- If Supabase is down, app shows loading spinner forever
- **Fix:** Add error handling + timeout
- **Kiro task:** Yes

### 1.5 Bug: Duplicate Service Workers [CRITICAL]
- Both `/public/sw.js` (manual) AND VitePWA's sw.js exist
- Push events fire twice
- **Fix:** Remove manual `/public/sw.js`, use VitePWA only
- **Kiro task:** Yes

### 1.6 Password Validation Inconsistency [HIGH]
- OwnerAuth: min 8 chars, but HTML says minLength=6
- ResetPassword: min 6 chars
- Customer Auth: min 8 chars
- **Fix:** Standardize to 8 chars minimum everywhere
- **Kiro task:** Yes

---

## PHASE 2: TYPE SAFETY & CODE QUALITY (Week 1-2) — "Make it solid"

### 2.1 Orders.tsx Complete Rewrite [HIGH]
- File-level `eslint-disable @typescript-eslint/no-explicit-any`
- 11 `any` types, `Record<string, unknown>` for order data
- Unsafe realtime payload handling
- **Fix:** Define proper Order/OrderItem types, type all callbacks
- **Kiro task:** Yes (spec-driven, multi-file)

### 2.2 Fix All `as unknown as` Casts [HIGH]
- 11 unsafe double casts across cartContext, Menu, Bookings, useStaffOrders, useOwnerOrders, FloatingCart
- **Fix:** Align types between services and components
- **Kiro task:** Yes

### 2.3 Remove Console Statements [MEDIUM]
- 44 `console.error`/`console.log` in production code
- Replace with Sentry `captureException` or structured logging
- **Fix:** Bulk replace across 23 files
- **Kiro task:** Yes

### 2.4 Remove Dead Code [LOW]
- `waitlistService.ts` (277 lines) — never imported
- Unused `MotionContainer` imports in Home.tsx, Menu.tsx
- **Fix:** Delete dead code
- **Kiro task:** No (simple deletion)

### 2.5 Fix ESLint Suppressions [MEDIUM]
- 6 files with eslint-disable hiding real bugs
- **Fix:** Fix underlying issues, remove suppressions
- **Kiro task:** Yes

---

## PHASE 3: BACKEND HARDENING (Week 2) — "Bulletproof the data layer"

### 3.1 Razorpay Amount Validation [MEDIUM]
- `razorpay-verify` passes `_paid_amount_paise: null` — skips amount check
- **Fix:** Pass actual amount for server-side verification
- **Kiro task:** Yes

### 3.2 Email Function Rate Limiting [MEDIUM]
- `send-email` has no rate limiting, no recipient authorization
- Any signed-in user can spam arbitrary addresses
- **Fix:** Add rate limiting + recipient whitelist
- **Kiro task:** Yes

### 3.3 Order Timer Scoping [MEDIUM]
- `get_order_timer_status` missing cafe_id — any user can probe any order
- **Fix:** Add cafe_id parameter and validation
- **Kiro task:** Yes

### 3.4 Push Notification Trigger Fix [MEDIUM]
- Trigger excludes online UPI orders at placement
- **Fix:** Update WHEN condition
- **Kiro task:** No (SQL fix)

### 3.5 Missing Database Index [LOW]
- `cafe_subscriptions.razorpay_subscription_id` — sequential scan on webhook
- **Fix:** Add index
- **Kiro task:** No (SQL migration)

### 3.6 RLS Policy Gaps [LOW]
- `staff_performance_snapshots` — RLS enabled but zero policies (deny-all)
- `split_bills` and `referrals` — inconsistent policy patterns
- **Fix:** Add proper policies
- **Kiro task:** Yes

### 3.7 Function Grants Cleanup [LOW]
- `is_super_admin` and `can_accept_orders` granted to `anon` — info disclosure
- Dead GRANT statements for dropped functions
- **Fix:** Revoke anon grants, clean dead grants
- **Kiro task:** No (SQL migration)

### 3.8 Edge Function CORS Standardization [LOW]
- 3 of 8 functions use wildcard CORS, others use allowlist
- **Fix:** Standardize to allowlist pattern
- **Kiro task:** Yes

### 3.9 Realtime Publication Gap [LOW]
- `cafe_subscriptions` missing from realtime publication
- **Fix:** Add to publication
- **Kiro task:** No (SQL)

---

## PHASE 4: TESTING (Week 2-3) — "Prove it works"

### 4.1 Component Unit Tests [HIGH]
- ZERO component/page tests exist
- Need tests for:
  - Auth flows (login, signup, password reset)
  - Cart operations (add, remove, quantity change)
  - Order placement flow
  - Menu browsing and filtering
  - Owner dashboard metrics
  - Staff management
  - Payment flow
- **Fix:** Write tests for 15-20 critical components
- **Kiro task:** Yes (spec-driven test generation)

### 4.2 Coverage Thresholds [HIGH]
- No minimum coverage enforced
- **Fix:** Set 60% threshold initially, increase over time
- **Kiro task:** No (config change)

### 4.3 Fix Skipped Payment Test [HIGH]
- `payment.captured` webhook test is skipped
- This is the most critical payment event
- **Fix:** Implement proper mock for Razorpay signature
- **Kiro task:** Yes

### 4.4 E2E Test Expansion [MEDIUM]
- Only 2 Playwright tests exist (smoke + order lifecycle)
- Need: auth flow, menu browsing, booking flow, loyalty redemption
- **Fix:** Write 5-8 more E2E tests
- **Kiro task:** Yes

---

## PHASE 5: UX & POLISH (Week 3) — "Make it delightful"

### 5.1 Loading State Consistency [HIGH]
- Some pages use Loader2 spinners, some skeletons, some return null
- RequireAccount shows blank white screen during loading
- **Fix:** Unified loading pattern (Skeleton for pages, Spinner for actions)
- **Kiro task:** Yes

### 5.2 Route-Level Error Boundaries [HIGH]
- Only top-level ErrorBoundary exists
- One crash takes down entire app section
- **Fix:** Add boundaries for Owner, Customer, Staff, Admin sections
- **Kiro task:** Yes

### 5.3 Mobile Navigation [HIGH]
- Landing page nav is `hidden md:flex` — no hamburger menu on mobile
- **Fix:** Add responsive mobile nav
- **Kiro task:** Yes

### 5.4 Accessibility Fixes [MEDIUM]
- Missing `aria-pressed` on toggle buttons
- Cards with `onClick` lack `role="button"` and keyboard handlers
- Raw `<textarea>` instead of shadcn `<Textarea>` in Orders
- **Fix:** Add proper ARIA attributes and keyboard support
- **Kiro task:** Yes

### 5.5 Currency Formatting Unification [MEDIUM]
- 3 different currency formatting approaches (currency.ts, Dashboard.tsx, PaymentDialog.tsx)
- PaymentDialog hardcodes ₹ symbol
- **Fix:** Use single `fmtMoney` utility everywhere, support multi-currency
- **Kiro task:** Yes

### 5.6 Global Window Pollution [LOW]
- FloatingCart sets `window.__showCartFloating` as side effect
- **Fix:** Use React context or event system
- **Kiro task:** Yes

---

## PHASE 6: SEO & MARKETING (Week 3-4) — "Be discoverable"

### 6.1 Social Sharing Images [CRITICAL]
- No og:image or twitter:image — social sharing shows nothing
- **Fix:** Create branded OG image, add to index.html and vercel.json
- **Kiro task:** No (design task)

### 6.2 Structured Data [HIGH]
- No JSON-LD schema for local business/restaurant
- **Fix:** Add schema.org markup for cafes
- **Kiro task:** Yes

### 6.3 Sitemap [HIGH]
- No sitemap.xml
- **Fix:** Generate sitemap for /discover, /cafe/:slug pages
- **Kiro task:** Yes

### 6.4 Canonical URLs [HIGH]
- No canonical URL anywhere
- **Fix:** Add to index.html and dynamic per-page
- **Kiro task:** Yes

### 6.5 HashRouter SEO Limitation [STRUCTURAL]
- HashRouter (#) prevents proper SEO for individual pages
- Search engines can't index #/cafe/slug
- **Fix:** Migrate to BrowserRouter (requires Vercel SPA routing, which is already configured)
- **Kiro task:** Yes (major refactor, spec-driven)

### 6.6 Per-Page Meta Tags [MEDIUM]
- Pages set title but not meta description or OG tags
- Sharing any page shows root OG data
- **Fix:** Add react-helmet or similar for per-page meta
- **Kiro task:** Yes

---

## PHASE 7: PERFORMANCE (Week 4) — "Make it fast"

### 7.1 Static Asset Caching [HIGH]
- No Cache-Control headers for fingerprinted assets on Vercel
- **Fix:** Add immutable cache headers in vercel.json
- **Kiro task:** No (config change)

### 7.2 Chunk Size Optimization [MEDIUM]
- QrScannerDialog: 414KB (includes zxing library)
- vendor-charts: 406KB (recharts)
- **Fix:** Lazy load QR scanner, consider lighter chart library
- **Kiro task:** Yes

### 7.3 Optimistic UI Updates [MEDIUM]
- No optimistic updates — all operations wait for server round-trip
- Cart, orders, bookings should update instantly
- **Fix:** Add optimistic updates for key user flows
- **Kiro task:** Yes

### 7.4 Realtime Fallback [MEDIUM]
- Only Orders page has refetchInterval (15s)
- Dashboard, KDS rely solely on realtime subscriptions
- **Fix:** Add polling fallback for critical pages
- **Kiro task:** Yes

### 7.5 Dependency Updates [MEDIUM]
- 5 npm audit vulnerabilities (ws, esbuild, brace-expansion)
- jsdom pinned at old version
- **Fix:** npm audit fix, update jsdom
- **Kiro task:** No (terminal commands)

---

## PHASE 8: PRODUCTION INFRASTRUCTURE (Week 4) — "Ship it"

### 8.1 Version Management [HIGH]
- Version stuck at 0.0.0
- **Fix:** Set real semver (1.0.0), add version to app footer
- **Kiro task:** No (config change)

### 8.2 PWA Manifest Cleanup [HIGH]
- Duplicate manifest.json (static) and manifest.webmanifest (VitePWA)
- index.html links to wrong one
- **Fix:** Remove static manifest.json, update index.html link
- **Kiro task:** Yes

### 8.3 Environment Variable Validation [MEDIUM]
- No runtime validation beyond Supabase URL/key
- Missing vars only surface at use-time
- **Fix:** Add startup validation for all required env vars
- **Kiro task:** Yes

### 8.4 .env.example Completeness [MEDIUM]
- Missing VITE_VAPID_PUBLIC_KEY, VITE_PUBLIC_SITE_URL
- **Fix:** Add all required vars with descriptions
- **Kiro task:** No (file edit)

### 8.5 Sentry Configuration [MEDIUM]
- No denyUrls/allowUrls — captures browser extension noise
- **Fix:** Add URL filters
- **Kiro task:** Yes

### 8.6 Mixed Line Endings [LOW]
- Some files have CRLF (Windows), others LF (Unix)
- **Fix:** Normalize to LF, add .gitattributes
- **Kiro task:** No (git config)

---

## EXECUTION STRATEGY

### Tool Allocation:
- **Kiro CLI:** Complex multi-file refactors, spec-driven features, test generation
- **Hermes (me):** Orchestration, git/deploy, SQL migrations, config changes, simple fixes
- **GitHub Actions:** CI/CD validation after each PR

### Branch Strategy:
- All work on `develop` branch
- PR to `develop` for each phase
- Final merge to `main` for production deploy

### Order of Execution:
1. Phase 1 (Critical Fixes) — 6 items, ~1-2 days
2. Phase 2 (Type Safety) — 5 items, ~2-3 days
3. Phase 3 (Backend) — 9 items, ~2-3 days
4. Phase 4 (Testing) — 4 items, ~3-4 days
5. Phase 5 (UX Polish) — 6 items, ~2-3 days
6. Phase 6 (SEO) — 6 items, ~2-3 days
7. Phase 7 (Performance) — 5 items, ~1-2 days
8. Phase 8 (Infrastructure) — 6 items, ~1-2 days

**Total Estimate: 3-4 weeks for production-ready SaaS**

### Parallel Work Opportunities:
- Kiro handles frontend refactors while Hermes handles SQL migrations
- Multiple Kiro tasks can run in parallel (different files)
- Testing can happen alongside UX polish

---

## WHAT WE NEED FROM YOU (Raj):

1. **og:image design** — Need a branded social sharing image (1200x630px)
2. **Decision: HashRouter → BrowserRouter?** — This is a structural change that improves SEO but requires careful migration
3. **Decision: Pricing page content** — The landing page has pricing section placeholders
4. **Decision: Multi-currency support?** — Currently hardcoded to INR (₹)
5. **Supabase Edge Function secrets** — We may need to add rate limiting config
6. **Sentry DSN** — Confirm the DSN is set in Vercel production env

---

## FILES CREATED:
- `/home/ubuntu/cafeboost/PRODUCTION_READINESS_PLAN.md` — This plan
- `/home/ubuntu/cafeboost/AUDIT_REPORT.md` — Detailed backend audit (432 lines)
