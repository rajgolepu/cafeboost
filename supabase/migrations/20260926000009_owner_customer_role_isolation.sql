-- Account isolation (found 2026-09-26): handle_new_user defaults EVERY new
-- account to 'customer', and become_cafe_owner granted 'owner' WITHOUT
-- removing it — so every owner carried both roles. Consequences: the
-- landing "Coffee lovers" counted owners as customers (owner reported
-- "2 cafe lovers with one customer account"), and owners were
-- indistinguishable from customers in any role-based surface.
--
-- Fix: an operator account (owner) is not a customer account. Promotion
-- removes the customer role; existing double-role rows are cleaned up.
-- NOTE: ordering from the customer app does not require the 'customer'
-- role (place_order checks auth.uid() only), so owners can still order
-- coffee elsewhere — the role is an identity classification, not a
-- permission to buy coffee.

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

  -- Account isolation: an operator account is not a customer account.
  delete from public.user_roles
  where user_id = _u and role = 'customer';

  -- profiles.role is maintained by the user_roles cache trigger.

  update public.profiles set cafe_id = _cafe_id
  where user_id = _u and cafe_id is null;

  return jsonb_build_object('user_id', _u, 'cafe_id', _cafe_id, 'role', 'owner');
end $$;

-- Clean up existing double-role accounts (owners who kept 'customer').
delete from public.user_roles ur
where ur.role = 'customer'
  and exists (select 1 from public.user_roles o where o.user_id = ur.user_id and o.role = 'owner');
