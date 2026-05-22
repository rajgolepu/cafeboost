# CafeBoost Supabase Backend Audit Report
## Date: 2026-05-23 | Project: qeocxmqqhhvulfwvahdg (Mumbai)

---

## EXECUTIVE SUMMARY

Reviewed: 50 migration files, 8 edge functions, ~36 database tables, 50+ SECURITY DEFINER functions.
The codebase has been through several rounds of security hardening. Four CRITICAL exploits 
have been fixed in recent migrations. However, several remaining issues need attention.

**Risk Rating: MEDIUM** — Critical financial exploits are patched, but defense-in-depth gaps remain.

---

## 1. DATABASE SCHEMA — Tables, Indexing, Constraints

### 1.1 Table Count: 36 tables (not 33 as expected)

All 36 tables found with CREATE TABLE statements:
cafes, profiles, user_roles, cafe_staff_codes, cafe_staff, menu_items, customer_favorites,
cafe_invoice_sequences, orders, order_items, payment_attempts, split_bills, customer_visits,
customer_feedback, bookings, tables, loyalty_rewards, loyalty_memberships, loyalty_transactions,
reward_redemptions, referrals, staff_shifts, staff_breaks, cash_collections, cash_drawer_transactions,
staff_performance_snapshots, kds_devices, kds_pairing_attempts, security_audit_log, activity_logs,
notifications, push_subscriptions, subscription_plans, cafe_subscriptions, billing_events, platform_settings

### 1.2 Indexing — GOOD overall, one remaining gap

Existing indexes (50+ total):
- orders: cafe_id, customer_user_id, status, created_at, payment_status, razorpay_payment_id (partial), cafe_id+status composite ✓
- order_items: order_id, menu_item_id ✓
- All loyalty tables: cafe_id, customer_user_id indexes ✓
- Staff tables: cafe_id+user_id composite, shift_id, break_id ✓
- Cash tables: cafe_id, order_id, staff_id ✓
- Security audit: user_id, cafe_id (partial) ✓
- Notifications: cafe_id, owner_user_id ✓
- billing_events: cafe_id, subscription_id, created_at DESC, unique partial (razorpay_payment_id, event_type) ✓

**ISSUE [LOW]**: Missing index on `cafe_subscriptions.razorpay_subscription_id`. The subscription webhook 
queries `eq("razorpay_subscription_id", subId)` — sequential scan. Add:
```sql
CREATE INDEX idx_cafe_subscriptions_razorpay_sub_id ON cafe_subscriptions(razorpay_subscription_id);
```

### 1.3 Foreign Keys — GOOD
All tables properly reference parent tables (cafes, auth.users) with ON DELETE CASCADE or SET NULL as appropriate.

### 1.4 Constraints — GOOD
- CHECK constraints on enums (order_status, payment_status, app_role, etc.)
- UNIQUE constraints on cafe_subscriptions(cafe_id), subscription_plans(code)
- NOT NULL on critical fields
- DEFAULT values on most columns

---

## 2. RLS POLICIES — Security Assessment

### 2.1 Consolidated Policies (20260519201000) — GOOD
26 tables consolidated with single policy per operation, using `(SELECT auth.uid())` for InitPlan optimization.
Pattern: Owner/Staff/Customer separation with proper cafe_id scoping.

### 2.2 Tables NOT in Consolidation — INCONSISTENCY

These 10 tables retain original policies from domain migrations:

| Table | RLS | Policies | Issues |
|-------|-----|----------|--------|
| split_bills | ✓ | SELECT + INSERT (original names) | Not consolidated, may have duplicate policies |
| referrals | ✓ | SELECT, INSERT, UPDATE | No DELETE policy, not consolidated |
| activity_logs | ✓ | SELECT (owner only) | Not consolidated, but correctly scoped |
| kds_devices | ✓ | ALL (owner only) | Not consolidated |
| kds_pairing_attempts | ✓ | NONE (deny-all) | Correct — accessed only via SECURITY DEFINER |
| platform_settings | ✓ | ALL (super_admin only) | Correct |
| cafe_invoice_sequences | ✓ | NONE (deny-all) | Correct — accessed via trigger |
| staff_performance_snapshots | ✓ | NONE (deny-all) | See issue below |
| security_audit_log | ✓ | SELECT+INSERT (service_role) | Correct |

**ISSUE [MEDIUM]**: `staff_performance_snapshots` has RLS enabled but ZERO policies. The 
`record_staff_performance_snapshot` function is SECURITY DEFINER and bypasses RLS for writes, 
but NO ONE can read these records through the API (not even owners or the staff themselves). 
All reads must go through SECURITY DEFINER RPCs like `get_staff_performance`. This is technically 
secure but prevents any direct client queries and is inconsistent with the rest of the schema.

**ISSUE [LOW]**: `split_bills` and `referrals` tables were NOT included in the consolidation 
migration. They may still have multiple permissive policies from original migrations, causing 
the same performance warning pattern (multiple_permissive_policies) that the consolidation 
was meant to fix.

### 2.3 Tenant Isolation (cafe_id Scoping) — GOOD

The pattern is consistently:
- Customer access: `customer_user_id = (SELECT auth.uid())`
- Owner access: `EXISTS (SELECT 1 FROM cafes c WHERE c.id = X.cafe_id AND c.owner_user_id = (SELECT auth.uid()))`
- Staff access: `EXISTS (SELECT 1 FROM cafe_staff cs WHERE cs.cafe_id = X.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')`

**Fixed cross-tenant exploits:**
- record_payment_capture: NOW service_role only (was: any authenticated user)
- record_payment_refund: NOW cafe-scoped (was: global owner/manager role accepted)
- handle_new_user: NOW always assigns 'customer' (was: trusted client-supplied role including super_admin)
- Customer orders/bookings INSERT: NOW through RPCs only (was: direct table INSERT bypassing validation)

---

## 3. EDGE FUNCTIONS — Error Handling, Security, Input Validation

### 3.1 razorpay-webhook (HIGHEST RISK) — GOOD
- ✓ HMAC SHA-256 verification with timingSafeEqual
- ✓ Uses service_role key for DB operations
- ✓ Calls SECURITY DEFINER RPC (not direct UPDATE)
- ✓ Returns 500 on RPC failure (causes Razorpay retry, not silent data loss)
- ✓ Handles payment.captured, payment.failed, refund.processed, refund.created
- ✓ Logs payment_attempts for audit
- ✓ Does NOT treat payment.authorized as paid (correct)
- ISSUE [LOW]: Logs full error.message in catch block — could leak internal details to Razorpay

### 3.2 razorpay-create-order — GOOD
- ✓ Auth check (requires signed-in user)
- ✓ RLS-checked order ownership before creating Razorpay order
- ✓ Reuses existing razorpay_order_id if present (idempotent)
- ✓ Uses allowlisted CORS origins
- ISSUE [LOW]: Returns `order` object in response which may include sensitive fields

### 3.3 razorpay-verify — MINOR ISSUE
- ✓ HMAC signature verification with timingSafeEqual
- ✓ Uses service_role for DB operations
- ✓ Handles "already paid" edge case gracefully
- **ISSUE [MEDIUM]**: Passes `_paid_amount_paise: null` to `record_payment_capture`, which skips 
  the amount sanity check. While the HMAC prevents direct tampering, the verify endpoint 
  should validate the amount for defense-in-depth. A compromised Razorpay key could allow 
  amount manipulation without this check.

### 3.4 razorpay-refund — GOOD
- ✓ Auth check (signed-in user)
- ✓ Owner verification (checks cafe.owner_user_id)
- ✓ Validates razorpay_payment_id exists, not already refunded
- ✓ Amount parameter allows partial refunds
- ✓ Uses SECURITY DEFINER RPC for DB update

### 3.5 razorpay-create-subscription — MINOR ISSUES
- ✓ Auth check
- ✓ Owner verification
- ✓ Lazily creates Razorpay plan if missing
- ✓ Correctly does NOT set plan_id until webhook confirms activation
- **ISSUE [LOW]**: Uses `Access-Control-Allow-Origin: *` (CORS wildcard) while other payment 
  functions use an allowlist. Inconsistent.
- **ISSUE [LOW]**: `maybeSingle()` for cafe lookup means if an owner has multiple cafes, only 
  the first one is used. Should select explicitly or allow user to choose.

### 3.6 razorpay-subscription-webhook — GOOD
- ✓ HMAC verification with timingSafeEqual
- ✓ Handles all 6 subscription lifecycle events
- ✓ Correctly preserves 'paused' status on subscription.charged
- ✓ Idempotent billing_events upsert
- **ISSUE [LOW]**: Logs HMAC signature prefix (first 8 chars) on mismatch for debugging. While 
  this doesn't leak the secret, it leaks part of the expected hash which could marginally aid 
  brute-force attempts. Consider removing sig_expected_prefix from logs.

### 3.7 send-email — GOOD but needs hardening
- ✓ Auth check (signed-in user)
- ✓ escapeHtml() for XSS prevention in HTML templates
- ✓ Input validation (kind, to required)
- ✓ CORS wildcard (acceptable for internal use)
- **ISSUE [MEDIUM]**: No rate limiting. An authenticated user can call this function repeatedly 
  to send unlimited emails to any address. The auth model description says "self-restricts" but 
  the actual code only checks if the user is signed in — it does NOT verify the caller has any 
  relationship to the order_id/booking_id in the data payload. Any signed-in user can send 
  order_confirmation emails to arbitrary addresses.
- **ISSUE [LOW]**: `body.subject` from the request overrides the template subject for 'generic' kind. 
  This is by design but could be abused for phishing if combined with the rate limiting issue.

### 3.8 send-push — GOOD
- ✓ Two auth paths: internal (_internal flag + service role key) or user auth
- ✓ Internal callers must pass `Authorization: Bearer {SR_KEY}` OR `X-Push-Secret` header
- ✓ User callers restricted: cafe owners for their cafe, users for themselves
- ✓ Cleans up stale subscriptions (404/410 responses)
- **ISSUE [LOW]**: `_internal: true` in the request body is not sufficient for auth — it also 
  requires the service_role key in the header. This is correctly implemented.

---

## 4. MIGRATION FILES — Issues

### 4.1 Critical Fixes Applied (in chronological order):

| Migration | Issue Fixed | Severity |
|-----------|------------|----------|
| 20260517000001 | cafes_safe view, merge_guest_into_user, join_staff_with_code | HIGH |
| 20260519170000 | record_payment_capture exploit (any auth user could mark order paid) | CRITICAL |
| 20260519172000 | billing_events idempotency for webhook retries | MEDIUM |
| 20260519173000 | can_accept_orders fail-closed (no subscription = no orders) | HIGH |
| 20260519190000 | View security_invoker, RLS on audit_log + kds_pairing, broken function cleanup | HIGH |
| 20260519201000 | RLS policy consolidation (246 warnings → clean set) | MEDIUM |
| 20260520000000 | cafes table public read (exposed razorpay_key_secret), role escalation, cross-tenant refund, direct INSERT bypass | CRITICAL |
| 20260521000000 | Refund flow broken for service_role, loyalty double-deduction | CRITICAL |
| 20260522000000 | Ops board missing online orders, DROP POLICY wrong name (silent failure) | HIGH |

### 4.2 Migration Order Issues

**ISSUE [LOW]**: The consolidation migration (20260519201000) creates policies that are 
immediately modified by later migrations (20260520000000 drops "Public read onboarded cafes"). 
While this works due to timestamp ordering, it means the consolidation migration is partially 
obsolete. Not harmful but creates confusion about the "canonical" policy state.

### 4.3 Dead GRANT Statements

**ISSUE [LOW]**: Grants migration (20260516000013) still has GRANTs for functions later 
dropped by 20260519190000:
- apply_referral_code, complete_referral, generate_referral_code, get_or_create_referral_code
- generate_table_qr_code, record_staff_performance_snapshot, get_staff_leaderboard
- get_operational_analytics, get_financial_analytics, get_customer_analytics, etc.

These are harmless (GRANT on non-existent function is silently ignored) but should be cleaned up.

### 4.4 Silent DROP POLICY Failure Pattern

**FIXED in 20260522000000**: Migration 20260520000000 tried to DROP POLICY "Customer place orders" 
but the actual name was "orders_customer_insert". DROP POLICY IF EXISTS silently does nothing 
when the name doesn't match. This left the customer INSERT policy active, bypassing the 
intended RPC-only access pattern. The fix migration correctly drops by the right name.

---

## 5. DATABASE FUNCTIONS/RPCs — Performance & Security

### 5.1 SECURITY DEFINER Count: 50+ functions

This is a large attack surface. Each SECURITY DEFINER function runs as the database owner 
and bypasses RLS. Any bug in these functions is a potential privilege escalation.

### 5.2 Auth Check Pattern — MOSTLY GOOD

Most RPCs follow this pattern:
```sql
_u UUID := (SELECT auth.uid());
IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
IF NOT (public.is_cafe_owner(_u, _cafe_id) OR ...) THEN RAISE EXCEPTION 'Not authorised'; END IF;
```

**ISSUE [MEDIUM]**: `get_order_timer_status` only checks `auth.uid() IS NULL` but does NOT 
verify the caller has access to that specific order. Any authenticated user who knows an 
order UUID can query its timer status, leaking order existence and timing data. Should add:
```sql
IF NOT (public.owns_order(_u, _order_id) OR public.is_active_cafe_staff(_u, _o.cafe_id)) THEN
  RAISE EXCEPTION 'Not authorised';
END IF;
```

### 5.3 Financial Functions — PROPERLY LOCKED DOWN

- `record_payment_capture`: service_role ONLY (REVOKE from authenticated + internal auth check)
- `record_payment_refund`: service_role bypass + authenticated with cafe-scoped auth check
- `finalize_order_refund`: authenticated with owner/manager check
- All use `FOR UPDATE` to prevent race conditions

### 5.4 Loyalty Functions — GOOD (after fixes)

- `credit_loyalty_on_paid`: Trigger fires on payment_status change, handles both credit and reversal
- No inline loyalty logic in RPCs (removed to prevent double-counting)
- Uses `GREATEST(0, loyalty_points - _points)` to prevent negative balances

### 5.5 is_super_admin — INFORMATION DISCLOSURE

**ISSUE [LOW]**: `is_super_admin(UUID)` is granted to both `authenticated` and `anon`. 
Any user (including anonymous) can probe whether any UUID is a super_admin by calling:
```
POST /rest/v1/rpc/is_super_admin { "_user_id": "target-uuid" }
```
This leaks admin identities. Consider restricting to authenticated users only, or better, 
only to super_admins themselves.

### 5.6 can_accept_orders — INFORMATION DISCLOSURE

**ISSUE [LOW]**: Granted to `anon`. Any anonymous user can check if a cafe is accepting orders, 
which indirectly reveals subscription status (trialing/active/past_due/cancelled). Consider 
restricting to authenticated users.

---

## 6. REALTIME SUBSCRIPTIONS

Tables in `supabase_realtime` publication (13 tables):
orders, bookings, loyalty_memberships, loyalty_transactions, activity_logs, notifications, 
menu_items, tables, cafe_staff, staff_shifts, staff_breaks, kds_devices, payment_attempts

**ISSUE [LOW]**: Missing from realtime publication:
- `cafe_subscriptions` — subscription status changes won't push to clients in real-time
- `cash_drawer_transactions` — cash drawer updates won't push in real-time
- `order_items` — individual item changes won't push in real-time

The `cafe_subscriptions` omission is most significant — the billing page won't auto-update 
when a subscription activates/pauses/cancels without a page refresh.

**ISSUE [LOW]**: The realtime migration uses `EXCEPTION WHEN OTHERS` to silently catch all 
errors. This masks real failures (e.g., table doesn't exist). Should catch only 
`duplicate_object` or check `IF NOT EXISTS` patterns.

---

## 7. SQL INJECTION ASSESSMENT

### 7.1 Database Functions — NO SQL INJECTION FOUND

All user inputs flow through parameterized queries or typed function parameters. Key patterns checked:
- `list_cafes_for_admin`: Uses `ILIKE '%' || _search || '%'` — safe because _search is a typed 
  TEXT parameter bound at the SQL layer, not string-concatenated into dynamic SQL.
- `kds_pair_device`: Uses `upper(trim(_code))` comparisons — safe.
- No `EXECUTE format()` with user input found in any function.
- The consolidation migration's policy drop loop uses `format('DROP POLICY IF EXISTS %I ON public.%I', ...)` 
  with `%I` (identifier quoting) — safe.

### 7.2 Edge Functions — NO SQL INJECTION FOUND

All DB interactions use Supabase client library (parameterized) or RPC calls. No raw SQL 
string concatenation in any edge function.

### 7.3 Dynamic SQL in Migrations — SAFE

The only `EXECUTE format()` usage is in the consolidation migration's policy drop loop, which 
uses `%I` for proper identifier quoting and only references internal table names from a 
hardcoded array — not user input.

---

## 8. TENANT ISOLATION (cafe_id Scoping)

### 8.1 RLS-Level Isolation — GOOD (after fixes)

Every table with cafe_id uses EXISTS subqueries to verify the caller's relationship to the cafe.
Pattern is consistent across all consolidated tables.

### 8.2 RPC-Level Isolation — GOOD (after fixes)

SECURITY DEFINER functions verify cafe ownership/staff membership before executing.
The cross-tenant refund exploit (global has_role check) has been fixed to use 
cafe-scoped has_cafe_staff_role.

### 8.3 Edge Function Isolation — GOOD

All edge functions verify the caller's relationship to the specific cafe/order before 
performing operations.

---

## 9. ADDITIONAL FINDINGS

### 9.1 Push Notification Trigger Timing Issue

**ISSUE [MEDIUM]**: `trg_push_new_order` has `WHEN (NEW.payment_method IS NOT NULL)`. 
Online UPI orders have payment_method=NULL until the Razorpay webhook fires. This means:
- Cash orders: Push notification fires immediately on INSERT ✓
- Online orders: NO push notification on placement ✗

The push notification only fires after the webhook sets payment_method, which could be 
seconds to minutes later. This was the same issue fixed for the ops board in 20260522000000. 
Consider removing the WHEN clause or changing to fire on payment_status='paid' update.

### 9.2 Error Message Leakage

**ISSUE [LOW]**: Several edge functions return raw error messages to the client:
- razorpay-webhook: Returns `(e as Error).message` to Razorpay (500 response)
- razorpay-verify: Returns error message to client
- send-email: Returns error message to client

While these help debugging, they could leak internal details (table names, column names, 
function names) to attackers. Consider returning generic messages to clients and logging 
details server-side only.

### 9.3 CORS Inconsistency

| Function | CORS Policy |
|----------|------------|
| razorpay-create-order | Allowlisted origins ✓ |
| razorpay-verify | Allowlisted origins ✓ |
| razorpay-refund | Allowlisted origins ✓ |
| razorpay-webhook | No CORS (server-to-server) ✓ |
| razorpay-create-subscription | Wildcard (*) ⚠ |
| razorpay-subscription-webhook | No CORS (server-to-server) ✓ |
| send-email | Wildcard (*) ⚠ |
| send-push | Wildcard (*) ⚠ |

The webhook functions correctly don't need CORS. The user-facing functions should all 
use the same allowlist for consistency.

### 9.4 Subscription Webhook HMAC Diagnostic Logging

**ISSUE [LOW]**: `razorpay-subscription-webhook` logs `sig_received_prefix` and 
`sig_expected_prefix` (first 8 hex chars = 4 bytes) on HMAC mismatch. While this doesn't 
leak the webhook secret, it provides partial hash output which could marginally assist 
timing or brute-force attacks in theory. Recommend removing or reducing to length-only logging.

---

## SUMMARY OF ALL ISSUES BY SEVERITY

### CRITICAL (0 remaining — all fixed)
All critical financial exploits have been patched:
- ✅ record_payment_capture locked to service_role
- ✅ handle_new_user no longer trusts client-supplied role
- ✅ Cross-tenant refund exploit fixed
- ✅ Direct INSERT bypass fixed
- ✅ Refund service_role auth fixed
- ✅ Loyalty double-deduction fixed

### HIGH (0)

### MEDIUM (4)
1. razorpay-verify passes null amount — skips amount validation (defense-in-depth)
2. send-email: No rate limiting + no authorization check on email recipients
3. get_order_timer_status: Missing cafe_id scoping — any auth user can probe order existence
4. Push notification trigger WHEN clause excludes online orders at placement time

### LOW (11)
1. Missing index on cafe_subscriptions.razorpay_subscription_id
2. staff_performance_snapshots: RLS enabled but zero policies (deny-all)
3. split_bills and referrals tables not in RLS consolidation
4. is_super_admin(UUID) granted to anon — leaks admin identities
5. can_accept_orders(UUID) granted to anon — leaks subscription status
6. Razorpay subscription webhook logs HMAC signature prefix
7. Wildcard CORS on 3 edge functions (inconsistent with others)
8. Dead GRANT statements for dropped functions
9. realtime publication missing cafe_subscriptions table
10. Error messages may leak internal details to clients
11. Consolidation migration creates policies immediately modified by later migration

---

## FILES REVIEWED

50 migration files in /home/ubuntu/cafeboost/supabase/migrations/
8 edge functions in /home/ubuntu/cafeboost/supabase/functions/
No files created or modified (audit-only).
