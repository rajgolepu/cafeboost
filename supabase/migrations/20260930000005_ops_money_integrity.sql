-- ═══════════════════════════════════════════════════════════════════════════
-- MONEY INTEGRITY + OPS READINESS (full-product audit 2026-09-30)
--
-- What was missing and is now here:
--   * ops_alerts — the platform had NO server-side alert surface. "AUTO-REFUND
--     FAILED" was a console.error nobody watches. Edge functions now insert
--     here (opsAlert helper) and maintenance-tick emails a deduped digest.
--   * Refund-claim leak: claim_refund_amount reserved money, and if the edge
--     function died before release/finalise the order stayed permanently
--     unrefundable (the code comment referenced a "reconciliation path" that
--     did not exist). orders.refund_claimed_at marks live claims;
--     list_stale_refund_claims feeds the maintenance-tick reconciler, which
--     either records the refund (it exists at Razorpay) or releases the
--     claim (no money moved).
--   * run_data_retention — payment_attempts/activity_logs/notifications/
--     kds_pairing_attempts/security_audit_log grew forever (only OTP tables
--     purged). Invoked by maintenance-tick.
--   * check_webhook_silence — dead-man's switch: online payments happening
--     but zero Razorpay webhook events for 48h means the cafe's webhook is
--     misconfigured/rotated (captures still heal via client verify, but
--     payment.failed + refund.processed healing is dead). The nightly smoke
--     probe previously masked exactly this by accepting 500s.
--   * OTP platform-wide hourly budget — per-phone/per-device limits existed
--     but no global spend cap; a scripted blast exhausted the single SIM
--     (the entire customer auth path) at real cost.
--
-- All service-only RPCs keep the crash-safety ACL (grant stays, body guards).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. ops_alerts ──────────────────────────────────────────────────────────
create table if not exists public.ops_alerts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null,
  severity text not null default 'warning',
  cafe_id uuid references public.cafes(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  message text not null,
  details jsonb,
  dedupe_key text,              -- alertOps dedupe: kind|cafe|order
  notified_at timestamptz,      -- set by the maintenance-tick digest
  resolved_at timestamptz       -- manual close, keeps history
);

-- Deny-by-default for humans (service_role writes via BYPASSRLS); super admin
-- reads in the admin console. Zero policies = no reads for anon/authenticated.
alter table public.ops_alerts enable row level security;

create policy "Super admin reads ops alerts" on public.ops_alerts
  for select using (public.is_super_admin());

create index if not exists ops_alerts_created_idx on public.ops_alerts (created_at desc);
create index if not exists ops_alerts_kind_open_idx on public.ops_alerts (kind, created_at desc)
  where resolved_at is null;
create index if not exists ops_alerts_dedupe_idx on public.ops_alerts (dedupe_key, created_at desc)
  where resolved_at is null;

-- ── 2. Refund-claim timestamping ───────────────────────────────────────────
alter table public.orders add column if not exists refund_claimed_at timestamptz;

-- claim: mark when the reservation starts.
create or replace function public.claim_refund_amount(_order_id uuid, _amount numeric default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _o record;
  _claim numeric;
begin
  -- is_service_caller(): the canonical NULL-safe guard (v2 law). anon with
  -- no JWT claims must NOT slip past the sign-in check — this exact trap
  -- let anonymous callers claim refunds on any paid order in v1.
  if _u is null and not public.is_service_caller() then
    raise exception 'Not signed in';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if not public.is_service_caller() then
    if not (
      public.is_cafe_owner(_u, _o.cafe_id)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) then
      raise exception 'Not authorized to refund this order';
    end if;
  end if;

  if _o.payment_status = 'refunded' then
    raise exception 'Already refunded';
  end if;
  if _o.razorpay_payment_id is null then
    raise exception 'No Razorpay payment to refund';
  end if;

  -- Default claim: whatever remains. Reject zero/negative claims.
  _claim := coalesce(_amount, _o.total_amount - coalesce(_o.refunded_amount, 0));
  if _claim is null or _claim <= 0 then
    raise exception 'Nothing left to refund on this order';
  end if;
  -- Cumulative cap under the lock.
  if coalesce(_o.refunded_amount, 0) + _claim > _o.total_amount + 0.01 then
    raise exception 'Refund total would exceed order total';
  end if;

  -- Reserve immediately so concurrent claims see the new total.
  update public.orders
  set refunded_amount = coalesce(refunded_amount, 0) + _claim,
      refund_claimed_at = now(),
      updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'claim_amount', _claim, 'payment_id', _o.razorpay_payment_id);
end $$;

-- release: reservation given back — no live claim anymore.
create or replace function public.release_refund_claim(_order_id uuid, _amount numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _o record;
begin
  -- Guard BEFORE any table access. Service-role only (edge functions).
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if coalesce(_o.refunded_amount, 0) < _amount - 0.01 then
    raise exception 'Claim amount exceeds current reservation';
  end if;
  update public.orders
  set refunded_amount = coalesce(refunded_amount, 0) - _amount,
      refund_claimed_at = null,
      updated_at = now()
  where id = _order_id;
end $$;

-- finalise: the reservation becomes the new total — claim closed.
create or replace function public.record_payment_refund(_order_id uuid, _refund_id text, _amount numeric)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _o record;
  _new_total numeric;
  _fully_refunded boolean;
begin
  if _u is null and not public.is_service_caller() then
    raise exception 'Not signed in';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if not public.is_service_caller() then
    if not (
      public.is_cafe_owner(_u, _o.cafe_id)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) then
      raise exception 'Not authorized to refund this order';
    end if;
  end if;

  -- The claim already reserved this amount; keep the reservation as the new
  -- total (idempotent on retry).
  _new_total := least(_o.total_amount, coalesce(_o.refunded_amount, 0));
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  update public.orders set
    payment_status = case when _fully_refunded then 'refunded'::public.payment_status else payment_status end,
    refund_id = coalesce(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    refunded_by = coalesce(_u, refunded_by),
    status = case when _fully_refunded then 'cancelled'::public.order_status else status end,
    refund_workflow_status = case when _fully_refunded then 'refunded'::public.refund_status else refund_workflow_status end,
    refund_requested = false,
    refund_claimed_at = null,
    updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
end $$;

-- ── 3. Stale-claim feed for the maintenance-tick reconciler ────────────────
-- SECURITY DEFINER over money rows: plpgsql with the canonical in-body
-- service guard (returns an empty set for browser roles — crash-safe, the
-- ACL grant stays).
create or replace function public.list_stale_refund_claims(p_stale_minutes integer default 15)
returns table (order_id uuid, cafe_id uuid, payment_id text, claimed_amount numeric, claimed_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    return;
  end if;

  return query
  select o.id, o.cafe_id, o.razorpay_payment_id,
         coalesce(o.refunded_amount, 0), o.refund_claimed_at
  from public.orders o
  where o.refund_claimed_at is not null
    and o.refund_claimed_at < now() - make_interval(mins => greatest(p_stale_minutes, 1))
    and o.payment_status in ('paid', 'partially_refunded'::public.payment_status)
    and o.razorpay_payment_id is not null
    and coalesce(o.refunded_amount, 0) > 0
  limit 50;
end $$;

-- ── 4. Retention sweep (invoked by maintenance-tick; pg_cron is dead on
--      hosted) ──────────────────────────────────────────────────────────────
create or replace function public.run_data_retention()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _attempts bigint; _activity bigint; _notifications bigint;
  _kds_attempts bigint; _audit bigint;
begin
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  -- Money-event audit kept 180d (Razorpay holds the authoritative copy).
  delete from public.payment_attempts where created_at < now() - interval '180 days';
  get diagnostics _attempts = row_count;

  delete from public.activity_logs where created_at < now() - interval '90 days';
  get diagnostics _activity = row_count;

  delete from public.notifications where created_at < now() - interval '90 days';
  get diagnostics _notifications = row_count;

  delete from public.kds_pairing_attempts where attempted_at < now() - interval '30 days';
  get diagnostics _kds_attempts = row_count;

  -- Consent-audit rows live here too; 1 year is comfortably past any DPDP
  -- query window while keeping the table bounded.
  delete from public.security_audit_log where created_at < now() - interval '365 days';
  get diagnostics _audit = row_count;

  return jsonb_build_object(
    'payment_attempts', _attempts,
    'activity_logs', _activity,
    'notifications', _notifications,
    'kds_pairing_attempts', _kds_attempts,
    'security_audit_log', _audit
  );
end $$;

-- ── 5. Webhook dead-man's switch ───────────────────────────────────────────
create or replace function public.check_webhook_silence()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _raised integer := 0;
begin
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  -- Cafes with recent ONLINE paid orders but zero webhook-shaped events in
  -- 48h: captures still heal via client verify, but payment.failed /
  -- refund.processed healing is dead — usually a rotated or unconfigured
  -- webhook secret. Deduped per cafe per 24h.
  insert into public.ops_alerts (kind, severity, cafe_id, message, details)
  select 'webhook_silence', 'error', s.cafe_id,
         format(
           'No Razorpay webhook events for 48h despite online payments. Refund/failed-payment healing is dead — check the webhook config and secret in the cafe''s Razorpay dashboard.'),
         jsonb_build_object('last_online_paid_at', s.last_paid_at)
  from (
    select o.cafe_id, max(o.paid_at) as last_paid_at
    from public.orders o
    where o.payment_status in ('paid', 'partially_refunded'::public.payment_status)
      and o.payment_method <> 'cash'
      and o.paid_at > now() - interval '48 hours'
      and o.razorpay_payment_id is not null
    group by o.cafe_id
    having not exists (
      select 1 from public.payment_attempts pa
      where pa.cafe_id = o.cafe_id
        and pa.created_at > now() - interval '48 hours'
        and pa.event in ('payment.captured', 'payment.failed', 'refund.processed')
    )
  ) s
  where not exists (
    select 1 from public.ops_alerts a
    where a.kind = 'webhook_silence' and a.cafe_id = s.cafe_id
      and a.resolved_at is null and a.created_at > now() - interval '24 hours'
  );
  get diagnostics _raised = row_count;

  return _raised;
end $$;

-- ── 6. OTP platform-wide hourly budget (SMS cost guard) ────────────────────
create or replace function public.otp_create_request(_phone text, _identifier text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  _b    bytea;
  _raw  bigint;
  _code text;
  _salt text;
  _hash text;
  _n    int;
  _id   uuid;
  _budget int;
begin
  if not public.otp_service_only() then
    return jsonb_build_object('error', 'Not available from this client');
  end if;

  if _phone !~ '^\+[1-9][0-9]{7,14}$' then
    return jsonb_build_object('error', 'Invalid phone number');
  end if;

  -- Opportunistic housekeeping: a day of history is plenty for the rate
  -- limits and any manual abuse review.
  delete from public.otp_requests where created_at < now() - interval '1 day';
  delete from public.otp_send_log where created_at < now() - interval '1 day';

  -- Rate limits (checked BEFORE the attempt is logged — a denied request
  -- does NOT extend its own cooldown).

  -- Platform-wide budget FIRST: production SMS rides one SIM (the entire
  -- customer auth path), so a scripted blast must be capped in aggregate,
  -- not just per phone/device. Budget-hit raises an ops alert (deduped per
  -- hour) so the platform operator knows auth is under attack.
  -- Platform budget (default 150/hour; override per-session via
  -- app.settings.otp_hourly_budget — the integration suite exercises the
  -- refusal path with a tiny budget on its own connection instead of
  -- seeding 150 rows into the shared test DB).
  _budget := coalesce(nullif(current_setting('app.settings.otp_hourly_budget', true), '')::int, 150);
  select count(*) into _n from public.otp_send_log
    where created_at > now() - interval '1 hour';
  if _n >= _budget then
    insert into public.ops_alerts (kind, severity, message, details)
    select 'otp_budget_exhausted', 'error',
           format('OTP platform budget reached (%s sends/hour) — new OTP sends are refused. Possible SMS-flood attack or SIM exhaustion.', _budget),
           jsonb_build_object('sends_last_hour', _n)
    where not exists (
      select 1 from public.ops_alerts
      where kind = 'otp_budget_exhausted'
        and resolved_at is null
        and created_at > now() - interval '1 hour'
    );
    return jsonb_build_object('error', 'Service is busy. Please try again in a few minutes.');
  end if;

  -- Phone: 5 sends / rolling 60s.
  select count(*) into _n from public.otp_send_log
    where phone = _phone and created_at > now() - interval '60 seconds';
  if _n >= 5 then
    return jsonb_build_object('error', 'Too many codes requested. Please wait a minute.');
  end if;

  if _identifier is not null then
    -- Fingerprint: 30 requests / rolling hour.
    select count(*) into _n from public.otp_send_log
      where identifier = _identifier and created_at > now() - interval '1 hour';
    if _n >= 30 then
      return jsonb_build_object('error', 'Too many code requests from this device.');
    end if;
  end if;

  -- 6-digit CSPRNG code, rejection-sampled so the modulo is unbiased
  -- (2^32 is not a multiple of 10^6; accept only values < 4290000000).
  loop
    _b   := extensions.gen_random_bytes(4);
    _raw := (get_byte(_b, 0)::bigint << 24) | (get_byte(_b, 1)::bigint << 16)
          | (get_byte(_b, 2)::bigint << 8) |  get_byte(_b, 3)::bigint;
    exit when _raw < 4290000000;
  end loop;
  _code := lpad((_raw % 1000000)::text, 6, '0');

  _salt := encode(extensions.gen_random_bytes(16), 'hex');
  _hash := encode(extensions.digest(_salt || ':' || _code, 'sha256'), 'hex');

  -- A fresh code supersedes any older unconsumed one for this phone.
  update public.otp_requests set consumed_at = now()
    where phone = _phone and consumed_at is null;

  insert into public.otp_requests (phone, code_hash, salt, expires_at)
    values (_phone, _hash, _salt, now() + interval '5 minutes')
    returning id into _id;

  -- Log the attempt up-front (success=false); the edge function flips it
  -- via otp_mark_send_success once the SMS provider accepts the message.
  insert into public.otp_send_log (phone, identifier) values (_phone, _identifier)
    returning id into _n;

  return jsonb_build_object('ok', true, 'request_id', _id, 'log_id', _n,
                            'code', _code, 'expires_in', 300);
end $$;

-- ── ACLs (crash-safety law: grant stays, bodies guard) ─────────────────────
grant execute on function public.list_stale_refund_claims(integer) to anon, authenticated;
grant execute on function public.run_data_retention() to anon, authenticated;
grant execute on function public.check_webhook_silence() to anon, authenticated;

comment on table public.ops_alerts is
  'Server-side ops alert surface: money-path failures, webhook silence, OTP budget. Written by edge functions (service role) and in-DB guards; digested by maintenance-tick; readable by super_admin.';
comment on column public.orders.refund_claimed_at is
  'Live refund reservation marker (set by claim_refund_amount, cleared by release/finalise). list_stale_refund_claims feeds the maintenance-tick reconciler for claims whose edge process died mid-flight.';
comment on function public.list_stale_refund_claims(integer) is
  'Service-only feed for the maintenance-tick reconciler: refund reservations older than the window whose edge process never released or finalised them.';
comment on function public.run_data_retention() is
  'Service-only retention sweep: payment_attempts 180d, activity_logs 90d, notifications 90d, kds_pairing_attempts 30d, security_audit_log 365d. Invoked by maintenance-tick (pg_cron is disabled on hosted).';
comment on function public.check_webhook_silence() is
  'Service-only dead-man switch: cafes with recent online payments but zero Razorpay webhook events in 48h raise a deduped ops_alert (rotated/unconfigured webhook secret).';

notify pgrst, 'reload schema';
