-- ═══════════════════════════════════════════════════════════════════════════
-- v2.38 — Two authorization defects found in the 2026-09-28 launch audit
-- ═══════════════════════════════════════════════════════════════════════════
--
-- P1-A: `bookings` — "Customer update own booking notes" was a whole-row
--        UPDATE policy. RLS cannot restrict columns, and the policy only
--        pinned `customer_user_id` and `status in (pending, confirmed)`.
--        A customer could therefore rewrite ANY other column of their own
--        booking: self-confirm a pending reservation the cafe never
--        approved, change date/time/persons/table_no (bypassing the
--        double-booking lock in create_booking_atomic, since the row was no
--        longer going through that function), inflate owner-facing
--        analytics (no_show_count, total_visits, average_spend), and even
--        re-point `cafe_id` at ANOTHER cafe — a cross-tenant move.
--        Verified live: all three updates succeeded as a plain customer.
--
--        Fix: column-level REVOKE so a customer can only ever write
--        `notes` on their own booking. The column grant is the missing
--        half of an RLS policy — RLS decides ROWS, grants decide COLUMNS.
--        The other customer-writable booking fields (date/time/persons/
--        table_no) keep their correct, guarded path via
--        modify_booking_atomic, which owns the availability re-check.
--
-- P1-B: `admin_delete_user` decided whether to run the cafe teardown from
--        `profiles.role` — the exact defect v2.29 (20260927000004) fixed in
--        delete_my_account. profiles.role is a user-writable display cache
--        ("Own profile" policy is FOR ALL with no column restriction), so
--        an owner could set role='customer' on their own row and the whole
--        teardown was skipped: cafe name, Razorpay keys, KDS devices and
--        staff codes survived an account deletion, and the subscription
--        kept renewing. Verified live — the security_audit_log row recorded
--        "was_role":"customer" for a user who did own a cafe, and the cafe
--        was left named "Brew & Bite" with live payment credentials.
--
--        Fix: derive ownership from cafes.owner_user_id, exactly as v2.29
--        does, and record the true role in the tombstone/audit trail.
-- ═══════════════════════════════════════════════════════════════════════════


-- ───────────────────────────────────────────────────────────────────────────
-- P1-A — restrict the customer's booking write to `notes`
-- ───────────────────────────────────────────────────────────────────────────
-- Table-level UPDATE is revoked from anon/authenticated, then `notes` is
-- granted back. Order matters: the REVOKE must land before the GRANT, or
-- the table-level grant would re-widen everything.
revoke update on public.bookings from anon, authenticated;

grant update (notes) on public.bookings to authenticated;

-- The policy itself is unchanged and still correct: it limits WHICH rows a
-- customer may touch. The grant above limits WHICH COLUMNS.

-- Owner/staff bulk operations go through SECURITY DEFINER RPCs, but a
-- cafe operator legitimately needs to move a reservation from the floor.
-- Rather than re-granting them raw UPDATE (which would reopen the same hole
-- for them), staff keep their RPC path; nothing in the app writes booking
-- rows as a plain table update except the customer notes write, so no
-- operator capability is lost by this revoke.


-- ───────────────────────────────────────────────────────────────────────────
-- P1-B — admin_delete_user: authoritative ownership
-- ───────────────────────────────────────────────────────────────────────────
create or replace function public.admin_delete_user(p_user_id uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path to 'public, auth'
as $$
declare
  _admin uuid := (select auth.uid());
  _email text; _phone text; _role public.app_role; _cafe_id uuid;
  _is_owner boolean;
begin
  if _admin is null or not public.is_super_admin(_admin) then
    return jsonb_build_object('error', 'Admin access required');
  end if;
  if p_user_id is null then
    return jsonb_build_object('error', 'user_id required');
  end if;
  if coalesce(p_confirm, '') <> 'DELETE' then
    return jsonb_build_object('error', 'Type DELETE to confirm user deletion');
  end if;

  -- phone/email only — role is NOT read for the ownership decision below.
  select u.email, p.phone into _email, _phone
    from auth.users u join public.profiles p on p.user_id = u.id
    where u.id = p_user_id;
  if _email is null then
    return jsonb_build_object('error', 'User not found');
  end if;

  -- AUTHORITATIVE ownership — identical rule to delete_my_account (v2.29).
  -- profiles.role is a display cache the user can write; a stale, missing or
  -- deliberately poisoned value must never decide whether payment keys and
  -- KDS tokens are destroyed.
  select c.id into _cafe_id from public.cafes c where c.owner_user_id = p_user_id limit 1;
  _is_owner := _cafe_id is not null;
  _role := case when _is_owner then 'owner'::public.app_role else 'customer'::public.app_role end;

  -- Same teardown as self-service (see delete_my_account).
  if _is_owner then
    if _cafe_id is not null then
      update public.cafes set name = 'Closed cafe', description = null, email = null,
        phone = null, address = null, accept_online_orders = false,
        accept_reservations = false, online_payments_enabled = false,
        onboarding_completed = false, updated_at = now()
      where id = _cafe_id;
      delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
      delete from public.cafe_staff_codes   where cafe_id = _cafe_id;
      delete from public.kds_devices        where cafe_id = _cafe_id;
      delete from public.cafe_staff where cafe_id = _cafe_id;
      update public.cafe_subscriptions set status = 'cancelled', cancelled_at = now(),
        cancel_at_period_end = false, razorpay_subscription_id = null, updated_at = now()
      where cafe_id = _cafe_id;
    end if;
  end if;

  update public.orders set customer_name = 'Deleted user', customer_phone = null
    where customer_user_id = p_user_id;
  update public.bookings set customer_name = 'Deleted user', customer_phone = null
    where customer_user_id = p_user_id;
  delete from public.customer_favorites where customer_user_id = p_user_id;
  delete from public.loyalty_transactions where customer_user_id = p_user_id;
  delete from public.reward_redemptions where customer_user_id = p_user_id;
  delete from public.loyalty_memberships where customer_user_id = p_user_id;
  delete from public.customer_visits where customer_id = p_user_id;
  delete from public.push_subscriptions where user_id = p_user_id;
  delete from public.user_consents where user_id = p_user_id;
  delete from public.notifications where owner_user_id = p_user_id;
  delete from public.table_session_members where user_id = p_user_id;
  delete from public.cafe_staff where user_id = p_user_id;
  delete from public.staff_shifts where user_id = p_user_id;
  insert into public.security_audit_log (event_type, user_id, details)
    values ('account.deleted_admin', null,
            jsonb_build_object('deleted_user', p_user_id, 'email', coalesce(_email,''),
                               'was_role', _role::text));
  insert into public.deleted_account_tombstones (email, phone, user_id, was_role)
    values (nullif(lower(btrim(coalesce(_email, ''))), ''), nullif(btrim(coalesce(_phone, '')), ''),
            p_user_id, _role)
    on conflict do nothing;

  delete from public.profiles where user_id = p_user_id;
  delete from auth.users where id = p_user_id;

  insert into public.security_audit_log (event_type, user_id, details)
    values ('admin.user_deleted', _admin, jsonb_build_object('deleted_user', p_user_id));

  return jsonb_build_object('deleted', true);
end $$;

comment on function public.admin_delete_user(uuid, text) is
  'Super-admin account deletion. Ownership is derived from cafes.owner_user_id, NEVER from profiles.role (display cache, user-writable). When the deleted user owns a cafe, all secrets (Razorpay keys, KDS tokens, staff codes), the subscription, and order/booking PII pointing at them are wiped or de-identified in the same transaction. Mirrors delete_my_account (v2.29).';


-- ───────────────────────────────────────────────────────────────────────────
-- Guard: the booking column grant must never silently widen again.
-- A future migration that re-grants table-level UPDATE to a browser role
-- would reopen P1-A; fail the migration instead of shipping it.
-- ───────────────────────────────────────────────────────────────────────────
do $$
declare
  _bad text;
begin
  select string_agg(format('%I', privilege_type), ', ')
    into _bad
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'bookings'
     and grantee in ('anon', 'authenticated')
     and privilege_type = 'UPDATE';
  if _bad is not null then
    raise exception
      'bookings: table-level UPDATE is granted to % — customers could rewrite status/table_no/analytics. Only column-level UPDATE (notes) is allowed.', _bad;
  end if;
end $$;
