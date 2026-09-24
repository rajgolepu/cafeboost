-- v2.25 — re-ship corrected admin/deletion guards (2026-09-25)
--
-- v2.24 shipped in place with a broken identity guard: it read
-- request.jwt.claim.role, a GUC PostgREST does not set on this stack, so
-- every real caller was rejected ("Admin access required"). supabase db
-- push had already recorded v2.24, so the in-place fix never reached
-- production — this migration re-publishes the four functions with the
-- correct auth.uid()-based guards. No other changes.

create or replace function public.admin_list_users(p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public, auth'
as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;

  return (
    select coalesce(jsonb_agg(u order by u.created_at desc), '[]'::jsonb)
    from (
      select p.user_id as id, u.email, p.full_name, p.phone, p.role,
             p.created_at,
             (select count(*) from public.cafes c where c.owner_user_id = p.user_id) as cafes_owned,
             exists (select 1 from public.deleted_account_tombstones t
                     where t.email = lower(btrim(coalesce(u.email, '')))) as previously_deleted
      from public.profiles p join auth.users u on u.id = p.user_id
      where p_search is null or p_search = ''
            or p.full_name ilike '%' || p_search || '%'
            or u.email ilike '%' || p_search || '%'
            or coalesce(p.phone,'') ilike '%' || p_search || '%'
      limit 200
    ) u
  );
end $$;

create or replace function public.admin_delete_user(p_user_id uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = 'public, auth'
as $$
declare
  _admin uuid := (select auth.uid());
  _email text; _phone text; _role public.app_role; _cafe_id uuid;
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

  select u.email, p.role, p.phone into _email, _role, _phone
    from auth.users u join public.profiles p on p.user_id = u.id
    where u.id = p_user_id;
  if _email is null then
    return jsonb_build_object('error', 'User not found');
  end if;

  -- Same teardown as self-service (see delete_my_account).
  if _role = 'owner' then
    select c.id into _cafe_id from public.cafes c where c.owner_user_id = p_user_id limit 1;
    if _cafe_id is not null then
      update public.cafes set name = 'Closed cafe', description = null, email = null,
        phone = null, address = null, accept_online_orders = false,
        accept_reservations = false, online_payments_enabled = false,
        onboarding_completed = false, updated_at = now()
      where id = _cafe_id;
      delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
      delete from public.cafe_staff_codes where cafe_id = _cafe_id;
      delete from public.kds_devices where cafe_id = _cafe_id;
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
                               'was_role', coalesce(_role::text,'customer')));
  insert into public.deleted_account_tombstones (email, phone, user_id, was_role)
    values (nullif(lower(btrim(coalesce(_email, ''))), ''), nullif(btrim(coalesce(_phone, '')), ''),
            p_user_id, coalesce(_role, 'customer'))
  on conflict do nothing;

  delete from public.profiles where user_id = p_user_id;
  delete from auth.users where id = p_user_id;

  insert into public.security_audit_log (event_type, user_id, details)
    values ('admin.user_deleted', _admin, jsonb_build_object('deleted_user', p_user_id));

  return jsonb_build_object('deleted', true);
end $$;

create or replace function public.admin_handle_privacy_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;
  update public.privacy_requests set status = 'completed', handled_at = now()
    where id = p_request_id;
  if not found then
    return jsonb_build_object('error', 'Request not found');
  end if;
  return jsonb_build_object('handled', true);
end $$;

create or replace function public.delete_my_account(p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = 'public, auth'
as $$
declare
  _uid uuid := (select auth.uid());
  _email text; _phone text; _role public.app_role; _cafe_id uuid;
begin
  -- PostgREST does not expose request.jwt.claim.role as a GUC on this
  -- stack — auth.uid() (which reads request.jwt.claims) is authoritative.
  if _uid is null then
    return jsonb_build_object('error', 'Not signed in');
  end if;
  if coalesce(p_confirm, '') <> 'DELETE' then
    return jsonb_build_object('error', 'Type DELETE to confirm account deletion');
  end if;

  select u.email, p.role, p.phone into _email, _role, _phone
    from auth.users u join public.profiles p on p.user_id = u.id
    where u.id = _uid;
  if _email is null and not exists (select 1 from public.profiles where user_id = _uid) then
    return jsonb_build_object('error', 'Account not found');
  end if;

  -- ── Owner: shut the cafe down anonymously before erasing identity ──
  if _role = 'owner' then
    select c.id into _cafe_id from public.cafes c where c.owner_user_id = _uid limit 1;
    if _cafe_id is not null then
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
  -- Audit trail for the deletion itself. NOTE: privacy_requests.user_id has
  -- ON DELETE CASCADE to auth.users, so rows there would be erased by the
  -- very deletion they record — the durable audit lands in
  -- security_audit_log with user_id NULL and the tombstone identity.
  insert into public.security_audit_log (event_type, user_id, details)
    values ('account.deleted_self', null,
            jsonb_build_object('email', coalesce(_email,''), 'phone', coalesce(_phone,''),
                               'was_role', coalesce(_role::text,'customer')));

  -- Tombstone FIRST (must survive the auth-user delete).
  insert into public.deleted_account_tombstones (email, phone, user_id, was_role)
    values (nullif(lower(btrim(coalesce(_email, ''))), ''), nullif(btrim(coalesce(_phone, '')), ''),
            _uid, coalesce(_role, 'customer'))
  on conflict do nothing;

  delete from public.profiles where user_id = _uid;
  delete from auth.users where id = _uid;

  return jsonb_build_object('deleted', true);
end $$;
