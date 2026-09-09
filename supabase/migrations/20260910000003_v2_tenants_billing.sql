-- ============================================================================
-- Backend v2 — Migration 03: tenants, SaaS billing, per-cafe payments
-- ============================================================================
-- cafes / cafes_safe / subscription_plans / cafe_subscriptions / billing_events
-- / platform_settings / cafe_payment_accounts (NEW: per-cafe Razorpay).
--
-- DECISION LOG:
--   * cafes.razorpay_key_id / razorpay_key_secret are DROPPED (dead in v1 —
--     the platform account was used for everything). Per-cafe keys live in
--     cafe_payment_accounts with column-level secrecy; see below.
--   * Money law: orders.total_amount is INR (numeric rupees). Paise conversion
--     happens ONLY inside edge functions (×100 to Razorpay, ÷100 back).
--   * Subscription gating: can_accept_orders is the money gate (orders);
--     can_accept_bookings (NEW) gates reservations the same way — v1 let
--     cancelled cafes keep taking bookings.
--   * plan_id is promoted on webhook 'activated' ONLY (v1 law, kept).
--   * billing_events dedupes on (razorpay_payment_id, event_type) — webhook
--     retries are idempotent at the event level.
--   * platform_stats_cache MV is NOT rebuilt (dead weight; the RPC does live
--     counts since 2026-09-06). mv_cafe_daily_stats stays (analytics).
-- ============================================================================

create table public.cafes (
  id uuid default gen_random_uuid() not null,
  slug text not null,
  name text not null,
  email text,
  phone text,
  address text,
  city text,
  state text,
  country text,
  logo_url text,
  banner_url text,
  description text,
  currency text default 'INR' not null,
  timezone text default 'Asia/Kolkata' not null,
  opening_hours jsonb default '{}' not null,
  seating_capacity integer default 0 not null,
  slot_capacity integer default 4 not null,
  tax_rate numeric default 0 not null,
  points_per_currency numeric default 0.1 not null,
  accept_online_orders boolean default false not null,
  accept_reservations boolean default false not null,
  table_ordering_enabled boolean default false not null,
  loyalty_enabled boolean default true not null,
  sound_alerts_enabled boolean default true not null,
  onboarding_completed boolean default false not null,
  owner_user_id uuid,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  razorpay_mode text default 'test' not null,
  kds_pairing_code text,
  kds_pin_hash text,
  kds_pairing_code_set_at timestamptz,
  stuck_unaccepted_minutes integer default 2 not null,
  stuck_kitchen_minutes integer default 10 not null,
  stuck_ready_minutes integer default 5 not null,
  eta_presets integer[] default array[5,10,15,20,30] not null,
  gstin text,
  table_management_enabled boolean default false not null,
  cash_drawer_enabled boolean default false not null,
  operational_alerts_enabled boolean default true not null,
  order_modification_window_minutes integer default 5 not null,
  feedback_enabled boolean default true not null,
  referral_reward_points integer default 100 not null,
  auto_response_feedback boolean default false not null,
  feedback_thank_you_message text default 'Thank you for your feedback!' not null,
  analytics_enabled boolean default true not null,
  export_enabled boolean default true not null,
  realtime_metrics_enabled boolean default true not null,
  data_retention_days integer default 365 not null,
  table_qr_codes_enabled boolean default true not null,
  split_bill_enabled boolean default true not null,
  order_timer_enabled boolean default true not null,
  staff_metrics_enabled boolean default true not null,
  staff_runner_enabled boolean default true not null,
  kds_enabled boolean default true not null,
  booking_duration_minutes integer default 90 not null,
  no_show_grace_count integer default 1 not null,
  no_show_fee_inr numeric(10,2) default 0 not null,
  avg_visit_minutes integer default 90 not null,
  quiet_hours jsonb,
  constraint cafes_pkey primary key (id),
  constraint cafes_slug_key unique (slug),
  constraint cafes_owner_user_id_fkey
    foreign key (owner_user_id) references auth.users(id) on delete set null
);

comment on table public.cafes is
  'Domain: core. The multi-tenant root. Contains KDS pairing secrets (kds_pin_hash) — anon reads go through cafes_safe. Payment keys live in cafe_payment_accounts, NOT here.';

-- Public-safe cafe view: excludes owner_user_id, kds_pin_hash, kds_pairing_code.
-- Owner-view (no security_invoker) BY DESIGN: anon reads must see cafes with
-- onboarding_completed data without RLS recursion; the view simply does not
-- expose the secret columns (v1 2026-09-07 decision, kept).
create view public.cafes_safe as
select
  id, slug, name, email, phone, address, city, state, country, logo_url,
  banner_url, description, currency, timezone, opening_hours, seating_capacity,
  slot_capacity, tax_rate, points_per_currency, accept_online_orders,
  accept_reservations, table_ordering_enabled, loyalty_enabled,
  sound_alerts_enabled, onboarding_completed, created_at, updated_at,
  razorpay_mode, kds_pairing_code_set_at, stuck_unaccepted_minutes,
  stuck_kitchen_minutes, stuck_ready_minutes, eta_presets, gstin,
  table_management_enabled, cash_drawer_enabled, operational_alerts_enabled,
  order_modification_window_minutes, feedback_enabled, referral_reward_points,
  auto_response_feedback, feedback_thank_you_message, analytics_enabled,
  export_enabled, realtime_metrics_enabled, data_retention_days,
  table_qr_codes_enabled, split_bill_enabled, order_timer_enabled,
  staff_metrics_enabled, staff_runner_enabled, kds_enabled,
  booking_duration_minutes, no_show_grace_count, no_show_fee_inr,
  avg_visit_minutes
from public.cafes;

comment on view public.cafes_safe is
  'Public-safe cafe projection. Excludes owner_user_id, kds_pin_hash, kds_pairing_code. Used by menu/Discover/booking pages and all anon-readable cafe data.';

-- ─── Per-cafe payment accounts (NEW in v2) ────────────────────────────────
-- A cafe can bring its own Razorpay account for FOOD money. The platform
-- keys (env secrets on the edge functions) remain the fallback: an order is
-- charged against the cafe's own account when this row is fully configured,
-- else the platform account. SaaS subscriptions are ALWAYS platform-billed.
-- Secrets are column-level protected: owners can write key_id (readable back
-- for a "configured" indicator) and the secrets (write-only); service role
-- reads everything (the edge-function resolver). No anon surface.

create table public.cafe_payment_accounts (
  cafe_id uuid not null,
  razorpay_key_id text,
  razorpay_key_secret text,
  razorpay_webhook_secret text,
  configured_at timestamptz,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint cafe_payment_accounts_pkey primary key (cafe_id),
  constraint cafe_payment_accounts_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint cafe_payment_accounts_configured_check
    check (
      (razorpay_key_id is null and razorpay_key_secret is null and razorpay_webhook_secret is null)
      or (razorpay_key_id is not null and length(razorpay_key_id) > 0
          and razorpay_key_secret is not null and length(razorpay_key_secret) > 0)
    )
);

comment on table public.cafe_payment_accounts is
  'Per-cafe Razorpay account for food money. All three columns set = cafe charges its own account; otherwise the platform account (edge env) is used. Secrets never readable by the owner or anon.';

-- ─── SaaS billing ─────────────────────────────────────────────────────────

create table public.subscription_plans (
  id uuid default gen_random_uuid() not null,
  code text not null,
  name text not null,
  description text,
  price_monthly_inr integer not null,
  price_yearly_inr integer,
  features jsonb default '[]' not null,
  max_locations integer default 1 not null,
  max_customers integer,
  is_active boolean default true not null,
  display_order integer default 0 not null,
  razorpay_plan_id text,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint subscription_plans_pkey primary key (id),
  constraint subscription_plans_code_key unique (code)
);

comment on table public.subscription_plans is 'Pricing tiers. Editable by super_admin.';

create table public.cafe_subscriptions (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  plan_id uuid,
  status public.subscription_status default 'trialing' not null,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean default false not null,
  past_due_since timestamptz,
  cancelled_at timestamptz,
  paused_at timestamptz,
  paused_reason text,
  razorpay_subscription_id text,
  razorpay_customer_id text,
  notes text,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  subscribed_price_monthly_inr integer,
  constraint cafe_subscriptions_pkey primary key (id),
  constraint cafe_subscriptions_cafe_id_key unique (cafe_id),
  constraint cafe_subscriptions_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint cafe_subscriptions_plan_id_fkey
    foreign key (plan_id) references public.subscription_plans(id) on delete set null
);

comment on column public.cafe_subscriptions.subscribed_price_monthly_inr is
  'Price (₹/mo) frozen at Razorpay activation. NULL = subscription never activated.';

create table public.billing_events (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid,
  subscription_id uuid,
  event_type text not null,
  amount_inr integer,
  razorpay_payment_id text,
  razorpay_subscription_id text,
  raw jsonb default '{}' not null,
  created_at timestamptz default now() not null,
  constraint billing_events_pkey primary key (id),
  constraint billing_events_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete set null,
  constraint billing_events_subscription_id_fkey
    foreign key (subscription_id) references public.cafe_subscriptions(id) on delete set null,
  -- Webhook idempotency: Razorpay retries must not double-log an event.
  constraint billing_events_payment_event_key
    unique (razorpay_payment_id, event_type)
);

comment on table public.billing_events is
  'Append-only audit log of subscription/billing events. Never updated, never deleted. Deduped on (razorpay_payment_id, event_type) — the webhook idempotency key.';

create table public.platform_settings (
  key text not null,
  value jsonb not null,
  description text,
  updated_at timestamptz default now() not null,
  updated_by uuid,
  constraint platform_settings_pkey primary key (key)
);

comment on table public.platform_settings is 'Global platform configuration. Editable only by super_admin.';

-- ─── Subscription gating (the money chokepoint) ───────────────────────────

create or replace function public.can_accept_orders(_cafe_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _status public.subscription_status;
  _trial_ends timestamptz;
  _past_due_since timestamptz;
  _grace_days integer;
begin
  select status, trial_ends_at, past_due_since
    into _status, _trial_ends, _past_due_since
  from public.cafe_subscriptions
  where cafe_id = _cafe_id;

  -- Fail closed: no subscription row = no orders allowed
  if not found then return false; end if;

  if _status in ('cancelled', 'paused') then return false; end if;

  if _status = 'trialing' then
    return _trial_ends is null or _trial_ends > now();
  end if;

  if _status = 'active' then return true; end if;

  if _status = 'past_due' then
    select coalesce((value->>'days')::int, 7) into _grace_days
    from public.platform_settings where key = 'past_due_grace_days';
    if _grace_days is null then _grace_days := 7; end if;
    return _past_due_since is null
      or (now() - _past_due_since) < (_grace_days || ' days')::interval;
  end if;

  return false;
end $$;

-- NEW in v2: reservations gate on the same lifecycle. v1 only gated orders —
-- a cancelled cafe could keep taking bookings.
create or replace function public.can_accept_bookings(_cafe_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return public.can_accept_orders(_cafe_id);
end $$;

create or replace function public.enforce_subscription_gate()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.can_accept_orders(new.cafe_id) then
    raise exception 'This cafe is not accepting orders right now.'
      using errcode = 'check_violation', hint = 'Subscription expired or paused.';
  end if;
  return new;
end $$;

-- ─── Trial seeding + default tables on cafe creation ─────────────────────

create or replace function public.cafe_create_default_subscription()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _trial_days integer;
begin
  select coalesce((value->>'days')::int, 14) into _trial_days
  from public.platform_settings where key = 'trial_days';
  if _trial_days is null then _trial_days := 14; end if;

  insert into public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at)
  values (new.id, 'trialing', now(), now() + (_trial_days || ' days')::interval)
  on conflict (cafe_id) do nothing;

  return new;
end $$;

create or replace function public.seed_default_tables_for_cafe()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.tables (cafe_id, table_number, table_name, capacity, status, location_description, notes)
  select
    new.id, seed.tnum, seed.tname, seed.cap, 'available', seed.loc, null
  from (values
    ('T1', 'Window seat',  2, 'Near the front window'),
    ('T2', 'Cozy corner',  2, 'Quiet corner booth'),
    ('T3', 'Center table', 4, 'Open seating in the middle'),
    ('T4', 'Group table',  6, 'Larger table for groups')
  ) as seed(tnum, tname, cap, loc)
  where not exists (select 1 from public.tables t where t.cafe_id = new.id);
  return new;
end $$;

create trigger trg_cafe_create_subscription
after insert on public.cafes
for each row execute function public.cafe_create_default_subscription();

create trigger trg_seed_default_tables
after insert on public.cafes
for each row execute function public.seed_default_tables_for_cafe();

-- Plan price change invalidates the cached Razorpay plan id (must be
-- re-created lazily at next checkout with the new price).
create or replace function public.subscription_plans_price_change()
returns trigger
language plpgsql
set search_path to 'public', 'extensions'
as $$
begin
  if (new.price_monthly_inr is distinct from old.price_monthly_inr)
     or (new.price_yearly_inr is distinct from old.price_yearly_inr) then
    new.razorpay_plan_id := null;
  end if;
  return new;
end $$;

create trigger trg_subscription_plans_price_change
before update on public.subscription_plans
for each row execute function public.subscription_plans_price_change();

-- ─── Lifecycle sweep (pg_cron / manual) ───────────────────────────────────

create or replace function public.sweep_subscription_lifecycle()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare _count integer;
begin
  -- Guard BEFORE any table access. Admits service_role (edge/maintenance)
  -- and role='none' (pg_cron scheduler / DBA sessions). PostgREST sessions
  -- always carry role anon/authenticated → rejected.
  if current_setting('role', true) not in ('service_role', 'none') then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  -- Expired trials -> past_due. The functional gate already checked
  -- trial_end_at directly; this keeps the status column truthful for the UI.
  with expired as (
    update public.cafe_subscriptions
    set status = 'past_due', past_due_since = coalesce(past_due_since, now()), updated_at = now()
    where status = 'trialing' and trial_ends_at is not null and trial_ends_at < now()
    returning cafe_id, past_due_since
  )
  select count(*) into _count from expired;

  -- Dunning: notify owners whose subscription entered past_due within the
  -- last hour (the sweep is hourly, so this fires exactly once).
  insert into public.notifications (cafe_id, owner_user_id, kind, title, body)
  select s.cafe_id, c.owner_user_id, 'billing', 'Payment failed — action needed',
    'Your CafeBoost subscription payment failed and orders are paused. Update your payment method from Billing to resume.'
  from public.cafe_subscriptions s
  join public.cafes c on c.id = s.cafe_id
  where s.status = 'past_due'
    and s.past_due_since > now() - interval '1 hour'
    and not exists (
      select 1 from public.notifications n
      where n.cafe_id = s.cafe_id and n.kind = 'billing'
        and n.created_at > s.past_due_since - interval '1 hour'
    );

  return _count;
end $$;

-- ─── Owner subscription view (multi-cafe owners see their first cafe; the
-- frontend takes row 1 — same as v1) ────────────────────────────────────────

create or replace function public.get_my_subscription()
returns table(
  subscription_id uuid, cafe_id uuid, status public.subscription_status,
  plan_code text, plan_name text, price_monthly_inr integer,
  subscribed_price_monthly_inr integer, trial_started_at timestamptz,
  trial_ends_at timestamptz, current_period_end timestamptz,
  past_due_since timestamptz, cancel_at_period_end boolean,
  trial_days_remaining integer, grace_days_remaining integer,
  can_accept_orders boolean
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _grace_days integer;
begin
  select coalesce((value->>'days')::int, 7) into _grace_days
  from public.platform_settings where key = 'past_due_grace_days';
  if _grace_days is null then _grace_days := 7; end if;

  return query
  select
    s.id, s.cafe_id, s.status, p.code, p.name, p.price_monthly_inr,
    s.subscribed_price_monthly_inr, s.trial_started_at, s.trial_ends_at,
    s.current_period_end, s.past_due_since, s.cancel_at_period_end,
    case when s.trial_ends_at is null then null
         else greatest(0, extract(day from s.trial_ends_at - now())::int)
    end as trial_days_remaining,
    case when s.past_due_since is null then null
         else greatest(0, _grace_days - extract(day from now() - s.past_due_since)::int)
    end as grace_days_remaining,
    public.can_accept_orders(s.cafe_id) as can_accept_orders
  from public.cafe_subscriptions s
  left join public.subscription_plans p on p.id = s.plan_id
  join public.cafes c on c.id = s.cafe_id
  where c.owner_user_id = auth.uid()
  limit 1;
end $$;

-- ─── Admin RPCs (super_admin only) ───────────────────────────────────────

create or replace function public.admin_extend_trial(_cafe_id uuid, _days integer)
returns public.cafe_subscriptions
language plpgsql
security definer
set search_path to 'public'
as $$
declare _sub public.cafe_subscriptions;
begin
  if not public.is_super_admin() then
    raise exception 'super_admin only' using errcode = 'insufficient_privilege';
  end if;
  if _days <= 0 or _days > 365 then raise exception 'days must be 1..365'; end if;

  update public.cafe_subscriptions
     set trial_ends_at = coalesce(trial_ends_at, now()) + (_days || ' days')::interval,
         status = 'trialing',
         past_due_since = null
   where cafe_id = _cafe_id
   returning * into _sub;

  insert into public.billing_events(cafe_id, subscription_id, event_type, raw)
  values (_cafe_id, _sub.id, 'admin.trial_extended',
          jsonb_build_object('days', _days, 'admin_user_id', auth.uid()));
  return _sub;
end $$;

create or replace function public.admin_set_subscription_status(
  _cafe_id uuid, _new_status public.subscription_status, _reason text default null
)
returns public.cafe_subscriptions
language plpgsql
security definer
set search_path to 'public'
as $$
declare _sub public.cafe_subscriptions;
begin
  if not public.is_super_admin() then
    raise exception 'super_admin only' using errcode = 'insufficient_privilege';
  end if;

  update public.cafe_subscriptions
     set status = _new_status,
         paused_at = case when _new_status = 'paused' then now() else null end,
         paused_reason = case when _new_status = 'paused' then _reason else null end,
         cancelled_at = case when _new_status = 'cancelled' then now() else cancelled_at end,
         past_due_since = case when _new_status = 'past_due' then now() else null end
   where cafe_id = _cafe_id
   returning * into _sub;

  insert into public.billing_events(cafe_id, subscription_id, event_type, raw)
  values (_cafe_id, _sub.id, 'admin.status_change',
          jsonb_build_object('new_status', _new_status, 'reason', _reason, 'admin_user_id', auth.uid()));
  return _sub;
end $$;

-- ─── Per-cafe payment account RPCs (owner-facing) ─────────────────────────
-- The Settings "Payments" card uses these: save keys (write-only secrets),
-- read back only a configured indicator + the key_id (public in Razorpay
-- checkout anyway).

create or replace function public.set_cafe_payment_account(
  _razorpay_key_id text, _razorpay_key_secret text, _razorpay_webhook_secret text
)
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

  select id into _cafe_id from public.cafes
  where owner_user_id = _u order by created_at asc limit 1;
  if _cafe_id is null then raise exception 'You must own a cafe first'; end if;

  if _razorpay_key_id is null and _razorpay_key_secret is null and _razorpay_webhook_secret is null then
    -- clearing everything: remove the account
    delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
    return jsonb_build_object('configured', false);
  end if;

  if coalesce(length(btrim(_razorpay_key_id)), 0) = 0
     or coalesce(length(btrim(_razorpay_key_secret)), 0) = 0 then
    return jsonb_build_object('error', 'Both key id and key secret are required');
  end if;

  insert into public.cafe_payment_accounts
    (cafe_id, razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret, configured_at)
  values (_cafe_id, btrim(_razorpay_key_id), btrim(_razorpay_key_secret),
          nullif(btrim(coalesce(_razorpay_webhook_secret, '')), ''), now())
  on conflict (cafe_id) do update set
    razorpay_key_id = excluded.razorpay_key_id,
    razorpay_key_secret = excluded.razorpay_key_secret,
    razorpay_webhook_secret = excluded.razorpay_webhook_secret,
    configured_at = now(),
    updated_at = now();

  return jsonb_build_object('configured', true, 'key_id', btrim(_razorpay_key_id));
end $$;

create or replace function public.get_cafe_payment_account()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _r record;
begin
  if _u is null then raise exception 'Not signed in'; end if;

  select a.* into _r
  from public.cafe_payment_accounts a
  join public.cafes c on c.id = a.cafe_id
  where c.owner_user_id = _u
  order by c.created_at asc
  limit 1;

  -- Never return secrets — only the public key id + configured state.
  if _r is null or _r.cafe_id is null then
    return jsonb_build_object('configured', false);
  end if;
  return jsonb_build_object(
    'configured', true,
    'key_id', _r.razorpay_key_id,
    'has_webhook_secret', _r.razorpay_webhook_secret is not null,
    'configured_at', _r.configured_at
  );
end $$;

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.cafes enable row level security;
alter table public.cafe_payment_accounts enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.cafe_subscriptions enable row level security;
alter table public.billing_events enable row level security;
alter table public.platform_settings enable row level security;

-- cafes: owner manages own; super_admin all. Insert allowed for a signed-in
-- user creating their first cafe (they must set owner_user_id = themselves).
create policy "Owner manage own cafe" on public.cafes
  for all using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));

create policy "Super admin all cafes" on public.cafes
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

create policy "cafes_owner_insert" on public.cafes
  for insert to authenticated
  with check ((select auth.uid()) = owner_user_id);

-- cafe_payment_accounts: NO direct table policies for browser roles — all
-- access is via the two SECURITY DEFINER RPCs above (which enforce ownership
-- internally). Deny-by-default with zero policies for anon/authenticated.

create policy "Public read active plans" on public.subscription_plans
  for select using (is_active = true);

create policy "Super admin manage plans" on public.subscription_plans
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

-- cafe_subscriptions: owner reads own (via cafe ownership); super_admin all.
-- No owner INSERT/UPDATE — lifecycle is owned by triggers, webhooks, admins.
create policy "Owner reads own" on public.cafe_subscriptions
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Super admin all" on public.cafe_subscriptions
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

create policy "Owner reads own billing" on public.billing_events
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Super admin reads billing" on public.billing_events
  for select using (public.is_super_admin());

create policy "Super admin manage settings" on public.platform_settings
  for all using (public.is_super_admin())
  with check (public.is_super_admin());

-- ─── Triggers ─────────────────────────────────────────────────────────────

create trigger trg_cafes_set_updated_at
before update on public.cafes
for each row execute function public.set_updated_at();

create trigger trg_cafe_payment_accounts_set_updated_at
before update on public.cafe_payment_accounts
for each row execute function public.set_updated_at();

create trigger trg_subscription_plans_updated_at
before update on public.subscription_plans
for each row execute function public.set_updated_at();

create trigger trg_cafe_subscriptions_updated_at
before update on public.cafe_subscriptions
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
