-- ============================================================================
-- Backend v2 — Migration 09: Kitchen Display System
-- ============================================================================
-- kds_devices / kds_pair_device_v3 / kds_get_orders / kds_act_on_order /
-- revoke_kds_device / list_kds_devices / kds_set_credentials.
--
-- KDS is an ANON-reachable surface (tablets pair via code+PIN, no login).
-- Laws:
--   * Device token (48-hex CSPRNG, 90-day expiry) is the whole credential.
--   * 30-day last_seen staleness enforced in both token-gated RPCs.
--   * 5 failed pairings / 15 min per identifier (in-band errors — the
--     attempt-log INSERT must survive, hence NO RAISE on the limiter path).
--   * All anon grantable (crash-safe shape; guards inside the bodies).
--   * RPC names/shapes/returns byte-compatible with the KDS frontend
--     (KdsBoard polls kds_get_orders every 5s; kds_act_on_order actions:
--     accept|prepare|ready|set_eta).
-- ============================================================================

create table public.kds_devices (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  device_token text not null,
  label text,
  paired_at timestamptz default now() not null,
  last_seen_at timestamptz,
  active boolean default true not null,
  created_at timestamptz default now() not null,
  expires_at timestamptz,
  constraint kds_devices_pkey primary key (id),
  constraint kds_devices_device_token_key unique (device_token),
  constraint kds_devices_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

create index idx_kds_devices_cafe on public.kds_devices (cafe_id, active);

-- ─── Pairing ──────────────────────────────────────────────────────────────

create or replace function public.kds_pair_device(
  _code text default null, _pin text default null, _slug text default null,
  _label text default null, _identifier text default 'unknown'
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _cafe record; _token text; _device_id uuid; _expected_hash text;
begin
  -- Brute-force limiter: 5 failed pairings per identifier per 15 minutes.
  -- In-band return, NEVER RAISE (RAISE rolls back the attempt-log INSERT —
  -- the v1 A6 bug that silently disabled this limiter).
  if public._record_failed_attempt(_identifier) then
    return jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  end if;

  if _code is not null and length(trim(_code)) > 0 then
    select id, kds_pairing_code, kds_pin_hash into _cafe from public.cafes
    where kds_pairing_code is not null and upper(kds_pairing_code) = upper(trim(_code)) limit 1;
    if not found then
      insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
      return jsonb_build_object('error', 'Invalid pairing code');
    end if;
  elsif _pin is not null and length(trim(_pin)) > 0 then
    if _slug is null or length(trim(_slug)) = 0 then
      return jsonb_build_object('error', 'Cafe shortcode required');
    end if;
    select id, kds_pairing_code, kds_pin_hash into _cafe from public.cafes
    where slug = lower(trim(_slug)) limit 1;
    if not found then
      insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
      return jsonb_build_object('error', 'Cafe not found');
    end if;
    if _cafe.kds_pin_hash is null then
      return jsonb_build_object('error', 'KDS PIN not configured');
    end if;
    _expected_hash := encode(extensions.digest(_cafe.id::text || ':' || trim(_pin), 'sha256'), 'hex');
    if _expected_hash <> _cafe.kds_pin_hash then
      insert into public.kds_pairing_attempts (identifier, cafe_id, success)
      values (_identifier, _cafe.id, false);
      return jsonb_build_object('error', 'Invalid PIN');
    end if;
  else
    return jsonb_build_object('error', 'Provide a pairing code or PIN');
  end if;

  _token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.kds_devices (cafe_id, device_token, label, last_seen_at, expires_at)
  values (_cafe.id, _token, nullif(trim(_label),''), now(), now() + interval '90 days')
  returning id into _device_id;

  perform public._record_success_attempt(_identifier, _cafe.id);

  -- One-time pairing code is consumed on use.
  if _code is not null and length(trim(_code)) > 0 then
    update public.cafes set kds_pairing_code = null, kds_pairing_code_set_at = null
    where id = _cafe.id;
  end if;

  return jsonb_build_object('device_id', _device_id, 'token', _token);
end $$;

-- The frontend calls _v3 (name kept for the paired screens).
create or replace function public.kds_pair_device_v3(
  _code text default null, _pin text default null, _slug text default null,
  _label text default null, _identifier text default 'unknown'
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  return public.kds_pair_device(_code, _pin, _slug, _label, _identifier);
end $$;

-- ─── Token-gated RPCs ─────────────────────────────────────────────────────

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
  update public.kds_devices set last_seen_at = now() where id = _dev.id;
  return jsonb_build_object('cafe', jsonb_build_object('id', _cafe.id, 'name', _cafe.name,
    'currency', _cafe.currency, 'eta_presets', _cafe.eta_presets), 'orders', _orders,
    'device', jsonb_build_object('id', _dev.id, 'label', _dev.label));
end $$;

create or replace function public.kds_act_on_order(
  _token text, _order_id uuid, _action text, _eta_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _dev record; _o record; _next public.order_status;
begin
  select * into _dev from public.kds_devices
  where device_token = _token and active = true
    and (expires_at is null or expires_at > now())
    and (last_seen_at is null or last_seen_at > now() - interval '30 days');
  if not found then raise exception 'Invalid KDS device'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found or _o.cafe_id <> _dev.cafe_id then raise exception 'Order not found'; end if;
  update public.kds_devices set last_seen_at = now() where id = _dev.id;
  if _action = 'set_eta' then
    if _eta_minutes is null or _eta_minutes < 0 or _eta_minutes > 240 then
      raise exception 'Invalid ETA';
    end if;
    update public.orders set wait_eta_minutes = _eta_minutes, eta_updated_at = now(), updated_at = now()
    where id = _order_id;
    return jsonb_build_object('ok', true, 'eta', _eta_minutes);
  end if;
  if _action = 'accept' then
    if _o.status != 'placed' then raise exception 'Invalid transition'; end if;
    update public.orders set status = 'accepted', accepted_at = now(), accepted_by = _dev.id, updated_at = now()
    where id = _order_id;
    return jsonb_build_object('ok', true, 'status', 'accepted');
  end if;
  _next := case _action
    when 'prepare' then 'preparing'::public.order_status
    when 'ready' then 'ready'::public.order_status
    else null end;
  if _next is null then raise exception 'Invalid action'; end if;
  if not ((_o.status = 'accepted' and _next = 'preparing') or (_o.status = 'preparing' and _next = 'ready')) then
    raise exception 'Invalid transition';
  end if;
  update public.orders set status = _next,
    preparing_at = case when _next = 'preparing' then now() else preparing_at end,
    ready_at = case when _next = 'ready' then now() else ready_at end,
    prepared_by = case when _next = 'ready' then prepared_by end,
    updated_at = now()
  where id = _order_id;
  return jsonb_build_object('ok', true, 'status', _next);
end $$;

-- ─── Owner-side device management ──────────────────────────────────────────

create or replace function public.revoke_kds_device(_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := (select auth.uid()); _cafe_id uuid;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select cafe_id into _cafe_id from public.kds_devices where id = _device_id;
  if _cafe_id is null then raise exception 'Device not found'; end if;
  if not (public.is_cafe_owner(_u, _cafe_id) or public.has_cafe_staff_role(_u, _cafe_id, 'manager'::public.app_role)) then
    raise exception 'Not authorised for this cafe';
  end if;
  update public.kds_devices set active = false, expires_at = least(coalesce(expires_at, now()), now())
  where id = _device_id;
  return jsonb_build_object('id', _device_id, 'revoked', true);
end $$;

create or replace function public.list_kds_devices(_cafe_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _u uuid := (select auth.uid());
begin
  if _u is null then raise exception 'Not signed in'; end if;
  if not (public.is_cafe_owner(_u, _cafe_id) or public.has_cafe_staff_role(_u, _cafe_id, 'manager'::public.app_role)) then
    raise exception 'Not authorised for this cafe';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'label', d.label, 'paired_at', d.paired_at, 'last_seen_at', d.last_seen_at,
      'active', d.active, 'expires_at', d.expires_at,
      'is_stale', d.last_seen_at is null or d.last_seen_at < now() - interval '30 days'
    ) order by d.paired_at desc)
    from public.kds_devices d where d.cafe_id = _cafe_id
  ), '[]'::jsonb);
end $$;

-- Owner-set pairing credentials (Settings → KDS).
create or replace function public.kds_set_credentials(_cafe_id uuid, _new_code text, _new_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
begin
  if not public.is_cafe_owner((select auth.uid()), _cafe_id) then
    raise exception 'Not authorised';
  end if;
  update public.cafes set kds_pairing_code = nullif(trim(_new_code),''),
    kds_pin_hash = case when _new_pin is null or length(trim(_new_pin)) = 0 then kds_pin_hash
      else encode(extensions.digest(_cafe_id::text || ':' || trim(_new_pin), 'sha256'), 'hex') end,
    kds_pairing_code_set_at = case when nullif(trim(_new_code),'') is null then kds_pairing_code_set_at else now() end
  where id = _cafe_id;
  return jsonb_build_object('ok', true);
end $$;

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.kds_devices enable row level security;

-- Owner manages device rows (Settings device list shows paired devices and
-- deletes to revoke — the owner page reads/deletes directly, so the owner
-- policy is FOR ALL on their own cafe's devices).
create policy "kds_devices_owner_all" on public.kds_devices
  for all using (public.is_cafe_owner((select auth.uid()), cafe_id))
  with check (public.is_cafe_owner((select auth.uid()), cafe_id));

notify pgrst, 'reload schema';
