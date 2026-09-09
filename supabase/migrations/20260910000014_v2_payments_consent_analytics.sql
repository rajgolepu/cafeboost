-- ============================================================================
-- Backend v2 — Migration 14 (2026-09-10): per-cafe online payments, consent,
-- audit wiring, analytics refresh
-- ============================================================================
-- Four product decisions land here:
--
-- 1. FOOD-PAYMENT GATING. Online (Razorpay) payment for food orders is
--    offered ONLY when the cafe has its own configured payment account. The
--    platform-key fallback is REMOVED for food money (SaaS subscriptions stay
--    platform-billed — that's the platform's own revenue). This is also the
--    GST position the compliance assessment recommends: the cafe is the
--    merchant of record for its food money; CafeBoost never touches it
--    (docs/LEGAL_COMPLIANCE_2026-09.md §3(b)).
--
-- 2. CONSENT RECORDING. policy_documents + user_consents give the signup
--    checkbox something real to write: which policy versions the user
--    accepted, when, through which surface. Version-aware: a materially
--    updated policy version can require re-acceptance.
--
-- 3. AUDIT WIRING. set_cafe_payment_account now writes to security_audit_log
--    through a service-callable writer (the v2 log_security_event is
--    service-only by design — we don't weaken it; we add a narrowly-scoped
--    internal writer). Also audit log_security_event itself is kept
--    service-only; nothing here changes that.
--
-- 4. ANALYTICS REFRESH ON HOSTED. refresh_cafe_analytics was a no-op for
--    browser callers because pg_cron is dead on hosted Supabase — past days
--    went stale forever. The owner "Sync data" RPC now does the refresh work
--    itself (owner-guarded, rate-limited) so hosted deployments stay fresh.
--
-- All functions follow the P0 crash-safe ACL law: GRANT EXECUTE to
-- anon+authenticated in migration 12 style — granted here explicitly since
-- migration 12's sweep ran earlier. (The grants sweep asserts shape for all
-- public functions; it is re-listed at the bottom for these new ones.)
-- ============================================================================

-- ─── 1. Per-cafe online payment gating ─────────────────────────────────────

alter table public.cafes
  add column if not exists online_payments_enabled boolean not null default false;

comment on column public.cafes.online_payments_enabled is
  'True only when the cafe has a fully-configured cafe_payment_accounts row. Maintained by trigger (trg_sync_online_payments_flag): setting/removing the payment account flips this. Drives whether customers see the online payment option. The platform-key fallback for food money is REMOVED — no flag, no online payment.';

-- cafes_safe must expose the flag (menu/checkout pages read the safe view).
create or replace view public.cafes_safe as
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
  avg_visit_minutes, online_payments_enabled
from public.cafes;

comment on view public.cafes_safe is
  'Public-safe cafe projection. Excludes owner_user_id, kds_pin_hash, kds_pairing_code. Used by menu/Discover/booking pages and all anon-readable cafe data. online_payments_enabled is set by the payment-account trigger, never by hand.';

-- Keep the flag in lockstep with the payment account row.
create or replace function public.sync_online_payments_flag()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if tg_op = 'DELETE' then
    update public.cafes set online_payments_enabled = false where id = old.cafe_id;
    return old;
  end if;
  update public.cafes
  set online_payments_enabled = (
    new.razorpay_key_id is not null and length(btrim(new.razorpay_key_id)) > 0
    and new.razorpay_key_secret is not null and length(btrim(new.razorpay_key_secret)) > 0
  )
  where id = new.cafe_id;
  return new;
end $$;

drop trigger if exists trg_sync_online_payments_flag on public.cafe_payment_accounts;
create trigger trg_sync_online_payments_flag
after insert or update or delete on public.cafe_payment_accounts
for each row execute function public.sync_online_payments_flag();

-- ─── 2. Secure-by-construction payment-account write path ──────────────────
-- Replace the v2.0 set/get RPCs: add audit logging + a row lock (so two
-- racing owner tabs can't interleave a disconnect and a configure into a
-- half-state), and keep the strict ownership scoping.

create or replace function public.set_cafe_payment_account(
  _razorpay_key_id text, _razorpay_key_secret text, _razorpay_webhook_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _cafe_id uuid;
  _is_service boolean := public.is_service_caller();
  _had_account boolean;
begin
  if _u is null and not _is_service then
    raise exception 'Not signed in';
  end if;

  -- Lock the cafe row: serialises concurrent configure/disconnect calls so
  -- the flag trigger + audit rows can never interleave into a half-state.
  select id into _cafe_id from public.cafes
  where owner_user_id = _u
  order by created_at asc limit 1
  for update;
  if _cafe_id is null then raise exception 'You must own a cafe first'; end if;

  select exists (select 1 from public.cafe_payment_accounts where cafe_id = _cafe_id)
    into _had_account;

  if _razorpay_key_id is null and _razorpay_key_secret is null and _razorpay_webhook_secret is null then
    delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
    -- Audit trail: fixed event type + fixed shape (caller-chosen free text
    -- can't reach the audit trail). Inlined — NOT a helper function: a
    -- separate internal-only function would sit in the crash-prone
    -- no-ACL-entry shape (P0 law) since PostgREST lists every public
    -- function, granted or not.
    insert into public.security_audit_log (event_type, user_id, cafe_id, details)
    values ('payment_account.disconnected', _u, _cafe_id,
            jsonb_build_object('via', 'set_cafe_payment_account'));
    return jsonb_build_object('configured', false);
  end if;

  if coalesce(length(btrim(_razorpay_key_id)), 0) = 0
     or coalesce(length(btrim(_razorpay_key_secret)), 0) = 0 then
    return jsonb_build_object('error', 'Both key id and key secret are required');
  end if;
  if length(_razorpay_key_secret) < 20 then
    return jsonb_build_object('error', 'That key secret looks too short — check you copied the full secret');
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

  insert into public.security_audit_log (event_type, user_id, cafe_id, details)
  values (
    case when _had_account then 'payment_account.replaced' else 'payment_account.configured' end,
    _u, _cafe_id,
    jsonb_build_object('via', 'set_cafe_payment_account',
                       'key_id', btrim(_razorpay_key_id))
  );
  return jsonb_build_object('configured', true, 'key_id', btrim(_razorpay_key_id));
end $$;

-- What the CUSTOMER checkout needs: does THIS cafe take online payments?
-- Reads the flag (trigger-maintained = account really configured). Stable,
-- SECURITY INVOKER-safe for anon (cafe menu is public pre-login).
create or replace function public.get_cafe_payment_options(_cafe_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = 'public'
as $$
  select jsonb_build_object('online_payments', coalesce(online_payments_enabled, false))
  from public.cafes where id = _cafe_id;
$$;

comment on function public.get_cafe_payment_options(uuid) is
  'Customer-facing: whether this cafe accepts ONLINE payment for food orders. True only when the cafe configured its own payment account (platform fallback removed for food money).';

-- ─── 3. Consent (Terms + Privacy acceptance records) ──────────────────────

create table public.policy_documents (
  id uuid default gen_random_uuid() not null,
  policy_type text not null,          -- 'terms' | 'privacy'
  version integer not null,
  title text not null,
  effective_date date not null,
  requires_reacceptance boolean not null default false,
  created_at timestamptz default now() not null,
  constraint policy_documents_pkey primary key (id),
  constraint policy_documents_type_version_key unique (policy_type, version),
  constraint policy_documents_type_check check (policy_type in ('terms', 'privacy'))
);

comment on table public.policy_documents is
  'Registry of Terms/Privacy policy versions. requires_reacceptance=true on a NEW version means existing users must re-accept before continuing to use their account surfaces that check (record_consent RPC + pending_reacceptance()).';

create table public.user_consents (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  policy_type text not null,
  policy_version integer not null,
  accepted_at timestamptz default now() not null,
  accept_surface text not null default 'signup',  -- 'signup' | 'owner_signup' | 'reaccept'
  user_agent text,
  constraint user_consents_pkey primary key (id),
  constraint user_consents_user_policy_version_key unique (user_id, policy_type),
  constraint user_consents_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade,
  constraint user_consents_policy_type_check check (policy_type in ('terms', 'privacy')),
  constraint user_consents_surface_check check (accept_surface in ('signup', 'owner_signup', 'reaccept'))
);

comment on table public.user_consents is
  'One row per user per policy type — the CURRENT accepted version (upsert bumps the version). The unique (user_id, policy_type) makes re-acceptance idempotent. History lives in security_audit_log (consent.recorded events).';

create index user_consents_user_idx on public.user_consents (user_id);

alter table public.policy_documents enable row level security;
alter table public.user_consents enable row level security;

-- policy_documents: everyone (incl. anon) may READ current versions (the
-- signup checkbox needs "what am I accepting"); only service writes (seed).
create policy "Public read policies" on public.policy_documents
  for select using (true);

-- user_consents: a user may read only their own rows. Writes go through the
-- record_consent RPC (which validates the version exists + is current enough)
-- — direct INSERT/UPDATE/DELETE by the browser is deliberately not granted.
create policy "Own consents read" on public.user_consents
  for select using (user_id = (select auth.uid()));

-- Record acceptance of a policy version for the signed-in user.
create or replace function public.record_consent(
  _policy_type text, _policy_version integer, _surface text default 'signup'
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _doc record;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  if _policy_type not in ('terms', 'privacy') then
    raise exception 'Unknown policy type';
  end if;
  if _surface not in ('signup', 'owner_signup', 'reaccept') then
    raise exception 'Unknown surface';
  end if;

  select * into _doc from public.policy_documents
  where policy_type = _policy_type and version = _policy_version;
  if not found then raise exception 'Unknown policy version'; end if;

  insert into public.user_consents (user_id, policy_type, policy_version, accept_surface)
  values (_u, _policy_type, _policy_version, _surface)
  on conflict (user_id, policy_type) do update set
    policy_version = excluded.policy_version,
    accepted_at = now(),
    accept_surface = excluded.accept_surface;

  insert into public.security_audit_log (event_type, user_id, details)
  values ('consent.recorded', _u, jsonb_build_object(
    'policy_type', _policy_type, 'policy_version', _policy_version, 'surface', _surface
  ));

  return jsonb_build_object('ok', true, 'policy_type', _policy_type, 'policy_version', _policy_version);
end $$;

-- Current accepted state for the signed-in user (signup UI bootstraps from
-- this; profile pages never re-show the checkbox once accepted).
create or replace function public.get_my_consents()
returns jsonb
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce(
    jsonb_object_agg(policy_type, jsonb_build_object('version', policy_version, 'accepted_at', accepted_at)),
    '{}'::jsonb
  )
  from public.user_consents
  where user_id = (select auth.uid());
$$;

-- Does the signed-in user need to re-accept anything? True when:
--  * they never accepted a policy type at all, OR
--  * a NEWER version exists that is marked requires_reacceptance=true and
--    is not yet accepted.
create or replace function public.pending_reacceptance()
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _pending jsonb;
begin
  if _u is null then
    return jsonb_build_object('pending', jsonb_build_array());
  end if;
  with mine as (
    select policy_type, policy_version from public.user_consents where user_id = _u
  )
  select coalesce(jsonb_agg(d.policy_type), '[]'::jsonb) into _pending
  from public.policy_documents d
  where d.version = (select max(version) from public.policy_documents x
                     where x.policy_type = d.policy_type)
    and (
      d.requires_reacceptance
      and not exists (select 1 from mine m where m.policy_type = d.policy_type
                      and m.policy_version >= d.version)
      or not exists (select 1 from mine m where m.policy_type = d.policy_type)
    );
  return jsonb_build_object('pending', coalesce(_pending, '[]'::jsonb));
end $$;

-- ─── 4. Owner-reachable analytics refresh (hosted pg_cron is dead) ─────────
-- The "Sync data" button RPC now refreshes the matview for the OWNER'S OWN
-- cafe days only. Refreshing the whole matview in a browser-triggered RPC is
-- a DoS vector across tenants; scoping to the owner's cafe is cheap (their
-- own days only) and fixes hosted staleness. Rate-limited to 1/min.

create or replace function public.refresh_cafe_analytics()
returns void
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _cafe_id uuid;
  _last timestamptz;
begin
  if _u is null then
    -- service/trusted callers (SQL editor, maintenance) refresh everything
    perform public.refresh_cafe_analytics_cron();
    return;
  end if;

  select c.id into _cafe_id from public.cafes c
  where c.owner_user_id = _u
  order by c.created_at asc limit 1;
  if _cafe_id is null then return; end if;  -- not an owner: nothing to refresh

  -- Rate limit: one refresh per cafe per minute (guards the sync button).
  select max(created_at) into _last from public.activity_logs
  where cafe_id = _cafe_id and kind = 'analytics.sync';
  if _last is not null and _last > now() - interval '1 minute' then
    return;
  end if;

  -- Delete + recompute only this cafe's rows in the matview. CONCURRENTLY
  -- can't target a subset; a cafe-scoped delete+insert under one transaction
  -- is equivalent for this matview's single-group semantics and doesn't
  -- block other cafes' readers for long (their rows are untouched).
  delete from public.mv_cafe_daily_stats where cafe_id = _cafe_id;
  insert into public.mv_cafe_daily_stats
  select
    cafe_id, (created_at)::date as stat_date,
    count(*) as total_orders,
    count(*) filter (where payment_status = 'paid') as paid_orders,
    count(*) filter (where status = 'cancelled') as cancelled_orders,
    coalesce(sum(total_amount) filter (where payment_status = 'paid'), 0) as revenue,
    coalesce(avg(total_amount) filter (where payment_status = 'paid'), 0) as avg_ticket,
    count(distinct customer_user_id) as unique_customers
  from public.orders
  where cafe_id = _cafe_id
  group by cafe_id, (created_at)::date;

  insert into public.activity_logs (cafe_id, message, kind)
  values (_cafe_id, 'Analytics synced by owner', 'analytics.sync');
end $$;

comment on function public.refresh_cafe_analytics() is
  'Owner "Sync data" button: refreshes ONLY the owner''s cafe rows in mv_cafe_daily_stats (rate-limited 1/min). Service/anon callers fall through to the full guarded refresh. Fixes hosted-Supabase staleness where pg_cron never runs.';

-- ─── Grants (P0 crash-safety law: every public function granted to
-- anon+authenticated; security enforced in-body) ────────────────────────────

grant execute on function public.get_cafe_payment_options(uuid) to anon, authenticated;
grant execute on function public.record_consent(text, integer, text) to anon, authenticated;
grant execute on function public.get_my_consents() to anon, authenticated;
grant execute on function public.pending_reacceptance() to anon, authenticated;
grant execute on function public.set_cafe_payment_account(text, text, text) to anon, authenticated;
grant execute on function public.get_cafe_payment_account() to anon, authenticated;
grant execute on function public.refresh_cafe_analytics() to anon, authenticated;

-- Trigger-only helper: service-role only, NO public grant (it must never
-- be PostgREST-reachable — trigger functions are exempt from the grant-all
-- law; the grants-sweep test enforces the exemption list stays accurate).
revoke execute on function public.sync_online_payments_flag() from public, anon, authenticated;
