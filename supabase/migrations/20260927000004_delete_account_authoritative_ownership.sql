-- ═══════════════════════════════════════════════════════════════════════════
-- v2.29 — delete_my_account must derive ownership from cafes, not profiles.role
-- (audit 2026-09-27)
--
-- Per the project's own authorization rule (AGENTS.md, BACKEND_V2.md):
-- profiles.role is a trigger-maintained DISPLAY CACHE and must NEVER be read
-- for authorization decisions. Yet delete_my_account did exactly that —
-- `_role = 'owner'` came from profiles.role, and was then used to decide
-- whether to wipe the cafe's payment keys, KDS devices, staff codes and
-- Razorpay subscription.
--
-- The truth is `cafes.owner_user_id = _uid`. This migration re-derives the
-- role from the cafes table directly, so a stale or spoofed profiles.role
-- row cannot leave an owner with live credentials after deletion.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.delete_my_account(p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path to 'public, auth'
as $$
declare
  _uid uuid := (select auth.uid());
  _email text; _phone text; _cafe_id uuid;
  _is_owner boolean;
begin
  if _uid is null then
    return jsonb_build_object('error', 'Not signed in');
  end if;
  if coalesce(p_confirm, '') <> 'DELETE' then
    return jsonb_build_object('error', 'Type DELETE to confirm account deletion');
  end if;

  select u.email, p.phone into _email, _phone
    from auth.users u left join public.profiles p on p.user_id = u.id
    where u.id = _uid;
  if _email is null and not exists (select 1 from public.profiles where user_id = _uid) then
    return jsonb_build_object('error', 'Account not found');
  end if;

  -- AUTHORITATIVE ownership check — bypass profiles.role entirely.
  -- A user is an owner if and only if at least one cafe row has them as
  -- owner_user_id. Even if profiles.role is stale, missing, or spoofed,
  -- the wipe here is exhaustive.
  select c.id into _cafe_id from public.cafes c where c.owner_user_id = _uid limit 1;
  _is_owner := _cafe_id is not null;

  -- ── Owner: shut the cafe down anonymously before erasing identity ──
  if _is_owner then
    update public.cafes set
      name = 'Closed cafe', description = null, email = null, phone = null,
      address = null, accept_online_orders = false, accept_reservations = false,
      online_payments_enabled = false, onboarding_completed = false,
      updated_at = now()
    where id = _cafe_id;
    -- Secrets & access: never survive the owner.
    delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
    delete from public.cafe_staff_codes where cafe_id = _cafe_id;
    delete from public.kds_devices where cafe_id = _cafe_id;
    delete from public.cafe_staff where cafe_id = _cafe_id;
    -- Cancel any subscription so Razorpay-side state can't renew.
    update public.cafe_subscriptions
      set status = 'cancelled', cancelled_at = now(), cancel_at_period_end = false,
          razorpay_subscription_id = null, updated_at = now()
      where cafe_id = _cafe_id;
  end if;

  -- ── De-identify financial/history rows (keep rows, drop the person) ──
  update public.orders set customer_name = 'Deleted user', customer_phone = null
    where customer_user_id = _uid;
  update public.bookings set customer_name = 'Deleted user', customer_phone = null
    where customer_user_id = _uid;

  -- ── Delete everything identity-bearing ──
  delete from public.customer_favorites where customer_user_id = _uid;
  delete from public.loyalty_transactions where customer_user_id = _uid;
  delete from public.reward_redemptions where customer_user_id = _uid;
  delete from public.loyalty_memberships where customer_user_id = _uid;
  delete from public.customer_visits where customer_id = _uid;
  delete from public.push_subscriptions where user_id = _uid;
  delete from public.user_consents where user_id = _uid;
  delete from public.notifications where owner_user_id = _uid;
  delete from public.table_session_members where user_id = _uid;
  delete from public.cafe_staff where user_id = _uid;
  delete from public.staff_shifts where user_id = _uid;

  insert into public.security_audit_log (event_type, user_id, details)
    values ('account.deleted_self', null,
            jsonb_build_object('email', coalesce(_email,''), 'phone', coalesce(_phone,''),
                               'was_owner', _is_owner));

  insert into public.deleted_account_tombstones (email, phone, user_id, was_role)
    values (nullif(lower(btrim(coalesce(_email, ''))), ''), nullif(btrim(coalesce(_phone, '')), ''),
            _uid, case when _is_owner then 'owner' else 'customer' end)
    on conflict do nothing;

  delete from public.profiles where user_id = _uid;
  delete from auth.users where id = _uid;

  return jsonb_build_object('deleted', true);
end $$;

comment on function public.delete_my_account(text) is
  'Self-service account deletion. Ownership is derived from cafes.owner_user_id, NEVER from profiles.role (display cache). When the caller owns a cafe, all secrets (Razorpay keys, KDS tokens, staff codes), the subscription, and order/booking PII pointing at them are wiped or de-identified in the same transaction.';
