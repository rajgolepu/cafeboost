-- ============================================================================
-- Backend v2 — Migration 04: staff domain
-- ============================================================================
-- cafe_staff / cafe_staff_codes / staff_shifts / staff_breaks + RPCs.
--
-- v1 inconsistencies fixed here:
--   * cafe_staff.status was TEXT while everything else used enums → now an
--     explicit CHECK ('active','inactive') — the frontend only ever reads
--     status='active' or writes 'inactive'.
--   * kds_pairing_attempts was reused as the staff-join limiter with a
--     'staff:<uuid>' identifier convention → the shared _record_failed_attempt
--     helper now owns that pattern in ONE place.
--   * join_staff_with_code / generate_staff_invite keep their exact v1 names,
--     arg shapes, and in-band error strings ('Invalid or expired invite',
--     'Too many attempts. Wait 15 minutes.') — the UI matches on them.
-- ============================================================================

create table public.cafe_staff (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  user_id uuid not null,
  role public.app_role not null,
  status text default 'active' not null,
  joined_at timestamptz default now() not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  full_name text,
  email text,
  on_break boolean default false not null,
  constraint cafe_staff_pkey primary key (id),
  constraint cafe_staff_cafe_id_user_id_key unique (cafe_id, user_id),
  constraint cafe_staff_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint cafe_staff_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade,
  constraint cafe_staff_status_check check (status in ('active','inactive'))
);

comment on table public.cafe_staff is
  'Domain: staff. Per-cafe staff mapping. THE tenancy source for staff authorization (status=active).';

create table public.cafe_staff_codes (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  code text not null,
  role public.app_role not null,
  active boolean default true not null,
  max_uses integer,
  used_count integer default 0 not null,
  expires_at timestamptz,
  created_by uuid not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  token text not null,
  invited_email text,
  constraint cafe_staff_codes_pkey primary key (id),
  constraint cafe_staff_codes_code_key unique (code),
  constraint cafe_staff_codes_token_key unique (token),
  constraint cafe_staff_codes_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint cafe_staff_codes_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete cascade
);

create table public.staff_shifts (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  user_id uuid not null,
  clock_in_at timestamptz default now() not null,
  clock_out_at timestamptz,
  total_break_seconds integer default 0 not null,
  notes text,
  created_at timestamptz default now() not null,
  constraint staff_shifts_pkey primary key (id),
  constraint staff_shifts_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint staff_shifts_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade
);

create table public.staff_breaks (
  id uuid default gen_random_uuid() not null,
  shift_id uuid not null,
  user_id uuid not null,
  cafe_id uuid not null,
  started_at timestamptz default now() not null,
  ended_at timestamptz,
  created_at timestamptz default now() not null,
  constraint staff_breaks_pkey primary key (id),
  constraint staff_breaks_shift_id_fkey
    foreign key (shift_id) references public.staff_shifts(id) on delete cascade,
  constraint staff_breaks_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade,
  constraint staff_breaks_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

-- ─── kds_pairing_attempts: the SHARED attempt-evidence table ──────────────
-- Used by KDS pairing (identifier = device fingerprint) AND staff joins
-- (identifier = 'staff:<uuid>'). Log rows MUST survive failed requests —
-- that is why the RPCs return in-band errors instead of RAISE (v1 A6 law).

create table public.kds_pairing_attempts (
  id uuid default gen_random_uuid() not null,
  identifier text not null,
  cafe_id uuid,
  attempted_at timestamptz default now() not null,
  success boolean default false not null,
  updated_at timestamptz default now() not null,
  constraint kds_pairing_attempts_pkey primary key (id)
);

create index idx_kds_pairing_attempts_identifier_time
  on public.kds_pairing_attempts (identifier, attempted_at desc);

-- SQL-language shift predicates (validated at creation → defined here after
-- their tables; the plpgsql tenancy predicates live in migration 01).
create or replace function public.is_on_shift(_user_id uuid, _cafe_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.staff_shifts s
    where s.user_id = _user_id and s.cafe_id = _cafe_id and s.clock_out_at is null
      and not exists (
        select 1 from public.staff_breaks b
        where b.shift_id = s.id and b.ended_at is null
      )
  );
$$;

create or replace function public.role_on_shift_count(_cafe_id uuid, _role public.app_role)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(*)::int
  from public.cafe_staff cs
  where cs.cafe_id = _cafe_id and cs.role = _role and cs.status = 'active'
    and public.is_on_shift(cs.user_id, _cafe_id);
$$;

-- ─── Invite / join RPCs ───────────────────────────────────────────────────

create or replace function public.generate_staff_invite(
  _cafe_id uuid, _role text default 'runner', _max_uses integer default null, _label text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  _u uuid := (select auth.uid());
  _code text; _token text; _invite_id uuid;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  if not public.is_cafe_owner(_u, _cafe_id) then
    raise exception 'Only the cafe owner can create invites';
  end if;
  if _role not in ('manager','cashier','chef','waiter','runner') then
    raise exception 'Invalid staff role';
  end if;
  -- 10 chars of cryptographic entropy from the DB's CSPRNG (~52 bits),
  -- replacing the client-side Math.random() 6-char codes (~31 bits).
  _code := 'RUN-' || upper(substr(encode(extensions.gen_random_bytes(10), 'hex'), 1, 10));
  _token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.cafe_staff_codes (cafe_id, code, token, role, max_uses, created_by, invited_email)
  values (_cafe_id, _code, _token, _role::public.app_role, _max_uses, _u, nullif(trim(coalesce(_label, '')), ''))
  returning id into _invite_id;
  return jsonb_build_object('id', _invite_id, 'code', _code, 'token', _token);
end $$;

create or replace function public.join_staff_with_code(_code text, _full_name text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _user uuid := (select auth.uid());
  _invite record;
  _email text;
  _identifier text;
begin
  if _user is null then raise exception 'Not signed in'; end if;

  -- Brute-force limiter: 5 failed joins per user per 15 minutes.
  -- In-band return, NEVER RAISE (RAISE rolls back the attempt-log INSERT).
  _identifier := 'staff:' || _user::text;
  if public._record_failed_attempt(_identifier) then
    return jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  end if;

  select * into _invite from public.cafe_staff_codes
  where (upper(code) = upper(trim(_code)) or token = trim(_code))
    and active = true
    and (expires_at is null or expires_at > now())
    and (max_uses is null or used_count < max_uses)
  for update;
  if not found then
    insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
    return jsonb_build_object('error', 'Invalid or expired invite');
  end if;
  if _invite.role not in ('manager','cashier','chef','waiter','runner') then
    raise exception 'Invalid staff role';
  end if;
  select email into _email from auth.users where id = _user;

  insert into public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  values (_invite.cafe_id, _user, _invite.role, 'active', nullif(trim(coalesce(_full_name, '')), ''), _email)
  on conflict (cafe_id, user_id) do update set
    role = excluded.role, status = 'active',
    full_name = coalesce(excluded.full_name, public.cafe_staff.full_name),
    email = coalesce(excluded.email, public.cafe_staff.email), updated_at = now();

  -- user_roles grant (authoritative store; profiles.role cache follows via trigger)
  insert into public.user_roles (user_id, role)
  values (_user, _invite.role)
  on conflict (user_id, role) do nothing;

  update public.cafe_staff_codes set used_count = used_count + 1 where id = _invite.id;
  perform public._record_success_attempt(_identifier, _invite.cafe_id);

  return jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role, 'status', 'active');
end $$;

-- ─── Shift / break RPCs (exact v1 error strings — Shift.tsx matches them) ─

create or replace function public.clock_in()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _staff record; _shift_id uuid;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _staff from public.cafe_staff where user_id = _u and status = 'active' limit 1;
  if not found then raise exception 'No active staff assignment'; end if;
  select id into _shift_id from public.staff_shifts where user_id = _u and clock_out_at is null limit 1;
  if _shift_id is not null then return jsonb_build_object('id', _shift_id, 'already_open', true); end if;
  insert into public.staff_shifts (cafe_id, user_id) values (_staff.cafe_id, _u) returning id into _shift_id;
  return jsonb_build_object('id', _shift_id, 'started', true);
end $$;

create or replace function public.clock_out(_notes text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _shift record; _open_break record; _extra int := 0;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _shift from public.staff_shifts where user_id = _u and clock_out_at is null for update;
  if not found then raise exception 'No open shift'; end if;
  select * into _open_break from public.staff_breaks where shift_id = _shift.id and ended_at is null for update;
  if found then
    update public.staff_breaks set ended_at = now() where id = _open_break.id;
    _extra := extract(epoch from (now() - _open_break.started_at))::int;
  end if;
  update public.staff_shifts set clock_out_at = now(), total_break_seconds = total_break_seconds + _extra,
    notes = coalesce(_notes, notes) where id = _shift.id;
  return jsonb_build_object('id', _shift.id, 'closed', true);
end $$;

create or replace function public.start_break()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _shift record; _bid uuid;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _shift from public.staff_shifts where user_id = _u and clock_out_at is null limit 1;
  if not found then raise exception 'Clock in first'; end if;
  if exists (select 1 from public.staff_breaks where shift_id = _shift.id and ended_at is null) then
    raise exception 'Break already in progress';
  end if;
  insert into public.staff_breaks (shift_id, user_id, cafe_id) values (_shift.id, _u, _shift.cafe_id) returning id into _bid;
  return jsonb_build_object('id', _bid);
end $$;

create or replace function public.end_break()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _br record; _secs int;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select b.* into _br from public.staff_breaks b join public.staff_shifts s on s.id = b.shift_id
  where b.user_id = _u and b.ended_at is null and s.clock_out_at is null for update;
  if not found then raise exception 'No active break'; end if;
  _secs := extract(epoch from (now() - _br.started_at))::int;
  update public.staff_breaks set ended_at = now() where id = _br.id;
  update public.staff_shifts set total_break_seconds = total_break_seconds + _secs where id = _br.shift_id;
  return jsonb_build_object('id', _br.id, 'seconds', _secs);
end $$;

create or replace function public.set_staff_break(_on_break boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid();
begin
  if _u is null then raise exception 'Not signed in'; end if;
  update public.cafe_staff set on_break = _on_break, updated_at = now()
  where user_id = _u and status = 'active';
  if _on_break then perform public.start_break(); else perform public.end_break(); end if;
end $$;

-- ─── Staff stats (self-scoped) ────────────────────────────────────────────

create or replace function public.get_my_staff_stats(_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _start timestamptz := now() - (_days || ' days')::interval; _out jsonb;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select jsonb_build_object(
    'orders_accepted', coalesce((select count(*) from public.orders where accepted_by = _u and accepted_at >= _start), 0),
    'orders_prepared', coalesce((select count(*) from public.orders where prepared_by = _u and ready_at >= _start), 0),
    'orders_served', coalesce((select count(*) from public.orders where served_by = _u and served_at >= _start), 0),
    'orders_completed', coalesce((select count(*) from public.orders where completed_by = _u and completed_at >= _start), 0),
    'revenue_touched', coalesce((select sum(total_amount) from public.orders
      where (accepted_by = _u or prepared_by = _u or served_by = _u or completed_by = _u)
        and payment_status = 'paid' and created_at >= _start), 0),
    'avg_prep_seconds', coalesce((select avg(extract(epoch from (ready_at - preparing_at)))
      from public.orders where prepared_by = _u and ready_at >= _start and preparing_at is not null), 0),
    'avg_serve_seconds', coalesce((select avg(extract(epoch from (served_at - ready_at)))
      from public.orders where served_by = _u and served_at >= _start and ready_at is not null), 0),
    'hours_worked', coalesce((select sum(extract(epoch from (coalesce(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
      from public.staff_shifts where user_id = _u and clock_in_at >= _start), 0),
    'open_shift', (select jsonb_build_object('id', id, 'clock_in_at', clock_in_at) from public.staff_shifts
      where user_id = _u and clock_out_at is null limit 1),
    'open_break', (select jsonb_build_object('id', b.id, 'started_at', b.started_at) from public.staff_breaks b
      join public.staff_shifts s on s.id = b.shift_id
      where b.user_id = _u and b.ended_at is null and s.clock_out_at is null limit 1)
  ) into _out;
  return _out;
end $$;

-- ─── Owner-side staff analytics (owner-gated) ─────────────────────────────

create or replace function public.get_staff_performance(_cafe_id uuid, _days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _start timestamptz := now() - (_days || ' days')::interval; _rows jsonb;
begin
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then raise exception 'Not authorised'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by (t.orders_accepted + t.orders_prepared + t.orders_served + t.orders_completed) desc), '[]'::jsonb)
  into _rows from (
    select cs.user_id, cs.role::text as role,
      coalesce(nullif(cs.full_name, ''), p.full_name, p.email, 'Staff') as name,
      coalesce(cs.email, p.email) as email, cs.status, cs.joined_at,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id and o.accepted_by = cs.user_id and o.accepted_at >= _start) as orders_accepted,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id and o.prepared_by = cs.user_id and o.ready_at >= _start) as orders_prepared,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id and o.served_by = cs.user_id and o.served_at >= _start) as orders_served,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id and o.completed_by = cs.user_id and o.completed_at >= _start) as orders_completed,
      coalesce((select sum(total_amount) from public.orders o where o.cafe_id = _cafe_id and o.payment_status = 'paid'
        and (o.accepted_by = cs.user_id or o.prepared_by = cs.user_id or o.served_by = cs.user_id or o.completed_by = cs.user_id)
        and o.created_at >= _start), 0) as revenue_touched,
      coalesce((select avg(extract(epoch from (ready_at - preparing_at))) from public.orders
        where cafe_id = _cafe_id and prepared_by = cs.user_id and ready_at >= _start and preparing_at is not null), 0)::int as avg_prep_seconds,
      coalesce((select sum(extract(epoch from (coalesce(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
        from public.staff_shifts where cafe_id = _cafe_id and user_id = cs.user_id and clock_in_at >= _start), 0) as hours_worked,
      exists(select 1 from public.staff_shifts where cafe_id = _cafe_id and user_id = cs.user_id and clock_out_at is null) as on_shift
    from public.cafe_staff cs left join public.profiles p on p.user_id = cs.user_id
    where cs.cafe_id = _cafe_id and cs.status = 'active'
  ) t;
  return jsonb_build_object('staff', _rows, 'period_days', _days);
end $$;

create or replace function public.get_staff_shifts(_cafe_id uuid, _days integer default 14)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _start timestamptz := now() - (_days || ' days')::interval; _rows jsonb;
begin
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then raise exception 'Not authorised'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t.clock_in_at desc), '[]'::jsonb) into _rows from (
    select s.id, s.user_id, s.clock_in_at, s.clock_out_at, s.total_break_seconds,
      coalesce(nullif(cs.full_name, ''), p.full_name, p.email, 'Staff') as name, cs.role::text as role
    from public.staff_shifts s
    left join public.cafe_staff cs on cs.user_id = s.user_id and cs.cafe_id = s.cafe_id
    left join public.profiles p on p.user_id = s.user_id
    where s.cafe_id = _cafe_id and s.clock_in_at >= _start
  ) t;
  return _rows;
end $$;

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.cafe_staff enable row level security;
alter table public.cafe_staff_codes enable row level security;
alter table public.staff_shifts enable row level security;
alter table public.staff_breaks enable row level security;
alter table public.kds_pairing_attempts enable row level security;

create policy "Own record" on public.cafe_staff
  for select using (user_id = (select auth.uid()));

create policy "Owner manage" on public.cafe_staff
  for all using (public.is_cafe_owner((select auth.uid()), cafe_id))
  with check (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "staff_codes_owner_select" on public.cafe_staff_codes
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "staff_codes_owner_insert" on public.cafe_staff_codes
  for insert with check (
    public.is_cafe_owner((select auth.uid()), cafe_id)
    and created_by = (select auth.uid())
    and role = 'runner'::public.app_role
  );

create policy "staff_codes_owner_update" on public.cafe_staff_codes
  for update using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "staff_codes_owner_delete" on public.cafe_staff_codes
  for delete using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Own shifts" on public.staff_shifts
  for select using (user_id = (select auth.uid()));

create policy "Owner reads shifts" on public.staff_shifts
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Own breaks" on public.staff_breaks
  for select using (user_id = (select auth.uid()));

create policy "Owner reads breaks" on public.staff_breaks
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

-- Attempt-evidence table: browser roles never touch it (the RPCs write it as
-- definer). Deny-all.
create policy "kds_attempts_deny" on public.kds_pairing_attempts
  for all using (false);

-- ─── Triggers ─────────────────────────────────────────────────────────────

create trigger trg_cafe_staff_set_updated_at
before update on public.cafe_staff
for each row execute function public.set_updated_at();

create trigger trg_cafe_staff_codes_set_updated_at
before update on public.cafe_staff_codes
for each row execute function public.set_updated_at();

create trigger trg_kds_pairing_touch
before update on public.kds_pairing_attempts
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
