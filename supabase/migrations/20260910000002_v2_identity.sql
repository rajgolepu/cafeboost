-- ============================================================================
-- Backend v2 — Migration 02: identity domain
-- ============================================================================
-- profiles / user_roles / privacy_requests / export_my_data / auth triggers.
--
-- CANONICAL MODEL (docs/BACKEND_V2.md §Identity):
--   * user_roles is THE role store (multi-role set).
--   * profiles.role is a trigger-maintained DISPLAY CACHE of user_roles
--     (precedence super_admin > owner > staff titles > customer). The
--     frontend still selects it (useAuth), but NO policy or RPC may read it
--     for authorization. v1's desync between profiles.role and user_roles
--     is structurally impossible now: one trigger keeps them in lockstep.
--   * profiles.id is GENERATED ALWAYS AS (user_id) — the v1 dual-identity
--     columns (id vs user_id, "usually identical via trigger synchronization")
--     are collapsed into one source of truth. Frontend selects both names;
--     both now resolve to the same physical value with zero drift possible.
--   * profiles.cafe_id is a display hint only ("last joined cafe").
--
-- ROLE ESCALATION LAW (v1 exploit, fixed 2026-05): handle_new_user ALWAYS
-- assigns 'customer' and deliberately ignores raw_user_meta_data role /
-- raw_app_meta_data role. Privileged roles flow only from become_cafe_owner,
-- join_staff_with_code, or bootstrap service-role scripts. Do not regress.
--
-- RLS: enabled IN THIS MIGRATION (relrowsecurity is asserted by the test
-- suite — the v1 privacy_requests incident shipped policies without
-- enforcement because the enabling ALTER rolled back).
-- ============================================================================

create table public.profiles (
  id uuid generated always as (user_id) stored,
  user_id uuid not null,
  role public.app_role default 'customer' not null,
  full_name text,
  email text,
  phone text,
  birthday date,
  cafe_id uuid,
  favorite_cafes uuid[] default '{}' not null,
  recent_cafes jsonb default '[]' not null,
  is_guest boolean default false not null,
  claimed_at timestamptz,
  notes text,
  tags text[] default '{}' not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint profiles_pkey primary key (id),
  constraint profiles_user_id_key unique (user_id)
);

comment on table public.profiles is
  'Domain: identity. 1:1 with auth.users. id is GENERATED from user_id (single source of truth). role is a trigger-maintained display cache of user_roles — never read for authorization.';

comment on column public.profiles.cafe_id is
  'Display hint only: last joined cafe. NOT part of the authorization model.';

create table public.user_roles (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  role public.app_role not null,
  created_at timestamptz default now() not null,
  constraint user_roles_pkey primary key (id),
  constraint user_roles_user_id_role_key unique (user_id, role)
);

comment on table public.user_roles is
  'Domain: identity. THE system-wide role store (multi-role). Authority for has_role / is_super_admin and the profiles.role cache.';

-- is_super_admin is LANGUAGE SQL (validated at creation) → defined here,
-- right after its table. (plpgsql predicates live in migration 01.)
create or replace function public.is_super_admin(_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role = 'super_admin'::public.app_role
  );
$$;

-- ─── Role-cache trigger: user_roles is authoritative ──────────────────────

create or replace function public.sync_profile_role_cache()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _user uuid;
  _cached public.app_role;
begin
  _user := coalesce(new.user_id, old.user_id);
  if _user is null then return coalesce(new, old); end if;

  select case
    when bool_or(role = 'super_admin') then 'super_admin'
    when bool_or(role = 'owner')        then 'owner'
    when bool_or(role = 'manager')      then 'manager'
    when bool_or(role = 'cashier')      then 'cashier'
    when bool_or(role = 'chef')         then 'chef'
    when bool_or(role = 'waiter')        then 'waiter'
    when bool_or(role = 'runner')       then 'runner'
    else 'customer'
  end
  into _cached
  from public.user_roles where user_id = _user;

  update public.profiles set role = _cached, updated_at = now() where user_id = _user;
  return coalesce(new, old);
end $$;

create trigger trg_user_roles_sync_profile
after insert or update or delete on public.user_roles
for each row execute function public.sync_profile_role_cache();

-- ─── auth.users triggers ──────────────────────────────────────────────────

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _is_guest boolean;
begin
  _is_guest := coalesce(new.is_anonymous, (new.raw_user_meta_data->>'is_anonymous')::boolean, false);

  -- Always default to 'customer'. Privileged roles must be assigned by
  -- trusted RPCs (become_cafe_owner, join_staff_with_code) or bootstrap
  -- scripts running as service_role. We deliberately ignore any role value
  -- supplied via raw_user_meta_data or raw_app_meta_data here.
  insert into public.profiles (user_id, role, full_name, email, phone, birthday, is_guest)
  values (
    new.id, 'customer'::public.app_role,
    coalesce(new.raw_user_meta_data->>'full_name', new.email),
    new.email,
    new.raw_user_meta_data->>'phone',
    nullif(new.raw_user_meta_data->>'birthday','')::date,
    _is_guest
  )
  on conflict (user_id) do update set
    full_name = excluded.full_name,
    email = excluded.email,
    is_guest = excluded.is_guest;
    -- NOTE: we do NOT update role on conflict — once promoted by an RPC,
    -- a re-signup attempt with metadata cannot demote/escalate the role.

  insert into public.user_roles (user_id, role)
  values (new.id, 'customer'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.handle_user_claimed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
begin
  if (old.is_anonymous is true) and new.is_anonymous is false
     and (new.email is not null or new.phone is not null) then
    update public.profiles set is_guest = false, claimed_at = coalesce(claimed_at, now()),
      email = coalesce(new.email, email), phone = coalesce(new.phone, phone)
    where user_id = new.id;
    perform public.merge_guest_into_user(new.id, new.email, new.phone);
  end if;
  return new;
end $$;

create trigger on_auth_user_claimed
after update on auth.users
for each row execute function public.handle_user_claimed();

-- ─── become_cafe_owner (the ONLY self-serve owner promotion) ──────────────

create or replace function public.become_cafe_owner()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _cafe_id uuid;
begin
  if _u is null then raise exception 'Not signed in'; end if;

  -- Caller must already own at least one cafe row.
  select id into _cafe_id
  from public.cafes
  where owner_user_id = _u
  order by created_at asc
  limit 1;

  if _cafe_id is null then
    raise exception 'You must create a cafe before claiming owner role';
  end if;

  insert into public.user_roles (user_id, role)
  values (_u, 'owner'::public.app_role)
  on conflict (user_id, role) do nothing;

  -- profiles.role is maintained by the user_roles cache trigger.

  update public.profiles set cafe_id = _cafe_id
  where user_id = _u and cafe_id is null;

  return jsonb_build_object('user_id', _u, 'cafe_id', _cafe_id, 'role', 'owner');
end $$;

-- ─── Guest→user merge (service/trigger only) ──────────────────────────────

create or replace function public.merge_guest_into_user(_new_user_id uuid, _email text, _phone text)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare _guest record; _moved int := 0;
begin
  -- Guard BEFORE any table access. Admits service_role and role='none'
  -- (the handle_user_claimed trigger runs as the table owner).
  if current_setting('role', true) not in ('service_role', 'none') then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  if _new_user_id is null then return 0; end if;
  for _guest in select user_id from public.profiles where is_guest = true and user_id <> _new_user_id
    and ((_email is not null and email = _email) or (_phone is not null and phone = _phone))
  loop
    update public.orders set customer_user_id = _new_user_id where customer_user_id = _guest.user_id;
    update public.bookings set customer_user_id = _new_user_id where customer_user_id = _guest.user_id;
    update public.loyalty_transactions set customer_user_id = _new_user_id where customer_user_id = _guest.user_id;
    update public.reward_redemptions set customer_user_id = _new_user_id where customer_user_id = _guest.user_id;
    update public.loyalty_memberships set customer_user_id = _new_user_id where customer_user_id = _guest.user_id;
    delete from public.profiles where user_id = _guest.user_id;
    _moved := _moved + 1;
  end loop;
  return _moved;
end $$;

-- ─── DPDP privacy requests ────────────────────────────────────────────────

create table public.privacy_requests (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  request_type text not null,
  status text default 'received' not null,
  details text,
  handled_at timestamptz,
  created_at timestamptz default now() not null,
  customer_name text,
  customer_phone text,
  constraint privacy_requests_pkey primary key (id),
  constraint privacy_requests_request_type_check
    check (request_type in ('withdraw_consent','erasure','correction','export','grievance')),
  constraint privacy_requests_status_check
    check (status in ('received','in_progress','completed','rejected')),
  constraint privacy_requests_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade
);

comment on table public.privacy_requests is
  'DPDP requests submitted from the /privacy page. Handled by the platform super admin.';

-- ─── Data export (DPDP s.11) ──────────────────────────────────────────────

create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _uid uuid;
  _out jsonb;
begin
  -- Crash-safe role guard: any role may CALL the function (proacl entry
  -- exists, so no cluster segfault), but only a real authenticated uid
  -- proceeds. Check request.jwt.claim.role ONLY inside this SECURITY DEFINER
  -- function — current_setting('role') is the definer (postgres), not the
  -- caller; the claim is the single authoritative source PostgREST sets.
  if coalesce(current_setting('request.jwt.claim.role', true), '') not in ('authenticated') then
    return jsonb_build_object('error', 'Access denied');
  end if;

  _uid := auth.uid();
  if _uid is null then
    return jsonb_build_object('error', 'Not signed in');
  end if;

  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select row_to_json(p) from (
        select user_id, role, full_name, phone, email, birthday, created_at, updated_at
        from public.profiles where user_id = _uid
      ) p),
    'orders', coalesce((select jsonb_agg(row_to_json(o)) from (
        select id, cafe_id, status, source, table_no, subtotal, tax_amount,
               total_amount, payment_status, payment_method, created_at
        from public.orders where customer_user_id = _uid
        order by created_at desc
      ) o), '[]'::jsonb),
    'order_items', coalesce((select jsonb_agg(row_to_json(oi)) from (
        select oi.order_id, oi.name as item_name, oi.quantity, oi.price
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where o.customer_user_id = _uid
      ) oi), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(row_to_json(b)) from (
        select id, cafe_id, booking_date, booking_time, persons, status, created_at
        from public.bookings where customer_user_id = _uid
        order by created_at desc
      ) b), '[]'::jsonb),
    'loyalty', coalesce((select jsonb_agg(row_to_json(lm)) from (
        select lm.cafe_id, c.name as cafe_name, lm.loyalty_points, lm.total_visits, lm.created_at
        from public.loyalty_memberships lm
        join public.cafes c on c.id = lm.cafe_id
        where lm.customer_user_id = _uid
      ) lm), '[]'::jsonb)
  ) into _out;

  return _out;
end $$;

-- ─── RLS (enabled in-migration; the test suite asserts relrowsecurity) ────

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.privacy_requests enable row level security;

-- profiles: users own theirs; owners read customers of their cafes (there is
-- an order); super_admin reads all.
--
-- CORRECTION 2026-09-29 (comment-only; no schema change): the original comment
-- here claimed "any profile UPDATE the user makes to `role` is immediately
-- resynced from user_roles — no lasting escalation possible". THAT WAS FALSE.
-- The only trigger on profiles was trg_profiles_set_updated_at, and
-- trg_user_roles_sync_profile fires on user_roles — so a user's own `role` and
-- `cafe_id` were freely writable. Reproduced:
--   PATCH /rest/v1/profiles {"role":"super_admin"} -> HTTP 200, persisted.
-- That belief is what made the incident in
-- 20260928000007_booking_column_lock_and_admin_owner.sql possible (an owner set
-- role='customer' to escape teardown, orphaning the cafe, its Razorpay keys, its
-- KDS devices and a renewing subscription). The real column guard now lives in
-- 20260930000002_profiles_write_guard.sql (guard_profile_self_write).
create policy "Own profile" on public.profiles
  for all using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- NOTE: the "Cafe owner reads customers" SELECT policy on profiles references
-- cafes + orders (later migrations) and is therefore created in migration
-- 20260910000013 (cross-domain policies run after all tables exist).

create policy "Super admin profiles" on public.profiles
  for select using (public.is_super_admin());

create policy "Own roles" on public.user_roles
  for select using (user_id = (select auth.uid()));

create policy "Super admin roles" on public.user_roles
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

create policy "Customer submit privacy requests" on public.privacy_requests
  for insert with check (user_id = (select auth.uid()));

create policy "Customer read own privacy requests" on public.privacy_requests
  for select using (user_id = (select auth.uid()));

create policy "Super admin manage privacy requests" on public.privacy_requests
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

-- trigger infrastructure: touch timestamps
create trigger trg_profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
