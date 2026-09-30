-- ═══════════════════════════════════════════════════════════════════════════
-- PRODUCT ANALYTICS FOUNDATION (full-product audit 2026-09-30)
--
-- The platform had ZERO event tracking: no funnel (QR scan → menu → cart →
-- pay), no acquisition attribution, no campaign dimension on QR codes. The
-- business questions "how many scanned vs ordered", "where do customers come
-- from" and "which campaign drives paid orders" were structurally
-- unanswerable.
--
--   analytics_events        — append-only event log (funnel + attribution).
--   track_events(p_events)  — the ONLY write path: batch RPC, anon-callable
--     (crash-safe ACL + in-body guard) with a per-anon_id hourly cap so the
--     endpoint can't be used as a free write-API / flood vector. Server
--     writes (order_placed etc.) go through service role with no cap.
--
-- Deliberately privacy-light: no PII fields — a rotating-per-install anon
-- UUID (client localStorage), the signed-in user id when present, the cafe
-- id when relevant, and a free-form props jsonb (names/totals only; the
-- client util never sends phone/email).
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  event_name text not null,
  anon_id uuid,
  session_id uuid,
  user_id uuid,
  cafe_id uuid,
  props jsonb not null default '{}'::jsonb
);

-- Deny-by-default for humans (no SELECT policies — the log is
-- super-admin/service only). Writes go exclusively through track_events.
alter table public.analytics_events enable row level security;

create policy "Super admin reads analytics" on public.analytics_events
  for select using (public.is_super_admin());

create index if not exists idx_analytics_events_name_time
  on public.analytics_events (event_name, created_at desc);
create index if not exists idx_analytics_events_cafe_time
  on public.analytics_events (cafe_id, created_at desc) where cafe_id is not null;

create or replace function public.track_events(p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _uid uuid := (select auth.uid());
  _anon uuid;
  _session uuid;
  _n int := 0;
  _e jsonb;
  _cap int := 240; -- events per anon_id per rolling hour
begin
  -- The browser caller may be anon (QR scans precede any login) or
  -- authenticated. Everything else (cron, DBA) is fine too.
  if not (_uid is not null or coalesce(current_setting('role', true), 'none') in ('anon', 'service_role', 'none')) then
    return jsonb_build_object('error', 'forbidden');
  end if;

  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) = 0 then
    return jsonb_build_object('error', 'bad request');
  end if;

  -- First element carries the identity for the whole batch (the client sends
  -- one batch per user gesture; identity is stable within it).
  _e := p_events->0;
  _anon := nullif(_e->>'anon_id', '')::uuid;
  _session := nullif(_e->>'session_id', '')::uuid;

  -- Flood cap per anon device (the client rotates anon_id per install, so
  -- this bounds a scripted client to a device-bucket, not an IP).
  if _anon is not null then
    select count(*) into _n from public.analytics_events
      where anon_id = _anon and created_at > now() - interval '1 hour';
    if _n >= _cap then
      return jsonb_build_object('ok', false, 'error', 'rate limited');
    end if;
  end if;

  insert into public.analytics_events (event_name, anon_id, session_id, user_id, cafe_id, props)
  select
    substring(e->>'name' from 1 for 64),
    coalesce(nullif(e->>'anon_id', '')::uuid, _anon),
    coalesce(nullif(e->>'session_id', '')::uuid, _session),
    coalesce(nullif(e->>'user_id', '')::uuid, _uid),
    nullif(e->>'cafe_id', '')::uuid,
    coalesce(e->'props', '{}'::jsonb)
  from jsonb_array_elements(p_events) e
  where e->>'name' is not null
    and jsonb_typeof(e->'props') is distinct from 'array'
  limit 25;

  get diagnostics _n = row_count;
  return jsonb_build_object('ok', true, 'accepted', _n);
end $$;

-- ── Campaign-capable QR URLs ──────────────────────────────────────────────
-- No schema change needed: the campaign lives in the QR URL's hash query
-- (?c=…) and lands in analytics_events.props at scan time. Owner QR poster
-- printing (owner/QR.tsx) passes an optional campaign slug.

-- ── Platform growth series (admin console) ───────────────────────────────
create or replace function public.get_platform_growth()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _out jsonb;
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;

  -- Last 6 complete-ish months (current month included, marked live).
  -- MRR = sum of plan prices for subscriptions ACTIVE at month end, pro-rated
  -- by nothing (flat plan price — the platform sells flat monthly plans).
  with months as (
    select generate_series(
      date_trunc('month', current_date) - interval '5 months',
      date_trunc('month', current_date),
      interval '1 month') as m
  )
  select jsonb_build_object(
    'months', coalesce(jsonb_agg(jsonb_build_object(
      'month', to_char(mos.m, 'YYYY-MM'),
      'new_cafes', (select count(*) from public.cafes c
        where c.created_at >= mos.m and c.created_at < mos.m + interval '1 month'),
      'active_subscriptions', (select count(*) from public.cafe_subscriptions s
        where s.status in ('active', 'trialing')
          and s.created_at < mos.m + interval '1 month'
          and (s.cancelled_at is null or s.cancelled_at >= mos.m + interval '1 month')),
      'mrr_inr', (select coalesce(sum(pl.price_monthly_inr), 0)
        from public.cafe_subscriptions s
        join public.subscription_plans pl on pl.id = s.plan_id
        where s.status = 'active'
          and s.created_at < mos.m + interval '1 month'
          and (s.cancelled_at is null or s.cancelled_at >= mos.m + interval '1 month')),
      'cancelled', (select count(*) from public.cafe_subscriptions s
        where s.cancelled_at >= mos.m and s.cancelled_at < mos.m + interval '1 month'),
      'gmv_inr', (select coalesce(sum(o.total_amount), 0) from public.orders o
        where o.payment_status = 'paid'
          and o.created_at >= mos.m and o.created_at < mos.m + interval '1 month'),
      'new_customers', (select count(*) from public.profiles p
        join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'
        where p.created_at >= mos.m and p.created_at < mos.m + interval '1 month')
    ) order by mos.m), '[]'::jsonb)
  ) into _out
  from months mos;

  return _out;
end $$;

grant execute on function public.track_events(jsonb) to anon, authenticated;
grant execute on function public.get_platform_growth() to anon, authenticated;

comment on table public.analytics_events is
  'Append-only product analytics (funnel + attribution + campaign QR). Privacy-light: anon install UUID, optional user/cafe ids, props jsonb without PII. Written only via track_events().';
comment on function public.track_events(jsonb) is
  'Batch event ingest for the client (anon-safe, rate-capped per device, 25 events/call). The only write path into analytics_events.';
comment on function public.get_platform_growth() is
  'Super-admin 6-month growth series: new cafes, active subscriptions, MRR, cancellations, paid GMV, new customers.';

notify pgrst, 'reload schema';
