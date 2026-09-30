-- ═══════════════════════════════════════════════════════════════════════
-- Platform ops round (owner decisions 2026-10-01):
--   1. Unconfirmed orders: owner/KDS surfaces only see orders whose
--      payment is resolved (paid online, or a counter/UPI/card intent).
--      Unplaced-payment orders stay in DB for manual staff/owner action —
--      NO auto-cancel by design.
--   2. cafes.prep_minutes + cafes_safe exposure (checkout estimate).
--   3. subscription_plans.razorpay_yearly_plan_id (annual billing).
--   4. ops_alerts triage RPC (admin resolve).
--   5. Order-ready push includes the cafe name.
--   6. menu-images storage bucket (owner-scoped, public read).
--   7. cancel_order_by_staff extended to manager + cashier.
--   8. Advisors hygiene: pin search_path on every public function still
--      missing it; keep mv_cafe_daily_stats out of the public Data API.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Payment-resolved filter on live surfaces ─────────────────────────
create or replace function public.get_live_ops_board(_cafe_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _orders jsonb; _staff jsonb; _cfg record;
  _today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  if not (public.is_cafe_owner(_u, _cafe_id) or public.has_cafe_staff_role(_u, _cafe_id, 'manager')) then
    raise exception 'Not authorised';
  end if;
  select stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes, eta_presets
    into _cfg from public.cafes where id = _cafe_id;
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at), '[]'::jsonb) into _orders from (
    select o.id, o.customer_name, o.table_no, o.source::text, o.status::text, o.payment_status::text,
      o.payment_method, o.total_amount, o.created_at, o.accepted_at, o.preparing_at, o.ready_at, o.served_at,
      o.wait_eta_minutes, o.eta_updated_at, o.assigned_staff_id, o.cancellation_requested,
      extract(epoch from (now() - o.created_at))::int as age_seconds,
      case when o.status = 'placed' and extract(epoch from (now() - o.created_at)) > _cfg.stuck_unaccepted_minutes*60 then 'unaccepted'
           when o.status in ('accepted','preparing') and extract(epoch from (now() - coalesce(o.accepted_at,o.created_at))) > _cfg.stuck_kitchen_minutes*60 then 'kitchen'
           when o.status = 'ready' and extract(epoch from (now() - o.ready_at)) > _cfg.stuck_ready_minutes*60 then 'ready'
           else null end as stuck_reason,
      coalesce(nullif(cs.full_name,''), p.full_name, p.email) as assignee_name,
      cs.role::text as assignee_role
    from public.orders o
    left join public.cafe_staff cs on cs.user_id = o.assigned_staff_id and cs.cafe_id = o.cafe_id
    left join public.profiles p on p.user_id = o.assigned_staff_id
    where o.cafe_id = _cafe_id
      and o.status in ('placed','accepted','preparing','ready','served')
      -- Unconfirmed: the customer placed the order but has chosen no
      -- payment method yet (online pending or counter not tapped).
      -- These never hit the live board — the owner sees them in the
      -- "Unconfirmed" section and cancels manually. No auto-cancel.
      and (o.payment_status <> 'pending' or o.payment_method is not null)
  ) t;
  select coalesce(jsonb_agg(row_to_json(t) order by t.on_shift desc, t.name), '[]'::jsonb) into _staff from (
    select cs.user_id, cs.role::text as role,
      coalesce(nullif(cs.full_name,''), p.full_name, p.email, 'Staff') as name,
      public.is_on_shift(cs.user_id, _cafe_id) as on_shift,
      exists (select 1 from public.staff_breaks b join public.staff_shifts s on s.id = b.shift_id
              where b.user_id = cs.user_id and s.cafe_id = _cafe_id and b.ended_at is null and s.clock_out_at is null) as on_break,
      (select clock_in_at from public.staff_shifts s where s.user_id = cs.user_id and s.cafe_id = _cafe_id and s.clock_out_at is null limit 1) as clock_in_at,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id
        and (o.accepted_by = cs.user_id or o.prepared_by = cs.user_id or o.served_by = cs.user_id or o.completed_by = cs.user_id)
        and o.created_at >= _today)::int as orders_today
    from public.cafe_staff cs left join public.profiles p on p.user_id = cs.user_id
    where cs.cafe_id = _cafe_id and cs.status = 'active'
  ) t;
  return jsonb_build_object('orders', _orders, 'staff', _staff, 'config', jsonb_build_object(
    'stuck_unaccepted_minutes', _cfg.stuck_unaccepted_minutes, 'stuck_kitchen_minutes', _cfg.stuck_kitchen_minutes,
    'stuck_ready_minutes', _cfg.stuck_ready_minutes, 'eta_presets', _cfg.eta_presets));
end $$;

create or replace function public.kds_get_orders(_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _dev record; _orders jsonb; _cafe record;
begin
  select * into _dev from public.kds_devices
  where device_token = _token and active = true
    and (expires_at is null or expires_at > now())
    and (last_seen_at is null or last_seen_at > now() - interval '30 days');
  if not found then raise exception 'Invalid KDS device'; end if;
  select id, name, currency, eta_presets into _cafe from public.cafes where id = _dev.cafe_id;
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at), '[]'::jsonb) into _orders from (
    select o.id, o.customer_name, o.table_no, o.source::text, o.status::text, o.payment_status::text,
      o.total_amount, o.notes, o.created_at, o.accepted_at, o.preparing_at, o.ready_at,
      o.wait_eta_minutes, o.eta_updated_at,
      (select jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'price', oi.price))
         from public.order_items oi where oi.order_id = o.id) as items
    from public.orders o
    where o.cafe_id = _dev.cafe_id and o.status in ('placed','accepted','preparing','ready')
      and (o.payment_status <> 'pending' or o.payment_method is not null)
    order by o.created_at
  ) t;
  -- Heartbeat at most every 55s: the board polls every 5s, and this table is
  -- in the realtime publication — a per-poll write was ~17k row rewrites per
  -- device per day of pure WAL churn.
  update public.kds_devices set last_seen_at = now()
    where id = _dev.id and (last_seen_at is null or last_seen_at < now() - interval '55 seconds');
  return jsonb_build_object('cafe', jsonb_build_object('id', _cafe.id, 'name', _cafe.name,
    'currency', _cafe.currency, 'eta_presets', _cafe.eta_presets), 'orders', _orders,
    'device', jsonb_build_object('id', _dev.id, 'label', _dev.label));
end $$;

-- ── 7. Counter staff can cancel unconfirmed orders ──────────────────────
create or replace function public.cancel_order_by_staff(_order_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _user uuid := auth.uid(); _o record;
begin
  if _user is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_user, _o.cafe_id)
          or public.has_cafe_staff_role(_user, _o.cafe_id, 'runner')
          or public.has_cafe_staff_role(_user, _o.cafe_id, 'manager')
          or public.has_cafe_staff_role(_user, _o.cafe_id, 'cashier')) then
    raise exception 'Not authorised';
  end if;
  update public.orders set status = 'cancelled', updated_at = now() where id = _order_id;
end $$;

-- ── 2. Prep-time estimate ────────────────────────────────────────────────
alter table public.cafes add column if not exists prep_minutes integer not null default 15;
comment on column public.cafes.prep_minutes is
  'Typical kitchen prep time in minutes. Shown as "ready in ~X min" at checkout and on the order success surface. Managed by the owner in Settings.';

create or replace view public.cafes_safe as
select
  id, slug, name, email, phone, address, city, state, country, description,
  currency, timezone, opening_hours, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, created_at, updated_at, razorpay_mode,
  kds_pairing_code_set_at, stuck_unaccepted_minutes, stuck_kitchen_minutes,
  stuck_ready_minutes, eta_presets, table_management_enabled,
  cash_drawer_enabled, booking_duration_minutes, no_show_grace_count,
  no_show_fee_inr, avg_visit_minutes, online_payments_enabled, prep_minutes
from public.cafes;

-- ── 3. Yearly Razorpay plan column ───────────────────────────────────────
alter table public.subscription_plans
  add column if not exists razorpay_yearly_plan_id text;
comment on column public.subscription_plans.razorpay_yearly_plan_id is
  'Minted Razorpay plan for the yearly period. Null until first yearly subscribe; create-subscription mints lazily like razorpay_plan_id.';

-- ── 4. Ops-alert triage ──────────────────────────────────────────────────
create or replace function public.admin_resolve_ops_alert(_alert_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare _admin uuid := auth.uid();
begin
  if not public.is_super_admin() then
    raise exception 'super_admin only' using errcode = 'insufficient_privilege';
  end if;
  update public.ops_alerts
     set resolved_at = now()
   where id = _alert_id and resolved_at is null;
  if not found then return false; end if;
  insert into public.security_audit_log (event_type, user_id, details)
    values ('admin.ops_alert_resolved', _admin, jsonb_build_object('alert_id', _alert_id));
  return true;
end $$;

-- ── 5. Order-ready push carries the cafe name ────────────────────────────
create or replace function public.push_notify_order_ready()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text; _cafe text;
begin
  if new.status <> 'ready' or old.status = 'ready' then return new; end if;
  if new.customer_user_id is null then return new; end if;

  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  select name into _cafe from public.cafes where id = new.cafe_id;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'user', 'user_id', new.customer_user_id,
      'title', coalesce(_cafe, 'CafeBoost') || ': your order is ready! ☕',
      'body', 'Pick up your order at the counter.',
      'url', '/app/orders', '_internal', true
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )
  );
  return new;
exception when others then
  raise warning 'push_notify_order_ready failed for order %: % (%)', new.id, sqlerrm, sqlstate;
  return new;
end $$;

-- ── 6. menu-images storage ───────────────────────────────────────────────
insert into storage.buckets (id, name, public)
values ('menu-images', 'menu-images', true)
on conflict (id) do update set public = true;

-- Path contract: {cafe_id}/{file}. The helper pins the first folder to a
-- cafe the caller owns (or any folder for super admins).
create or replace function public.can_write_menu_image_folder(_name text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(public.is_super_admin(), false)
      or exists (
        select 1 from public.cafes c
        where c.id::text = (storage.foldername(_name))[1]
          and c.owner_user_id = auth.uid()
      );
$$;

create policy "Owners write own menu images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'menu-images' and public.can_write_menu_image_folder(name));

create policy "Owners update own menu images"
  on storage.objects for update to authenticated
  using (bucket_id = 'menu-images' and public.can_write_menu_image_folder(name))
  with check (bucket_id = 'menu-images' and public.can_write_menu_image_folder(name));

create policy "Owners delete own menu images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'menu-images' and public.can_write_menu_image_folder(name));

create policy "Public reads menu images"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'menu-images');

-- ── 8. Advisors hygiene ──────────────────────────────────────────────────
-- Pin search_path on every public function still shipped without it
-- (mutable search_path on SECURITY DEFINER functions is the advisor's
-- real finding; the rest of the family is our documented grant-and-reject
-- pattern). 'public, extensions' matches the platform default while being
-- pinned, so unqualified extension operators keep working.
do $$
declare _fn text;
begin
  for _fn in
    select p.oid::regprocedure::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proconfig is null or not exists (
        select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'))
  loop
    execute format('alter function %s set search_path = ''public, extensions''', _fn);
  end loop;
end $$;

-- Cafe-daily stats feed owner analytics through SECURITY DEFINER RPCs only;
-- the raw matview does not need Data API exposure (advisors: MV in API).
revoke select on public.mv_cafe_daily_stats from anon, authenticated;

-- House law: grant anon+authenticated on the new RPCs and reject in-body.
grant execute on function public.admin_resolve_ops_alert(uuid) to anon, authenticated;
grant execute on function public.can_write_menu_image_folder(text) to anon, authenticated;
grant execute on function public.get_live_ops_board(uuid) to anon, authenticated;
grant execute on function public.kds_get_orders(text) to anon, authenticated;
grant execute on function public.cancel_order_by_staff(uuid) to anon, authenticated;
grant execute on function public.push_notify_order_ready() to anon, authenticated;

notify pgrst, 'reload schema';
