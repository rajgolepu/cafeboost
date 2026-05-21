# CafeBoost Database Architecture

## 1. Domain Map

| Table | Domain | Dependencies | Notes |
|---|---|---|---|
| `cafes` | `baseline` | none | Core multi-tenant root table. Contains sensitive credentials (use `cafes_safe`). |
| `profiles` | `baseline` | `cafes` | Extended user profile data. `id` matches `user_id`. |
| `user_roles` | `baseline` | none | Global application roles. |
| `cafe_staff_codes` | `cafe` | `cafes` | Invite codes for cafe staff. |
| `cafe_staff` | `cafe` | `cafes` | Maps users to cafe roles (manager, chef, etc.). |
| `menu_items` | `menu` | `cafes` | Catalog of orderable items. |
| `customer_favorites` | `menu` | `cafes`, `menu_items` | Stores customer favorite menu items. |
| `orders` | `ordering` | `cafes` | Core order entity. |
| `order_items` | `ordering` | `orders`, `menu_items` | Line items for orders. |
| `payment_attempts` | `ordering` | `orders`, `cafes` | Webhook event logs. |
| `split_bills` | `ordering` | `orders` | Sub-order mapping for shared bills. |
| `customer_visits` | `ordering` | `cafes` | Stores UUID-based visit logs to avoid duplicate analytic counts. |
| `cafe_invoice_sequences` | `ordering` | `cafes` | Prevents race condition during invoice generation. |
| `bookings` | `booking` | `cafes` | Table and slot reservations. |
| `tables` | `booking` | `cafes`, `orders`, `bookings` | Physical/virtual table configuration and status. |
| `loyalty_rewards` | `loyalty` | `cafes` | Configured loyalty rewards. |
| `loyalty_memberships` | `loyalty` | `cafes` | Customer points and membership level. |
| `loyalty_transactions` | `loyalty` | `loyalty_memberships` | Point history. |
| `reward_redemptions` | `loyalty` | `loyalty_rewards` | Logs of claimed rewards. |
| `referrals` | `loyalty` | `cafes` | Referral code usage mapping. |
| `staff_shifts` | `staff` | `cafes` | Time tracking shifts. |
| `staff_breaks` | `staff` | `staff_shifts` | Shift interruptions. |
| `cash_collections` | `staff` | `cafes`, `orders` | Cash collected against specific orders. |
| `cash_drawer_transactions` | `staff` | `cafes` | Cash register adjustments. |
| `staff_performance_snapshots` | `staff` | `cafes` | Daily materialization of staff stats. |
| `kds_devices` | `kds` | `cafes` | Registered tablet devices. |
| `kds_pairing_attempts` | `kds` | `cafes` | Failed login attempts from tablets. |
| `mv_cafe_daily_stats` | `analytics` | multiple | Materialized view of aggregated metrics. |
| `activity_logs` | `notifications` | `cafes` | Cafe-scoped activity history. |
| `notifications` | `notifications` | `cafes` | In-app alerts for staff/owners. |
| `security_audit_log` | `security` | `cafes` | Strict-insert audit trail. |
| `subscription_plans` | `subscriptions` | none | Platform subscription tiers (Starter, Growth, Roastery). |
| `cafe_subscriptions` | `subscriptions` | `cafes`, `subscription_plans` | Per-cafe subscription state (trialing/active/past_due/cancelled/paused). |
| `billing_events` | `subscriptions` | `cafes`, `cafe_subscriptions` | Append-only billing audit trail. |
| `platform_settings` | `subscriptions` | none | Key-value platform config (trial days, grace period, support email). |
| `push_subscriptions` | `notifications` | `cafes` | Customer/staff push notification endpoints. |
| `customer_feedback` | `ordering` | `cafes`, `orders` | Customer feedback on orders. |
| `cafes_safe` (VIEW) | `baseline` | `cafes` | Public-safe projection of cafes (excludes `razorpay_key_secret`, `kds_pin_hash`). Used for all customer/anon reads. |

## 2. Authorization Model

CafeBoost uses a thick-database model, enforcing security at the PostgreSQL Row-Level Security (RLS) layer.

*   **Superuser/Service Role:** Full access (used by background jobs/webhooks).
*   **Public (anon):** Highly restricted. Can invoke specific `SECURITY INVOKER` or `DEFINER` functions (like `check_slot_availability` or KDS API routes using internal token checks).
*   **Authenticated:**
    *   **Customer:** Operates primarily on their `auth.uid()`. Can read their own orders, bookings, loyalty profiles, and favorites.
    *   **Staff:** Uses `is_active_cafe_staff` or `can_user_act_on` helper functions. Can read cafe-wide data and execute workflow functions.
    *   **Owner:** Evaluated via `is_cafe_owner`. Full read/write access to their tenant (`cafe_id`).

### RLS Helper Functions
Foundational helper functions (e.g., `is_cafe_owner`) must be defined as `SECURITY DEFINER` and granted to `anon` AND `authenticated`. PostgreSQL evaluates RLS policies for all connections; failing to grant these functions to `anon` results in policy execution errors instead of soft rejections.

### Key Security Patterns (Added 2026-05-20)

**`cafes_safe` view pattern:** The `cafes` table has `anon` access revoked. All customer/public reads must go through the `cafes_safe` view which excludes secret columns (`razorpay_key_secret`, `kds_pin_hash`). Owner reads still use the base table via owner RLS.

**`become_cafe_owner()` pattern:** The `handle_new_user` trigger always assigns `'customer'` role. Owner promotion requires calling `become_cafe_owner()` RPC after a cafe row exists. Never pass `role` in signup metadata.

**Direct INSERT blocking:** Orders and bookings INSERT is blocked by RLS for customers. Must use `place_order_and_update_loyalty()` for orders and `create_booking_atomic()` for bookings.

## 3. Function Category Taxonomy & Security

*   **Trigger Functions:** Never granted `EXECUTE` privileges. They run natively under `postgres` (or the definer). Examples: `set_updated_at`, `handle_new_user`.
*   **RPCs (Business Logic):** Defined as `SECURITY DEFINER SET search_path = public`. Examples: `place_order_and_update_loyalty`, `advance_order_workflow`. Must implement manual user authorization checks (`IF auth.uid() IS NULL THEN RAISE...`) at the top of the body.
*   **KDS RPCs:** Granted to `anon`. KDS Tablets use their own `device_token` auth instead of Supabase session auth.

## 4. Known Limitations & Technical Debt

*   **Invoice Number Race Conditions:** Resolved in ordering domain via `cafe_invoice_sequences` table.
*   **Customer ID Type Mismatch:** Resolved in ordering domain. `customer_visits.customer_id` is now strongly typed as `UUID`.
*   **Analytics Constraints:** The functions `get_owner_analytics` and `get_payments_dashboard` do not currently paginate. These may face performance degradation at extremely high scale.
*   **Overloaded Functions:** The PostgREST API only exposes the 9-parameter version of `place_order_and_update_loyalty`. Default parameters are preferred.
*   **Security Fixes (2026-05-20):** Four critical exploits patched in `20260520000000_critical_security_fixes.sql`: cafes table locked down, role escalation prevented, cross-tenant refund fixed, direct INSERT blocked on orders/bookings.
*   **Missing Indexes:** `orders(created_at)`, `orders(payment_status)`, `orders(razorpay_payment_id)` need indexes for analytics and webhook performance.
*   **N+1 Queries:** `get_staff_performance()` and `get_live_ops_board()` have correlated subqueries per staff member.
*   **Refund Flow Broken:** `record_payment_refund` rejects service_role callers. Owner UI never calls Razorpay API.

## 5. Privilege Manifest

The system uses a declarative privilege manifest file (`00000000000099_grants/01_privilege_manifest.sql`). This explicitly manages access grants for every function in the schema, overriding any prior `GRANT` statements. Do not modify grants outside of this manifest.
