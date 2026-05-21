# AI Agent Schema Guide

## Domain Structure
The schema is strictly domain-driven. If you need to find or modify a table, locate its domain folder in `supabase/migrations/`:
- `00_baseline` (core types, cafes, profiles, roles)
- `01_identity` (auth triggers, guest merge)
- `02_cafe` (staff assignments, invites)
- `03_menu` (menu items, favorites)
- `04_ordering` (orders, payments, splits, visits)
- `05_booking` (bookings, tables)
- `06_loyalty` (rewards, points, referrals)
- `07_staff` (shifts, breaks, cash drawer, performance)
- `08_kds` (tablets, pairing)
- `09_analytics` (materialized views)
- `10_notifications` (alerts, logs)
- `11_security` (audit logs)
- `99_grants` (privilege manifest)
- `100_realtime_and_cron` (subscriptions, schedules)

## Absolute Rules for AI Agents
1. **Never modify existing migrations:** The migration history is append-only. If you need to add a column, create a new migration (e.g., `00000000000101_new_feature.sql`).
2. **Use the Privilege Manifest:** Do not use `GRANT` or `REVOKE` in your new migration files. Instead, add your function to the correct step in `00000000000099_grants/01_privilege_manifest.sql`.
3. **Security Definer Checks:** Any `SECURITY DEFINER` function MUST verify `auth.uid()` manually. Example: `IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION...`
4. **Foreign Key Indexes:** Every new foreign key column MUST have a corresponding `CREATE INDEX` statement.
5. **RLS Policies:** Always use `(select auth.uid())` instead of `auth.uid())` in `USING` clauses to force single evaluation.
6. **Comments:** Every table, column, function, index, and policy MUST have a `COMMENT ON` statement documenting its purpose.
7. **Use `cafes_safe` for customer-facing reads:** The `cafes` table has `anon` access revoked. All customer/public reads must go through the `cafes_safe` view which excludes secret columns (`razorpay_key_secret`, `kds_pin_hash`). Owner reads still use the base table via owner RLS.
8. **Owner signup uses `become_cafe_owner()` RPC:** The `handle_new_user` trigger always assigns `'customer'` role. Owner promotion requires calling `become_cafe_owner()` RPC after a cafe row exists. Never pass `role` in signup metadata.
9. **Orders/bookings must go through atomic RPCs:** Direct INSERT on `orders` and `bookings` is blocked by RLS for customers. Use `place_order_and_update_loyalty()` for orders and `create_booking_atomic()` for bookings.

## Adding a New Feature
1. Identify the relevant domain.
2. Create a new migration file inside that domain's folder (or a new global timestamp if migrating a live DB).
3. Follow Naming Conventions:
    - Tables: plural `snake_case` (e.g., `new_features`)
    - FKs: `{table_singular}_id`
    - Indexes: `idx_{table}_{purpose}`
    - Policies: `{table}_{role}_{operation}`
4. Add the appropriate `COMMENT ON` metadata.
5. Update `ARCHITECTURE.md` if adding a new table or domain.
