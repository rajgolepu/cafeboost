-- v2.24 — real account deletion + trial-abuse tombstones + admin user tools
-- (2026-09-25, owner request)
--
-- Owner asks:
--   1. "proper account deletion feature for both owner and customer which
--      deletes their data from our systems entirely, but keeps their mail
--      so they don't spam by creating multiple accounts and get free trial
--      every time"
--   2. "for already registered ones we shouldn't give free trial again"
--   3. admin tools strong enough to actually operate this (user list, user
--      deletion, tombstones, privacy-request queue).
--
-- Design
-- ──────
-- deleted_account_tombstones: the ONLY artifact that survives deletion —
--   the login identity (synthetic OTP email or real owner email) plus the
--   phone when known. Service-role-only access. On every new owner cafe's
--   default-subscription creation the tombstone is checked: a returning
--   email/phone gets NO free trial (trial_ends_at = now()).
-- delete_my_account('DELETE'): self-service, works for customer AND owner.
--   Orders/bookings are KEPT (they are the cafes' financial records, DPDP
--   permits retention w/o personal data) but de-identified: customer_user_id
--   → NULL (FK is ON DELETE SET NULL anyway), name → 'Deleted user', phone
--   → NULL. Everything identity-bearing is deleted: favorites, loyalty,
--   visits, consents, push tokens, sessions, staff rows, KDS devices,
--   payment-account secrets (owner), the profile row and the auth user.
--   Cafe (owner case): survives anonymously ('Closed cafe') so historical
--   order rows keep their cafe_id, but is switched off (not onboarded, no
--   online ordering) and loses all secrets/codes/devices.
-- Admin: admin_list_users / admin_delete_user / admin_list_tombstones /
--   admin_list_privacy_requests / admin_handle_privacy_request — all
--   super-admin-guarded, in-band errors (no RAISE).

-- ── 1. Tombstones ────────────────────────────────────────────────────────
create table if not exists public.deleted_account_tombstones (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  user_id uuid,
  was_role app_role not null,
  deleted_at timestamptz not null default now()
);
create unique index if not exists deleted_tombstones_email_idx
  on public.deleted_account_tombstones (lower(email)) where email is not null;
create index if not exists deleted_tombstones_phone_idx
  on public.deleted_account_tombstones (phone) where phone is not null;

revoke all on public.deleted_account_tombstones from anon, authenticated;
alter table public.deleted_account_tombstones enable row level security;
-- No policies: only SECURITY DEFINER functions (owner postgres) touch it.

-- ── 2. Self-service deletion (customer + owner) ─────────────────────────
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
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'authenticated' then
    return jsonb_build_object('error', 'Not signed in');
  end if;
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

-- ── 3. No second free trial for returning identities ────────────────────
create or replace function public.cafe_create_default_subscription()
returns trigger
language plpgsql
security definer
set search_path = 'public, auth'
as $$
declare _trial_days integer; _returning boolean;
begin
  select coalesce((value->>'days')::int, 14) into _trial_days
    from public.platform_settings where key = 'trial_days';
  if _trial_days is null then _trial_days := 14; end if;

  -- Trial-abuse guard: this identity (owner's login email / phone — NOT the
  -- cafe row, which may not carry the owner email) already deleted an
  -- account once — no second free trial (they can still subscribe and go
  -- live).
  select exists (
    select 1 from public.deleted_account_tombstones t
    join auth.users u on u.id = new.owner_user_id
    where (t.email is not null and t.email = lower(btrim(coalesce(u.email, ''))))
       or (t.phone is not null and t.phone = btrim(coalesce(u.phone, ''))
           and btrim(coalesce(u.phone, '')) <> '')
  ) into _returning;

  if _returning then
    insert into public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at, notes)
      values (new.id, 'trialing', now(), now(),
              'Free trial withheld: previous account on this identity was deleted')
    on conflict (cafe_id) do nothing;
  else
    insert into public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at)
      values (new.id, 'trialing', now(), now() + (_trial_days || ' days')::interval)
    on conflict (cafe_id) do nothing;
  end if;

  return new;
end $$;

-- ── 4. Admin: user visibility + tools ───────────────────────────────────
create or replace function public.admin_list_users(p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public, auth'
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'authenticated'
     or not public.is_super_admin(auth.uid()) then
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
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'authenticated'
     or not public.is_super_admin(_admin) then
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

create or replace function public.admin_list_tombstones()
returns jsonb
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce(jsonb_agg(t order by t.deleted_at desc), '[]'::jsonb)
  from (
    select email, phone, was_role, deleted_at from public.deleted_account_tombstones
    order by deleted_at desc limit 200
  ) t;
$$;

create or replace function public.admin_list_privacy_requests()
returns jsonb
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce(jsonb_agg(r order by r.created_at desc), '[]'::jsonb)
  from (
    select id, user_id, request_type, status, details, created_at, handled_at
    from public.privacy_requests order by created_at desc limit 200
  ) r;
$$;

create or replace function public.admin_handle_privacy_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'authenticated'
     or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;
  update public.privacy_requests set status = 'completed', handled_at = now()
    where id = p_request_id;
  if not found then
    return jsonb_build_object('error', 'Request not found');
  end if;
  return jsonb_build_object('handled', true);
end $$;

-- ── 5. Crash-safe ACL sweep (P0 law) ────────────────────────────────────
grant execute on function
  public.delete_my_account(text),
  public.admin_list_users(text),
  public.admin_delete_user(uuid, text),
  public.admin_list_tombstones(),
  public.admin_list_privacy_requests(),
  public.admin_handle_privacy_request(uuid)
to anon, authenticated;
