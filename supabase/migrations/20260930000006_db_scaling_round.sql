-- ═══════════════════════════════════════════════════════════════════════════
-- DB SCALING ROUND (full-product audit 2026-09-30)
--
-- 1. Index batch — the hot queries that seq-scanned forever-growing tables:
--      table_sessions: zero secondary indexes; scanned on EVERY order insert
--        (occupy/close triggers) and every anon booking-slot lookup.
--      staff_shifts/staff_breaks: is_on_shift seq-scanned per staff row per
--        20s owner-board poll (and per push fan-out).
--      billing_events: append-only, owner/admin pages order by created_at.
--      cafe_subscriptions(razorpay_subscription_id): webhook hot path.
--      orders(cafe_id, status): owner count polls + KDS board.
--      orders(razorpay_payment_id): UNIQUE — the webhook resolves the order
--        by payment id via .maybeSingle(); uniqueness is already assumed.
--      orders(cafe_id, customer_user_id): "first order" notification check.
--      loyalty_memberships(cafe_id, loyalty_points desc): owner top-list.
--      notifications(cafe_id, kind, created_at): sweep dedupe lookups.
--      profiles(phone), cafes(owner_user_id): identity/owner lookups.
--
-- 2. Landing-page stats — get_public_platform_stats() ran 6 live count(*)s
--    (two full scans of orders) on EVERY call, anon-callable, polled every
--    5min per open tab. Now: 1-row snapshot table, refreshed at most once
--    per 60s (advisory-lock dogpile guard), serving stale on refresh
--    failure. maintenance-tick refreshes it too.
--
-- 3. get_owner_analytics / get_payments_dashboard — every predicate used
--    created_at::date (non-sargable), so each of ~25 subqueries scanned the
--    cafe's ENTIRE order history instead of the date range. Mechanical
--    rewrite to half-open ranges (created_at >= d and created_at < d+1);
--    output shape unchanged (owner-dashboards suite pins it).
--
-- 4. notify_owner_new_order — the "first order" check did an UNBOUNDED
--    count(*) over the customer's lifetime orders inside the order-insert
--    transaction (the same transaction that holds the per-cafe invoice
--    sequence row lock — a lunch-rush head-of-line multiplier). Now a
--    bounded exists() over the new (cafe_id, customer_user_id) index.
--
-- 5. kds_get_orders — wrote last_seen_at on every 5s poll per device
--    (~17k row rewrites/day/device + WAL for a realtime-published table);
--    now throttled to once per 55s.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Index batch ─────────────────────────────────────────────────────────
create index if not exists idx_table_sessions_open_by_table
  on public.table_sessions (table_id) where state = 'open';
create index if not exists idx_table_sessions_cafe_state
  on public.table_sessions (cafe_id, state);
create index if not exists idx_table_sessions_open_join_code
  on public.table_sessions (join_code) where state = 'open' and join_code is not null;
create index if not exists idx_staff_shifts_open
  on public.staff_shifts (user_id, cafe_id) where clock_out_at is null;
create index if not exists idx_staff_breaks_open
  on public.staff_breaks (shift_id) where ended_at is null;
create index if not exists idx_billing_events_cafe_created
  on public.billing_events (cafe_id, created_at desc);
create index if not exists idx_billing_events_created
  on public.billing_events (created_at desc);
create unique index if not exists uq_cafe_subscriptions_rzp_sub
  on public.cafe_subscriptions (razorpay_subscription_id) where razorpay_subscription_id is not null;
create index if not exists idx_orders_cafe_status
  on public.orders (cafe_id, status);
create unique index if not exists uq_orders_rzp_payment
  on public.orders (razorpay_payment_id) where razorpay_payment_id is not null;
create index if not exists idx_orders_cafe_customer
  on public.orders (cafe_id, customer_user_id) where customer_user_id is not null;
create index if not exists idx_loyalty_memberships_cafe_points
  on public.loyalty_memberships (cafe_id, loyalty_points desc);
create index if not exists idx_notifications_cafe_kind_created
  on public.notifications (cafe_id, kind, created_at);
create index if not exists idx_profiles_phone
  on public.profiles (phone) where phone is not null;
create index if not exists idx_cafes_owner
  on public.cafes (owner_user_id);


-- ── 3. Sargable analytics rewrites (mechanical: cast predicates → half-open ranges; bodies otherwise identical to 20260910000011) ──
create or replace function public.get_owner_analytics(_cafe_id uuid, _start date, _end date)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _kpis jsonb; _series jsonb; _top jsonb; _staff jsonb; _peak jsonb;
  _prep numeric; _cancel numeric; _ltv numeric; _growth numeric; _dow jsonb;
  _turnover numeric; _refund numeric; _pmt jsonb; _today date := current_date; _dip int;
  _prev_start date; _prev_end date; _days int;
  _compare jsonb; _tables jsonb; _customers jsonb; _menu_perf jsonb;
  _ops jsonb; _insights jsonb;
  _rev numeric; _prev_rev numeric; _orders int; _prev_orders int;
begin
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then raise exception 'Not authorised'; end if;

  _days := greatest(1, (_end - _start) + 1);
  _prev_end := _start - 1;
  _prev_start := _prev_end - (_days - 1);
  _dip := _days;

  -- ── core KPIs (current period) ────────────────────────────────────
  with kpi_src as (
    -- exclude cancelled in the matview leg so the current-period "orders"
    -- KPI matches the live leg (and the compare period) definition
    select sum(total_orders - cancelled_orders) as orders, sum(paid_orders) as paid, sum(revenue) as rev,
      sum(revenue) / nullif(sum(paid_orders), 0) as ticket
    from public.mv_cafe_daily_stats
    where cafe_id = _cafe_id and stat_date between _start and least(_end, _today - 1)
    union all
    select count(*) filter (where status not in ('cancelled')),
      count(*) filter (where payment_status = 'paid'),
      coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0),
      coalesce(avg(total_amount) filter (where payment_status = 'paid'), 0)
    from public.orders
    where cafe_id = _cafe_id and created_at >= _today and created_at < _today + 1 and _end >= _today
  )
  select jsonb_build_object(
    'orders', coalesce(sum(orders), 0), 'paid_orders', coalesce(sum(paid), 0),
    'pending_orders', (select count(*) from public.orders where cafe_id = _cafe_id
      and payment_status = 'pending' and status not in ('cancelled')
      and created_at >= _start and created_at < _end + 1),
    'revenue', coalesce(sum(rev), 0),
    'avg_ticket', coalesce(avg(ticket), 0),
    'new_customers', (select count(distinct customer_user_id) from public.orders
      where cafe_id = _cafe_id and customer_user_id is not null and created_at >= _start and created_at < _end + 1
        and customer_user_id not in (select customer_user_id from public.orders
          where cafe_id = _cafe_id and customer_user_id is not null and created_at < _start)))
  into _kpis from kpi_src;

  select (x->>'orders')::int, (x->>'revenue')::numeric into _orders, _rev from (values (_kpis)) t(x);

  -- ── comparison KPIs (previous, same-length period) ────────────────
  with prev_src as (
    select sum(total_orders - cancelled_orders) as orders, sum(paid_orders) as paid, sum(revenue) as rev,
      sum(revenue) / nullif(sum(paid_orders), 0) as ticket
    from public.mv_cafe_daily_stats
    where cafe_id = _cafe_id and stat_date between _prev_start and least(_prev_end, _today - 1)
    union all
    select count(*) filter (where status not in ('cancelled')),
      count(*) filter (where payment_status = 'paid'),
      coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0),
      coalesce(avg(total_amount) filter (where payment_status = 'paid'), 0)
    from public.orders
    where cafe_id = _cafe_id and created_at >= _prev_start and created_at < _prev_end + 1
      and _prev_end = _today
  )
  select jsonb_build_object(
    'revenue', coalesce(sum(rev), 0),
    'orders', coalesce(sum(orders), 0),
    'avg_ticket', coalesce(avg(ticket), 0),
    'new_customers', (select count(distinct customer_user_id) from public.orders
      where cafe_id = _cafe_id and customer_user_id is not null and created_at >= _prev_start and created_at < _prev_end + 1
        and customer_user_id not in (select customer_user_id from public.orders
          where cafe_id = _cafe_id and customer_user_id is not null and created_at < _prev_start)))
  into _compare from prev_src;
  select (_compare->>'revenue')::numeric into _prev_rev;
  select (_compare->>'orders')::int into _prev_orders;

  -- ── daily series ───────────────────────────────────────────────────
  select jsonb_agg(sub.x order by sub.d) into _series from (
    select jsonb_build_object('date', d::date, 'orders', coalesce(
      case when d::date = _today then (select count(*) from public.orders where cafe_id = _cafe_id and created_at >= _today and created_at < _today + 1 and status != 'cancelled')
           else (select total_orders from public.mv_cafe_daily_stats where cafe_id = _cafe_id and stat_date = d::date) end, 0),
      'revenue', coalesce(
      case when d::date = _today then (select sum(total_amount) from public.orders where cafe_id = _cafe_id and created_at >= _today and created_at < _today + 1 and payment_status = 'paid')
           else (select revenue from public.mv_cafe_daily_stats where cafe_id = _cafe_id and stat_date = d::date) end, 0)) as x, d::date as d
    from generate_series(_start, _end, interval '1 day') d
  ) sub;

  -- ── staff performance ─────────────────────────────────────────────
  -- cafe_staff.full_name is authoritative (v1 joined profiles on the wrong
  -- column and silently dropped rows — never again).
  select coalesce(jsonb_agg(sub.st order by sub.oh desc), '[]'::jsonb) into _staff from (
    select jsonb_build_object('role', sa.role, 'staff_id', sa.user_id,
      'staff_name', coalesce(sa.full_name, 'Staff'),
      'orders_handled', count(o.id) filter (where o.status in ('completed','served','ready')),
      'avg_prep_minutes', coalesce(round(avg(extract(epoch from (o.ready_at - o.accepted_at)) / 60)
        filter (where o.ready_at is not null and o.accepted_at is not null), 1), 0)) as st,
      count(o.id) filter (where o.status in ('completed','served','ready')) as oh
    from public.cafe_staff sa
    left join public.orders o on o.cafe_id = sa.cafe_id and o.created_at >= _start and o.created_at < _end + 1
      and o.status in ('completed','served','ready') and o.assigned_staff_id = sa.user_id
    where sa.cafe_id = _cafe_id and sa.status = 'active' group by sa.user_id, sa.role, sa.full_name
  ) sub;

  -- ── peak hours ────────────────────────────────────────────────────
  select coalesce(jsonb_agg(sub.x order by sub.h), '[]'::jsonb) into _peak from (
    select jsonb_build_object('slot', case when t.h < 12 then 'Morning' when t.h < 17 then 'Afternoon' when t.h < 21 then 'Evening' else 'Late' end,
      'hour', t.h, 'orders', t.cnt, 'revenue', coalesce(t.rev, 0)) as x, t.h as h
    from (select extract(hour from created_at)::int as h, count(*) as cnt,
      coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) as rev
      from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1 and status not in ('cancelled') group by 1) t
  ) sub;

  -- ── ops + rates ───────────────────────────────────────────────────
  select coalesce(round(avg(extract(epoch from (ready_at - accepted_at)) / 60), 1), 0) into _prep
  from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
    and ready_at is not null and accepted_at is not null and status not in ('cancelled');
  select coalesce(round(100.0 * count(*) filter (where status = 'cancelled') / nullif(count(*), 0), 2), 0) into _cancel
  from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1;
  select coalesce(count(*) filter (where refunded_at is not null)::numeric / nullif(count(*), 0), 0) into _refund
  from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1;
  select coalesce(jsonb_agg(jsonb_build_object('method', coalesce(payment_method, 'Unknown'), 'amount_cents', rev * 100) order by rev desc), '[]'::jsonb) into _pmt
  from (select payment_method, sum(total_amount) as rev from public.orders
    where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1 and payment_status = 'paid' group by payment_method) p;
  select coalesce(round(avg(rev), 2), 0) into _ltv from (
    select customer_user_id, sum(total_amount) filter (where payment_status = 'paid') as rev
    from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1 and customer_user_id is not null group by customer_user_id
  ) sub;
  select coalesce(case when prev > 0 then round(100.0 * (curr - prev) / prev, 1) else 0 end, 0) into _growth from (
    select coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) as curr,
      (select coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) from public.orders
       where cafe_id = _cafe_id and created_at >= (_start - 7) and created_at < (_end - 7) + 1) as prev
    from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
  ) sub;
  select coalesce(jsonb_agg(jsonb_build_object('day', dow, 'revenue', rev, 'orders', cnt) order by dow), '[]'::jsonb) into _dow
  from (select extract(dow from created_at)::int as dow, count(*) as cnt,
    coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) as rev
    from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1 and status not in ('cancelled') group by 1) sub;
  select coalesce(count(*) filter (where checked_in_at is not null)::numeric / nullif(_dip, 0), 0) into _turnover
  from public.bookings where cafe_id = _cafe_id and booking_date between _start and _end
    and status in ('confirmed','checked_in','completed');
  select coalesce(jsonb_agg(sub.x order by sub.qty desc), '[]'::jsonb) into _top from (
    select jsonb_build_object('name', t.name, 'qty', t.qty, 'revenue', t.rev) as x, t.qty as qty
    from (select oi.name, sum(oi.quantity) as qty, sum(oi.quantity * oi.price) as rev
      from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.cafe_id = _cafe_id and o.created_at >= _start and o.created_at < _end + 1 and o.status not in ('cancelled')
      group by oi.name order by qty desc limit 5) t
  ) sub;

  -- ── table usage ───────────────────────────────────────────────────
  select coalesce(jsonb_agg(jsonb_build_object(
      'table_no', u.table_no, 'orders', u.cnt, 'revenue', u.rev,
      'avg_items', round(u.items / nullif(u.cnt, 0), 1), 'share', u.share)
    order by u.cnt desc), '[]'::jsonb) into _tables
  from (
    select t.*, round(100.0 * t.cnt / nullif(sum(t.cnt) over (), 0), 1) as share from (
      select o.table_no as table_no, count(*) as cnt,
        coalesce(sum(o.total_amount) filter (where o.payment_status = 'paid'), 0) as rev,
        sum(items.n) as items
      from public.orders o
      join lateral (select sum(oi.quantity) as n from public.order_items oi where oi.order_id = o.id) items on true
      where o.cafe_id = _cafe_id and o.table_no is not null
        and o.created_at >= _start and o.created_at < _end + 1 and o.status not in ('cancelled')
      group by o.table_no
    ) t
  ) u;

  -- ── customer behaviour ────────────────────────────────────────────
  select jsonb_build_object(
    'repeat_rate', coalesce(round(100.0 * rep.customers / nullif(total.customers, 0), 1), 0),
    'repeat_customers', rep.customers,
    'total_customers', total.customers,
    'top', coalesce((select jsonb_agg(jsonb_build_object('name', g.name, 'orders', g.cnt, 'spend', g.rev) order by g.rev desc)
      from (select coalesce(nullif(p.full_name, ''), 'Guest') as name, count(*) as cnt, sum(o.total_amount) as rev
        from public.orders o left join public.profiles p on p.user_id = o.customer_user_id
        where o.cafe_id = _cafe_id and o.created_at >= _start and o.created_at < _end + 1 and o.customer_user_id is not null
          and o.payment_status = 'paid'
        group by 1 order by rev desc limit 5) g), '[]'::jsonb),
    'churned_regulars', coalesce((select count(*) from (
      select o.customer_user_id from public.orders o
      where o.cafe_id = _cafe_id and o.customer_user_id is not null
        and o.created_at >= (_start - 60) and created_at < _start
        and o.customer_user_id not in (select customer_user_id from public.orders
            where cafe_id = _cafe_id and customer_user_id is not null and created_at >= _start)
      group by o.customer_user_id having count(*) >= 2) c), 0)
  ) into _customers
  from
    (select count(distinct customer_user_id) as customers from public.orders
     where cafe_id = _cafe_id and customer_user_id is not null and created_at >= _start and created_at < _end + 1) total,
    (select count(*) as customers from (
      select customer_user_id from public.orders
      where cafe_id = _cafe_id and customer_user_id is not null and created_at >= _start and created_at < _end + 1
      group by customer_user_id having count(*) >= 2) r) rep;

  -- ── menu performance ──────────────────────────────────────────────
  select coalesce(jsonb_agg(jsonb_build_object(
      'name', m.name, 'qty', m.qty, 'revenue', m.rev, 'available', m.available)
    order by m.qty desc), '[]'::jsonb) into _menu_perf
  from (
    select mi.name, coalesce(sum(oi.quantity), 0) as qty, coalesce(sum(oi.quantity * oi.price), 0) as rev,
      mi.available
    from public.menu_items mi
    left join public.order_items oi on oi.menu_item_id = mi.id
    left join public.orders o on o.id = oi.order_id and o.created_at >= _start and o.created_at < _end + 1
      and o.status not in ('cancelled') and o.cafe_id = _cafe_id
    where mi.cafe_id = _cafe_id
    group by mi.id, mi.name, mi.available
  ) m;

  -- ── operational pace + money leaks ────────────────────────────────
  select jsonb_build_object(
    'accept_minutes', coalesce((select round(avg(extract(epoch from (accepted_at - created_at)) / 60)::numeric, 1)
      from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
        and accepted_at is not null and status not in ('cancelled')), 0),
    'prep_minutes', coalesce((select round(avg(extract(epoch from (ready_at - accepted_at)) / 60)::numeric, 1)
      from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
        and ready_at is not null and accepted_at is not null and status not in ('cancelled')), 0),
    'serve_minutes', coalesce((select round(avg(extract(epoch from (served_at - ready_at)) / 60)::numeric, 1)
      from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
        and served_at is not null and ready_at is not null and status not in ('cancelled')), 0),
    'failed_payments', coalesce((select count(*) from public.orders
      where cafe_id = _cafe_id and payment_status = 'failed' and created_at >= _start and created_at < _end + 1), 0),
    'cancellations', coalesce((select count(*) from public.orders
      where cafe_id = _cafe_id and status = 'cancelled' and created_at >= _start and created_at < _end + 1), 0)
  ) into _ops;

  -- ── structured insights ────────────────────────────────────────────
  select coalesce(jsonb_agg(jsonb_build_object('kind', i.kind, 'severity', i.severity, 'title', i.title, 'detail', i.detail) order by i.ord), '[]'::jsonb) into _insights
  from (
    select 1 as ord, 'growth' as kind, (case when _growth >= 0 then 'good' else 'warn' end) as severity,
      case when _growth >= 0 then format('Revenue is up %s%% vs the previous 7 days', _growth) else format('Revenue is down %s%% vs the previous 7 days', abs(_growth)) end as title,
      'This period''s paid revenue against the immediately preceding 7 days.' as detail
    where _growth is distinct from 0
    union all
    select 2, 'growth', 'info',
      case when _prev_rev > 0 then
        format('vs previous %s days: %s%% revenue, %s%% orders',
          _days,
          round(100.0 * (_rev - _prev_rev) / _prev_rev, 1),
          case when _prev_orders > 0 then round(100.0 * (_orders - _prev_orders) / _prev_orders, 1) else 0 end)
      else format('No sales in the %s days before this period — nothing to compare against yet.', _days) end,
      'Same-length period directly before the selected range.' where true
    union all
    select 3, 'ops', 'warn', 'Average prep time is slow',
      format('Orders take %s min from accept to ready on average — over 10 min drives walk-outs.', _prep)
    where _prep > 10
    union all
    select 4, 'ops', 'warn', 'Cancellations are high',
      format('%s%% of orders were cancelled this period. Check the Orders page for patterns (item? time? table?).', _cancel)
    where _cancel > 5
    union all
    select 5, 'ops', 'warn', 'Payments failing',
      format('%s orders ended in failed payments — that''s money walked out the door. See Payments → Failed.', (_ops->>'failed_payments'))
    where (_ops->>'failed_payments')::int > 0
    union all
    select 6, 'menu', 'info', 'Menu items that never sold',
      format('%s available items had zero orders this period. Consider featuring or retiring them.',
        (select count(*) from jsonb_array_elements(_menu_perf) m where (m->>'qty')::int = 0 and (m->>'available')::bool))
    where (select count(*) from jsonb_array_elements(_menu_perf) m where (m->>'qty')::int = 0 and (m->>'available')::bool) > 0
    union all
    select 7, 'customers', 'warn', 'Regulars haven''t returned',
      format('%s customers who ordered 2+ times in the last 2 months haven''t been back this period. A small win-back offer could bring them in.', (_customers->>'churned_regulars'))
    where (_customers->>'churned_regulars')::int >= 3
    union all
    select 8, 'customers', 'good', 'Repeat business is strong',
      format('%s%% of your customers this period ordered more than once.', (_customers->>'repeat_rate'))
    where (_customers->>'repeat_rate')::numeric >= 30
    union all
    select 9, 'tables', 'info', 'Table QR orders',
      format('%s of %s orders came from table QR scans across %s tables.',
        (select coalesce(sum((x->>'orders')::int), 0) from jsonb_array_elements(_tables) x),
        _orders,
        (select count(*) from jsonb_array_elements(_tables)))
    where _tables is not null and jsonb_array_length(_tables) > 0
  ) i;

  return jsonb_build_object(
    'kpis', coalesce(_kpis, '{"orders":0,"revenue":0,"paid_orders":0,"pending_orders":0,"avg_ticket":0,"new_customers":0}'::jsonb),
    'compare', _compare,
    'series', coalesce(_series, '[]'::jsonb), 'top_items', coalesce(_top, '[]'::jsonb),
    'staff_performance', coalesce(_staff, '[]'::jsonb), 'peak_hours', coalesce(_peak, '[]'::jsonb),
    'avg_prep_time_minutes', coalesce(_prep, 0), 'cancellation_rate', coalesce(_cancel, 0),
    'customer_ltv', coalesce(_ltv, 0), 'week_growth', coalesce(_growth, 0),
    'dow_pattern', coalesce(_dow, '[]'::jsonb),
    'table_turnover_rate', coalesce(_turnover, 0), 'refund_rate', coalesce(_refund, 0),
    'revenue_by_payment_method', coalesce(_pmt, '[]'::jsonb),
    'table_usage', coalesce(_tables, '[]'::jsonb),
    'customers', _customers,
    'menu_performance', coalesce(_menu_perf, '[]'::jsonb),
    'ops', _ops,
    'insights', coalesce(_insights, '[]'::jsonb));
end $$;
create or replace function public.get_payments_dashboard(_cafe_id uuid, _start date, _end date)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _kpis jsonb; _series jsonb; _by_method jsonb; _pending jsonb; _refunds jsonb;
  _failed jsonb; _history jsonb; _history_total int; _recon jsonb;
  _p_limit int := 50;
begin
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then raise exception 'Not authorised'; end if;

  select jsonb_build_object(
    'gross_revenue', coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0),
    'refunded', coalesce(sum(refunded_amount) filter (where payment_status = 'refunded'), 0),
    'net_revenue', coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0)
                    - coalesce(sum(refunded_amount) filter (where payment_status = 'refunded'), 0),
    'paid_orders', count(*) filter (where payment_status = 'paid'),
    'pending_orders', count(*) filter (where payment_status = 'pending' and status not in ('cancelled')),
    'failed_orders', count(*) filter (where payment_status = 'failed'),
    'refund_count', count(*) filter (where payment_status = 'refunded'),
    'avg_ticket', coalesce(avg(total_amount) filter (where payment_status = 'paid'), 0),
    'success_rate', coalesce(round(100.0 * count(*) filter (where payment_status = 'paid')
      / nullif(count(*) filter (where payment_status in ('paid','failed','refunded')), 0), 1), 0))
  into _kpis from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1;

  select coalesce(jsonb_agg(jsonb_build_object('date', d::date,
      'revenue', coalesce(o.rev, 0), 'orders', coalesce(o.cnt, 0), 'failed', coalesce(o.failed, 0))
    order by d), '[]'::jsonb) into _series
  from generate_series(_start, _end, interval '1 day') d
  left join (select created_at::date as day,
    coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) as rev,
    count(*) filter (where payment_status = 'paid') as cnt,
    count(*) filter (where payment_status = 'failed') as failed
    from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1 group by 1) o
    on o.day = d::date;

  select coalesce(jsonb_agg(jsonb_build_object('method', coalesce(payment_method, 'unknown'), 'amount', amt, 'count', cnt)), '[]'::jsonb) into _by_method
  from (select payment_method, sum(total_amount) as amt, count(*) as cnt from public.orders
    where cafe_id = _cafe_id and payment_status = 'paid' and created_at >= _start and created_at < _end + 1 group by payment_method) m;

  select coalesce(jsonb_agg(row_to_json(p)), '[]'::jsonb) into _pending from (
    select id, customer_name, total_amount, created_at, source::text, table_no from public.orders
    where cafe_id = _cafe_id and payment_status = 'pending' and status not in ('cancelled')
    order by created_at desc limit _p_limit) p;

  select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into _refunds from (
    select id, customer_name, total_amount, refunded_amount, refunded_at, refund_id, refund_workflow_status
    from public.orders
    where cafe_id = _cafe_id and payment_status = 'refunded'
      and refunded_at >= _start and refunded_at < _end + 1
    order by refunded_at desc limit _p_limit) r;

  select coalesce(jsonb_agg(row_to_json(f)), '[]'::jsonb) into _failed from (
    select id, customer_name, customer_phone, total_amount, payment_method, created_at, source::text, table_no
    from public.orders
    where cafe_id = _cafe_id and payment_status = 'failed' and created_at >= _start and created_at < _end + 1
    order by created_at desc limit 100) f;

  select coalesce(jsonb_agg(row_to_json(h)), '[]'::jsonb) into _history
  from (select id, customer_name, total_amount, payment_method, payment_status::text,
      status::text as order_status, refunded_amount, created_at, paid_at, refunded_at,
      source::text, table_no, invoice_number
    from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1
    order by created_at desc limit 200) h;
  select count(*) into _history_total
  from public.orders where cafe_id = _cafe_id and created_at >= _start and created_at < _end + 1;

  select jsonb_build_object(
    'paid_unaccepted', coalesce((select jsonb_agg(row_to_json(x)) from (
      select id, customer_name, total_amount, created_at from public.orders
      where cafe_id = _cafe_id and payment_status = 'paid' and accepted_at is null
        and status not in ('cancelled') and created_at >= _start and created_at < _end + 1
      order by created_at desc limit 20) x), '[]'::jsonb),
    'paid_unaccepted_count', (select count(*) from public.orders
      where cafe_id = _cafe_id and payment_status = 'paid' and accepted_at is null
        and status not in ('cancelled') and created_at >= _start and created_at < _end + 1),
    'refunds_in_progress', (select count(*) from public.orders
      where cafe_id = _cafe_id and payment_status = 'refunded' and refund_workflow_status is not null
        and refund_workflow_status in ('requested','rejected')
        and refunded_at >= _start and refunded_at < _end + 1),
    'paid_then_cancelled', (select count(*) from public.orders
      where cafe_id = _cafe_id and status = 'cancelled' and payment_status = 'paid'
        and created_at >= _start and created_at < _end + 1),
    'failed_never_retried', (select count(*) from public.orders o
      where o.cafe_id = _cafe_id and o.payment_status = 'failed' and o.created_at >= _start and o.created_at < _end + 1
        and not exists (select 1 from public.orders o2 where o2.cafe_id = _cafe_id
          and o2.customer_user_id is not distinct from o.customer_user_id
          and o2.created_at > o.created_at and o2.created_at < o.created_at + interval '2 hours'
          and o2.payment_status = 'paid'))
  ) into _recon;

  return jsonb_build_object('kpis', _kpis, 'series', coalesce(_series, '[]'::jsonb),
    'by_method', _by_method, 'pending', _pending, 'refunds', _refunds,
    'failed', coalesce(_failed, '[]'::jsonb),
    'history', coalesce(_history, '[]'::jsonb), 'history_total', coalesce(_history_total, 0),
    'reconciliation', _recon);
end $$;

-- ── 2. Landing-page stats snapshot ─────────────────────────────────────────
create table if not exists public.platform_stats_snapshot (
  id integer primary key default 1 check (id = 1),
  stats jsonb not null,
  refreshed_at timestamptz not null default now()
);

-- Seed with one honest computation of the current counters.
insert into public.platform_stats_snapshot (stats)
select jsonb_build_object(
  'liveCafes', (select count(*) from public.cafes where onboarding_completed = true and accept_online_orders = true),
  'totalOrders', (select count(*) from public.orders),
  'completedOrders', (select count(*) from public.orders where status = 'completed'),
  'totalUsers', (select count(*) from public.profiles p join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'),
  'distinctCities', (select count(distinct city) from public.cafes where city is not null),
  'menuItems', (select count(*) from public.menu_items where available = true)
)
on conflict (id) do nothing;

-- Service/trusted refresh (maintenance-tick calls this on every pass).
create or replace function public.refresh_platform_stats_snapshot()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _stats jsonb;
begin
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  update public.platform_stats_snapshot set
    stats = jsonb_build_object(
      'liveCafes', (select count(*) from public.cafes where onboarding_completed = true and accept_online_orders = true),
      'totalOrders', (select count(*) from public.orders),
      'completedOrders', (select count(*) from public.orders where status = 'completed'),
      'totalUsers', (select count(*) from public.profiles p join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'),
      'distinctCities', (select count(distinct city) from public.cafes where city is not null),
      'menuItems', (select count(*) from public.menu_items where available = true)),
    refreshed_at = now()
  where id = 1
  returning stats into _stats;

  return _stats;
end $$;

-- Public landing RPC: serves the snapshot, refreshing it at most once per
-- 60s platform-wide (advisory lock prevents a tab dogpile). An anon caller
-- can no longer force full-table scans by hammering the endpoint; a failed
-- refresh serves the stale snapshot rather than erroring the landing page.
create or replace function public.get_public_platform_stats()
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  _snap record;
  _stats jsonb;
begin
  select * into _snap from public.platform_stats_snapshot where id = 1;
  if _snap is null then
    -- Missing snapshot (should not happen): build it once.
    insert into public.platform_stats_snapshot (stats)
    select jsonb_build_object(
      'liveCafes', (select count(*) from public.cafes where onboarding_completed = true and accept_online_orders = true),
      'totalOrders', (select count(*) from public.orders),
      'completedOrders', (select count(*) from public.orders where status = 'completed'),
      'totalUsers', (select count(*) from public.profiles p join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'),
      'distinctCities', (select count(distinct city) from public.cafes where city is not null),
      'menuItems', (select count(*) from public.menu_items where available = true))
    on conflict (id) do update set stats = excluded.stats, refreshed_at = now()
    returning stats into _stats;
    return _stats;
  end if;

  if _snap.refreshed_at <= now() - interval '60 seconds' then
    if pg_try_advisory_lock(hashtext('platform_stats_snapshot_refresh')) then
      begin
        -- Re-check freshness under the lock: another backend may have won.
        -- The compute lives HERE (no separate anon-callable helper — that
        -- would re-open the hammer-the-endpoint recompute vector this cache
        -- exists to close). A failed refresh serves the previous snapshot.
        select refreshed_at into _snap.refreshed_at from public.platform_stats_snapshot where id = 1;
        if _snap.refreshed_at <= now() - interval '60 seconds' then
          update public.platform_stats_snapshot set
            stats = jsonb_build_object(
              'liveCafes', (select count(*) from public.cafes where onboarding_completed = true and accept_online_orders = true),
              'totalOrders', (select count(*) from public.orders),
              'completedOrders', (select count(*) from public.orders where status = 'completed'),
              'totalUsers', (select count(*) from public.profiles p join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'),
              'distinctCities', (select count(distinct city) from public.cafes where city is not null),
              'menuItems', (select count(*) from public.menu_items where available = true)),
            refreshed_at = now()
          where id = 1
          returning stats into _stats;
        end if;
      exception when others then
        null; -- keep serving the previous snapshot
      end;
      perform pg_advisory_unlock(hashtext('platform_stats_snapshot_refresh'));
    end if;
  end if;

  if _stats is null then
    select stats into _stats from public.platform_stats_snapshot where id = 1;
  end if;
  return _stats;
end $$;

-- ── 4. "First order" notification — bounded exists, not lifetime count ─────
create or replace function public.notify_owner_new_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _owner uuid; _is_first boolean;
begin
  select owner_user_id into _owner from public.cafes where id = new.cafe_id;
  if _owner is null then return new; end if;
  insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  values (_owner, new.cafe_id, 'new_order', 'New order from ' || new.customer_name,
    'Total: ' || new.total_amount::text, new.id);
  if new.customer_user_id is not null then
    -- This trigger runs AFTER INSERT, so the new row is already visible:
    -- "first order" ⇔ no PRIOR order by this customer at this cafe. The old
    -- count(*) = 1 scanned the customer's entire order history inside the
    -- order-insert transaction.
    select not exists (
      select 1 from public.orders
      where cafe_id = new.cafe_id and customer_user_id = new.customer_user_id
        and id <> new.id
    ) into _is_first;
    if _is_first then
      insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
      values (_owner, new.cafe_id, 'new_customer', 'New customer joined',
        new.customer_name || ' placed their first order', new.customer_user_id);
    end if;
  end if;
  insert into public.activity_logs (cafe_id, message, kind)
  values (new.cafe_id, 'New order from ' || new.customer_name, 'order');
  return new;
end $$;

-- ── 5. KDS heartbeat throttle ──────────────────────────────────────────────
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

-- ── ACLs / comments ────────────────────────────────────────────────────────
grant execute on function public.refresh_platform_stats_snapshot() to anon, authenticated;

comment on table public.platform_stats_snapshot is
  'Single-row cache behind the public landing stats. Refreshed at most once per 60s (advisory-lock guarded) by get_public_platform_stats and proactively by maintenance-tick.';
comment on function public.get_public_platform_stats() is
  'Anon-safe aggregate landing counters served from platform_stats_snapshot — at most one full recompute per 60s platform-wide, stale-served on refresh failure.';
comment on function public.refresh_platform_stats_snapshot() is
  'Service/trusted: recompute the landing-stats snapshot. Called by maintenance-tick.';
comment on function public.notify_owner_new_order() is
  'AFTER INSERT on orders. First-order check is a bounded exists() over idx_orders_cafe_customer (was an unbounded lifetime count inside the insert transaction).';

notify pgrst, 'reload schema';
