-- ============================================================================
-- Backend v2 — Migration 10: OTP, push, notifications, audit logs
-- ============================================================================
-- otp_requests / otp_send_log / push_subscriptions / notifications /
-- activity_logs / security_audit_log + OTP RPCs + push triggers.
--
-- PLATFORM LAWS carried verbatim from v1 (all regression-tested):
--   * OTP codes stored ONLY as salted sha256; the raw code appears in-band
--     to the edge function only (which relays via SMS and never returns it).
--   * Rate limits: 5 sends / rolling 60s per phone; 30 / hour per device
--     fingerprint. A denied request does NOT extend its own cooldown.
--   * Rejection-sampled CSPRNG code (unbiased modulo).
--   * 5 wrong attempts burn the code; atomic single-use consume.
--   * The SMS template splits the code into pairs ("XX XX XX") with neutral
--     wording — Indian carriers scrub OTP-pattern SMS from personal SIMs at
--     the radio level. otp-verify + the UI normalize spaced input. The
--     TEMPLATE lives in the edge function; the DB stores only the hash.
--   * Vault-configured push URL/secret (no hardcoded project URLs — v1 was
--     dead for 4 months on a hardcoded URL + wrong pg_net schema).
--   * pg_net function is net.http_post (schema-qualified `net`), NOT
--     extensions.http_post.
--   * log_security_event: v1 let ANY authenticated user insert audit rows
--     (attacker-chosen JSONB) — v2 admits service/trusted only.
-- ============================================================================

-- ─── OTP ──────────────────────────────────────────────────────────────────

create table public.otp_requests (
  id uuid default gen_random_uuid() not null,
  phone text not null,
  code_hash text not null,
  salt text not null,
  expires_at timestamptz not null,
  attempts integer default 0 not null,
  consumed_at timestamptz,
  created_at timestamptz default now() not null,
  constraint otp_requests_pkey primary key (id)
);

comment on table public.otp_requests is
  'Issued phone-OTP codes, stored ONLY as salted sha256 hashes. RLS on, zero policies: only service_role (edge functions) can touch it. Purged after 1 day by otp_create_request housekeeping.';

create table public.otp_send_log (
  id bigint generated always as identity primary key,
  phone text not null,
  identifier text,
  success boolean default false not null,
  created_at timestamptz default now() not null
);

comment on table public.otp_send_log is
  'Every OTP send attempt (success or not) — the rate-limit evidence table. Log rows must survive failed requests, hence in-band errors in the RPCs. Purged after 1 day.';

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

create or replace function public.otp_mark_send_success(_log_id bigint)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.otp_service_only() then return; end if;
  update public.otp_send_log set success = true
    where id = _log_id and success = false;
end $$;

create or replace function public.otp_verify_request(_phone text, _code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  _r        record;
  _hash     text;
  _remaining int;
  _claimed  uuid;
begin
  if not public.otp_service_only() then
    return jsonb_build_object('error', 'Not available from this client');
  end if;

  if _phone !~ '^\+[1-9][0-9]{7,14}$' then
    return jsonb_build_object('error', 'Invalid phone number');
  end if;
  if coalesce(_code, '') !~ '^[0-9]{6}$' then
    return jsonb_build_object('error', 'Enter the 6-digit code from your SMS');
  end if;

  select * into _r from public.otp_requests
    where phone = _phone and consumed_at is null
    order by created_at desc
    limit 1;

  if not found then
    return jsonb_build_object('error', 'No active code. Request a new one.');
  end if;

  if _r.expires_at < now() then
    update public.otp_requests set consumed_at = now() where id = _r.id;
    return jsonb_build_object('error', 'Code expired. Request a new one.');
  end if;

  if _r.attempts >= 5 then
    update public.otp_requests set consumed_at = now() where id = _r.id;
    return jsonb_build_object('error', 'Too many wrong attempts. Request a new code.');
  end if;

  -- Hash (not plaintext) comparison. 5 attempts + 60s send cooldown cap
  -- brute force regardless.
  _hash := encode(extensions.digest(_r.salt || ':' || _code, 'sha256'), 'hex');
  if _hash <> _r.code_hash then
    update public.otp_requests set attempts = attempts + 1 where id = _r.id;
    _remaining := 4 - _r.attempts;
    if _remaining <= 0 then
      update public.otp_requests set consumed_at = now() where id = _r.id;
      return jsonb_build_object('error', 'Too many wrong attempts. Request a new code.');
    end if;
    return jsonb_build_object('error', 'Invalid code. ' || _remaining ||
                               case when _remaining = 1 then ' attempt left.' else ' attempts left.' end);
  end if;

  -- Consume atomically: a concurrent double-verify of the same code gets
  -- "already used" instead of two sessions from one SMS.
  update public.otp_requests set consumed_at = now()
    where id = _r.id and consumed_at is null
    returning id into _claimed;
  if _claimed is null then
    return jsonb_build_object('error', 'Code already used. Request a new one.');
  end if;

  return jsonb_build_object('ok', true);
end $$;

-- ─── Notifications / activity logs ─────────────────────────────────────────

create table public.notifications (
  id uuid default gen_random_uuid() not null,
  owner_user_id uuid not null,
  cafe_id uuid not null,
  kind public.notification_kind default 'info' not null,
  title text not null,
  body text,
  related_id uuid,
  read boolean default false not null,
  created_at timestamptz default now() not null,
  constraint notifications_pkey primary key (id),
  constraint notifications_owner_user_id_fkey
    foreign key (owner_user_id) references auth.users(id) on delete cascade,
  constraint notifications_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

create index idx_notifications_owner on public.notifications (owner_user_id, created_at desc);

create table public.activity_logs (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  message text not null,
  kind text default 'info' not null,
  created_at timestamptz default now() not null,
  constraint activity_logs_pkey primary key (id),
  constraint activity_logs_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

comment on table public.activity_logs is 'Logs cafe activities like new orders or bookings.';

-- ─── Security audit log + service-only writer ──────────────────────────────

create table public.security_audit_log (
  id uuid default gen_random_uuid() not null,
  event_type text not null,
  user_id uuid default auth.uid(),
  cafe_id uuid,
  details jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz default now() not null,
  constraint security_audit_log_pkey primary key (id)
);

create or replace function public.log_security_event(
  p_event_type text, p_details jsonb default null, p_ip_address inet default null, p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- v2 fix: v1 admitted ANY authenticated user (attacker-chosen JSONB into
  -- the audit trail). Admit service + trusted internal sessions only.
  if not public.otp_service_only() then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;
  insert into public.security_audit_log (event_type, user_id, details, ip_address, user_agent)
  values (p_event_type, auth.uid(), p_details, p_ip_address, p_user_agent);
end $$;

-- ─── Push ─────────────────────────────────────────────────────────────────

create table public.push_subscriptions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  cafe_id uuid,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz default now() not null,
  last_used_at timestamptz,
  constraint push_subscriptions_pkey primary key (id),
  constraint push_subscriptions_user_endpoint_key unique (user_id, endpoint),
  constraint push_subscriptions_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade
);

comment on table public.push_subscriptions is
  'Web Push (VAPID) subscriptions. One row per user per device/browser. Upsert on (user_id, endpoint).';

-- Vault-configured push helpers (no hardcoded URLs/secrets).
create or replace function public._get_push_auth()
returns text
language plpgsql
security definer
set search_path to 'public', 'vault'
as $$
declare _key text;
begin
  begin
    select decrypted_secret into _key from vault.decrypted_secrets
    where name = 'push_internal_secret' limit 1;
    if _key is not null and _key <> '' then return _key; end if;
  exception when others then null;
  end;

  -- Legacy fallback for projects that stored the service key instead.
  -- (send-push v2 does NOT default to the SR key — unset secret = internal
  -- push disabled; this lookup only reads a vault entry if one exists.)
  begin
    select decrypted_secret into _key from vault.decrypted_secrets
    where name = 'service_role_key' limit 1;
    if _key is not null and _key <> '' then return _key; end if;
  exception when others then null;
  end;

  return null;
end $$;

create or replace function public._push_edge_url()
returns text
language plpgsql
stable
security definer
set search_path to 'public', 'vault'
as $$
declare _url text;
begin
  begin
    select decrypted_secret into _url from vault.decrypted_secrets
    where name = 'push_edge_url' limit 1;
    if _url is not null and _url <> '' and _url like 'http%' then
      return rtrim(_url, '/');
    end if;
  exception when others then null;
  end;
  return null;  -- unset vault = no push (v1 hardcoded a project URL here — 4 months of dead pushes)
end $$;

-- pg_net push triggers (net.http_post — schema-qualified, the v1 killer).
create or replace function public.push_notify_new_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', new.cafe_id,
      'title', 'New Order #' || upper(left(new.id::text, 6)),
      'body', new.customer_name || ' — ₹' || new.total_amount::int,
      'url', '/owner/orders', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  return new;
exception when others then return new;
end $$;

create or replace function public.push_notify_new_booking()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', new.cafe_id,
      'title', 'New Booking',
      'body', new.customer_name || ' — ' || new.booking_date || ' ' || new.booking_time || ' (' || new.persons || ' pax)',
      'url', '/owner/bookings', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  return new;
exception when others then return new;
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
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  return new;
exception when others then return new;
end $$;

create trigger trg_push_new_order
after insert on public.orders
for each row execute function public.push_notify_new_order();

create trigger trg_push_order_ready
after update on public.orders
for each row execute function public.push_notify_order_ready();

create trigger trg_push_new_booking
after insert on public.bookings
for each row execute function public.push_notify_new_booking();

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.otp_requests enable row level security;
alter table public.otp_send_log enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;
alter table public.security_audit_log enable row level security;

-- otp tables: zero policies — deny-all for browser roles; the RPCs write as
-- definer. (policies are absent BY DESIGN; relrowsecurity is asserted in tests)
--
-- TABLE-level REVOKE (safe — the P0 SEGFAULT law applies to FUNCTIONS only,
-- which is why the OTP RPCs are granted anon+authenticated with in-body
-- service-role guards instead): Supabase's initial schema grants anon and
-- authenticated table privileges by default. With zero policies RLS already
-- blocks row access, but belt-and-braces for the most sensitive table in
-- the system (salted OTP hashes) — no browser role should even hold
-- column-level privileges. service_role keeps full access for the RPCs.
revoke all on public.otp_requests, public.otp_send_log
  from public, anon, authenticated;
grant all on public.otp_requests, public.otp_send_log to service_role;

create policy "Own push subs" on public.push_subscriptions
  for all using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Owner notifications" on public.notifications
  for all using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));

create policy "activity_owner_read" on public.activity_logs
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

-- security_audit_log: service_role only (insert+read via role claim).
create policy "security_log_service" on public.security_audit_log
  for all using ((select auth.role()) = 'service_role')
  with check ((select auth.role()) = 'service_role');

notify pgrst, 'reload schema';
