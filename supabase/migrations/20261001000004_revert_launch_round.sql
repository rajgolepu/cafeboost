-- ═══════════════════════════════════════════════════════════════════════
-- REVERT of the 2026-10-01 launch round (owner decision — round to be
-- re-planned). Migrations 20261001000001–03 were applied to prod before
-- the code revert; this compensating migration restores the prior state.
--
-- Restored verbatim from the pre-round migration files:
--   get_live_ops_board      ← 20260910000006_v2_orders.sql
--   kds_get_orders          ← 20260930000006_db_scaling_round.sql
--   cancel_order_by_staff   ← 20260910000006_v2_orders.sql
--   push_notify_order_ready ← 20260910000019_v2_push_dispatch_fix.sql
--   admin_list_users        ← 20260910000024_v2_account_deletion_admin.sql
--   cafes_safe              ← pre-round definition (verified via
--                             pg_get_viewdef before the round shipped)
-- Data restored: plans (₹1 test tiers reactivated, `pro` removed),
-- trial_days 14, default_plan_code "growth", trial end dates un-extended,
-- demo menu items back to ₹1.
-- KEPT on purpose (no app behavior, pure hardening): the search_path
-- pinning applied by 20261001000002 — re-mutable search_path is the one
-- advisor finding that was a genuine (if minor) hardening gap.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Function bodies back to pre-round ────────────────────────────────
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
    from public.orders o where o.cafe_id = _dev.cafe_id and o.status in ('placed','accepted','preparing','ready')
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
  if not (public.is_cafe_owner(_user, _o.cafe_id) or public.has_cafe_staff_role(_user, _o.cafe_id, 'runner')) then
    raise exception 'Not authorised';
  end if;
  update public.orders set status = 'cancelled', updated_at = now() where id = _order_id;
end $$;

create or replace function public.push_notify_order_ready()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  if new.status <> 'ready' or old.status = 'ready' then return new; end if;
  if new.customer_user_id is null then return new; end if;

  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'user', 'user_id', new.customer_user_id,
      'title', 'Your order is ready! ☕',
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

-- ── 2. cafes_safe back to pre-round columns ─────────────────────────────
-- The round APPENDED prep_minutes to this view; CREATE OR REPLACE cannot
-- drop columns, so drop + recreate. CASCADE also drops the one dependent
-- object — the "Public read menu" RLS policy on menu_items (anchored on
-- cafes_safe per DR-001) — recreated verbatim below from
-- 20260910000005_v2_menu_floor.sql.
drop view if exists public.cafes_safe cascade;
create view public.cafes_safe as
select
  id, slug, name, email, phone, address, city, state, country, description,
  currency, timezone, opening_hours, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, created_at, updated_at, razorpay_mode,
  kds_pairing_code_set_at, stuck_unaccepted_minutes, stuck_kitchen_minutes,
  stuck_ready_minutes, eta_presets, table_management_enabled,
  cash_drawer_enabled, booking_duration_minutes, no_show_grace_count,
  no_show_fee_inr, avg_visit_minutes, online_payments_enabled
from public.cafes;

-- ── READ-ONLY (verbatim from 20260928000005). The revoke is the point:
-- Supabase default privileges grant ALL to anon/authenticated on objects
-- postgres creates — a bare `grant select` after `create view` leaves the
-- view writable, i.e. an unauthenticated write to `cafes` (the P0 this
-- migration originally fixed).
revoke all on public.cafes_safe from public, anon, authenticated;
grant select on public.cafes_safe to anon, authenticated;

create policy "Public read menu" on public.menu_items
  for select using (
    exists (
      select 1 from public.cafes_safe cs
      where cs.id = menu_items.cafe_id and cs.onboarding_completed = true
    )
  );

alter table public.cafes drop column if exists prep_minutes;
alter table public.subscription_plans drop column if exists razorpay_yearly_plan_id;

-- ── 3. Round-only objects removed ────────────────────────────────────────
-- Policies BEFORE their function: the storage policies depend on
-- can_write_menu_image_folder, and drop-function would fail on prod where
-- they exist (locally they never did — these are prod-only reversals).
drop policy if exists "Owners write own menu images" on storage.objects;
drop policy if exists "Owners update own menu images" on storage.objects;
drop policy if exists "Owners delete own menu images" on storage.objects;
drop policy if exists "Public reads menu images" on storage.objects;
drop function if exists public.can_write_menu_image_folder(text);
drop function if exists public.admin_resolve_ops_alert(uuid);
-- Bucket row itself: hosted Supabase forbids direct DML on storage tables
-- ("Use the Storage API instead") — deleted via dashboard/Storage API as a
-- post-deploy step, not here.

-- Pre-round state: the cafe-daily matview was Data-API exposed (advisors
-- flagged it — that was the status quo being restored).
grant select on public.mv_cafe_daily_stats to anon, authenticated;

-- ── 4. Data back to pre-round ────────────────────────────────────────────
delete from public.subscription_plans p
 where p.code = 'pro'
   and not exists (select 1 from public.cafe_subscriptions cs where cs.plan_id = p.id);

update public.subscription_plans set is_active = true, updated_at = now()
 where code in ('starter', 'growth', 'roastery');

update public.platform_settings set value = '{"days":14}'::jsonb, updated_at = now()
 where key = 'trial_days';
update public.platform_settings set value = '"growth"'::jsonb, updated_at = now()
 where key = 'default_plan_code';

-- Undo the 14→30 trial extension (16 days) for still-trialing cafes.
update public.cafe_subscriptions
   set trial_ends_at = trial_ends_at - interval '16 days'
 where status = 'trialing'
   and trial_ends_at is not null;

-- Undo the ₹1 → ₹40 demo floor (both items were floored by the round —
-- verified via updated_at matching the deploy second).
update public.menu_items m
   set price = 1, updated_at = now()
 where m.price = 40
   and m.cafe_id in (select id from public.cafes where slug in ('ss', 'dd'));

-- House law: restored functions keep their public execute grants (guards
-- live in the bodies).
grant execute on function public.get_live_ops_board(uuid) to anon, authenticated;
grant execute on function public.kds_get_orders(text) to anon, authenticated;
grant execute on function public.cancel_order_by_staff(uuid) to anon, authenticated;
grant execute on function public.admin_list_users(text) to anon, authenticated;

notify pgrst, 'reload schema';
