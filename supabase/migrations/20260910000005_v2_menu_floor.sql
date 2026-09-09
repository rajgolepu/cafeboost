-- ============================================================================
-- Backend v2 — Migration 05: menu & floor
-- ============================================================================
-- menu_items / tables / table_sessions / table_session_members + RPCs.
--
-- v1 holes fixed here:
--   * tables had a "Public read" policy USING (true) — anon saw every cafe's
--     tables incl. notes, qr_code_url, location_description. DROPPED: no anon
--     path reads the table directly (customer availability lookups go through
--     get_available_slots_for_cafe / get_available_tables_for_booking which
--     are SECURITY DEFINER). Verified by grep before dropping.
--   * table_sessions never made it into the realtime publication (the v1
--     DO-block swallowed the exception) — added in migration 13.
--   * menu_items public read anchored on cafes_safe (v1 DR-001 law: anchoring
--     on cafes would leak secret columns / hide menus).
-- ============================================================================

create table public.menu_items (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  category text not null,
  name text not null,
  description text,
  price numeric(10,2) default 0 not null,
  image_url text,
  emoji text,
  tags text[] default '{}' not null,
  available boolean default true not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint menu_items_pkey primary key (id),
  constraint menu_items_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

comment on column public.menu_items.image_url is
  'Optional URL to an image of the menu item (hosted externally).';

create table public.tables (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  table_number varchar(20) not null,
  table_name varchar(100),
  capacity integer default 2 not null,
  status public.table_status default 'available' not null,
  current_order_id uuid,
  current_booking_id uuid,
  location_description text,
  qr_code_url text,
  notes text,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  qr_code_generated_at timestamptz,
  table_tags text[] default '{}',
  constraint tables_pkey primary key (id),
  constraint tables_cafe_id_table_number_key unique (cafe_id, table_number),
  constraint tables_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

comment on column public.tables.table_tags is
  'Tags like window,quiet,outlet,booth,patio,group,bar,highchair_accessible,wheelchair_accessible';

create table public.table_sessions (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  table_id uuid not null,
  table_no text not null,
  state text default 'open' not null,
  join_code text,
  opened_by uuid,
  opened_at timestamptz default now() not null,
  closed_at timestamptz,
  closed_reason text,
  closed_by uuid,
  order_count integer default 0 not null,
  last_order_at timestamptz,
  created_at timestamptz default now() not null,
  constraint table_sessions_pkey primary key (id),
  constraint table_sessions_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint table_sessions_table_id_fkey
    foreign key (table_id) references public.tables(id) on delete cascade,
  constraint table_session_state check (state in ('open','closed'))
);

comment on table public.table_sessions is
  'A dining session at one physical table — opened by the first table-QR order, joined by friends via code, closed when all orders finish. The single source of truth for table occupancy in ordering.';

comment on column public.table_sessions.join_code is
  'Shareable 6-digit code; the opener shows it to friends so they can join the same table session. NULL after close.';

create table public.table_session_members (
  session_id uuid not null,
  user_id uuid not null,
  role text default 'member' not null,
  joined_at timestamptz default now() not null,
  constraint table_session_members_pkey primary key (session_id, user_id),
  constraint table_session_members_session_id_fkey
    foreign key (session_id) references public.table_sessions(id) on delete cascade,
  constraint table_session_members_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade,
  constraint table_session_member_role check (role in ('opener','member'))
);

-- ─── Table session helpers (used by order triggers in migration 06) ───────

create or replace function public._upsert_table_session_for_order(
  p_cafe_id uuid, p_table_id uuid, p_table_no text, p_customer uuid, p_order_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _sid uuid; _code text;
begin
  select id into _sid from public.table_sessions
   where table_id = p_table_id and state = 'open'
   for update;
  if _sid is null then
    loop
      _code := public.gen_table_join_code();
      exit when not exists (select 1 from public.table_sessions
        where cafe_id = p_cafe_id and state = 'open' and join_code = _code);
    end loop;
    insert into public.table_sessions
      (cafe_id, table_id, table_no, state, join_code, opened_by, order_count, last_order_at)
    values (p_cafe_id, p_table_id, p_table_no, 'open', _code, p_customer, 1, now())
    returning id into _sid;
    if p_customer is not null then
      insert into public.table_session_members (session_id, user_id, role)
      values (_sid, p_customer, 'opener')
      on conflict do nothing;
    end if;
  else
    update public.table_sessions
       set order_count = order_count + 1, last_order_at = now()
     where id = _sid;
    if p_customer is not null then
      insert into public.table_session_members (session_id, user_id, role)
      values (_sid, p_customer, 'member')
      on conflict do nothing;
    end if;
  end if;
  return _sid;
end $$;

create or replace function public._try_close_table_session(
  p_table_id uuid, p_closed_by uuid default null, p_reason text default 'auto_all_orders_done'
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _sid uuid; _cafe uuid;
begin
  select id, cafe_id into _sid, _cafe from public.table_sessions
   where table_id = p_table_id and state = 'open'
   for update;
  if _sid is null then return false; end if;

  if exists (
    select 1 from public.orders o
     where o.cafe_id = _cafe
       and o.table_no = (select table_no from public.table_sessions where id = _sid)
       and o.status in ('placed', 'accepted', 'preparing', 'ready', 'served')
  ) then
    return false;  -- still live orders on this table
  end if;

  update public.table_sessions
     set state = 'closed', closed_at = now(), closed_reason = p_reason, closed_by = p_closed_by,
         join_code = null
   where id = _sid;
  return true;
end $$;

-- ─── Session RPCs ─────────────────────────────────────────────────────────

create or replace function public.get_table_session_state(_cafe_id uuid, _table_no text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _t record; _s record; _out jsonb;
begin
  select id, status, capacity into _t from public.tables
   where cafe_id = _cafe_id and table_number = _table_no;
  if not found then
    return jsonb_build_object('exists', false);
  end if;

  select s.id, s.state, s.join_code, s.opened_at,
         (select count(*) from public.table_session_members m where m.session_id = s.id) as members
    into _s
    from public.table_sessions s
   where s.table_id = _t.id and s.state = 'open';

  _out := jsonb_build_object(
    'exists', true,
    'table_no', _table_no,
    'status', _t.status,
    'capacity', _t.capacity,
    'session_open', _s.id is not null,
    'members_count', coalesce(_s.members, 0),
    'live_orders', (select count(*) from public.orders o
      where o.cafe_id = _cafe_id and o.table_no = _table_no
        and o.status in ('placed', 'accepted', 'preparing', 'ready', 'served'))
  );

  -- Expose the join code only to the session members or the cafe
  -- owner/staff (a friend at the table asks the opener for the code).
  if _s.id is not null then
    declare _u uuid := (select auth.uid());
    begin
      if _u is not null and (
        exists (select 1 from public.table_session_members m where m.session_id = _s.id and m.user_id = _u)
        or exists (select 1 from public.cafes c where c.id = _cafe_id and c.owner_user_id = _u)
      ) then
        _out := _out || jsonb_build_object('join_code', _s.join_code, 'session_id', _s.id);
      end if;
    end;
  end if;
  return _out;
end $$;

create or replace function public.join_table_session(_cafe_id uuid, _join_code text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid()); _sid uuid; _tid uuid;
begin
  if _u is null then
    raise exception 'Sign in to join the table' using errcode = 'insufficient_privilege';
  end if;

  select s.id, s.table_id into _sid, _tid
    from public.table_sessions s
   where s.cafe_id = _cafe_id and s.state = 'open' and s.join_code = _join_code
   for update;
  if _sid is null then
    raise exception 'That code doesn''t match any open table here' using errcode = 'check_violation';
  end if;

  insert into public.table_session_members (session_id, user_id, role)
  values (_sid, _u, 'member')
  on conflict do nothing;

  return _sid;
end $$;

create or replace function public.close_table_session(_session_id uuid, _reason text default 'owner_closed')
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid()); _s record;
begin
  if _u is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _s from public.table_sessions where id = _session_id and state = 'open';
  if _s.id is null then return false; end if;
  if not (public.is_cafe_owner(_u, _s.cafe_id) or public.is_active_cafe_staff(_u, _s.cafe_id)) then
    raise exception 'Not authorised' using errcode = 'insufficient_privilege';
  end if;

  update public.table_sessions
     set state = 'closed', closed_at = now(), closed_reason = _reason,
         closed_by = _u, join_code = null
   where id = _session_id;

  update public.tables
     set status = 'available', current_order_id = null, updated_at = now()
   where id = _s.table_id and status = 'occupied';
  return true;
end $$;

-- ─── Table management RPC ─────────────────────────────────────────────────

create or replace function public.update_table_status(
  _table_id uuid, _status public.table_status, _order_id uuid default null, _booking_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _t record;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _t from public.tables where id = _table_id;
  if not found then raise exception 'Table not found'; end if;
  if not (public.is_cafe_owner(_u, _t.cafe_id) or public.is_active_cafe_staff(_u, _t.cafe_id)) then
    raise exception 'Not authorised';
  end if;
  update public.tables set status = _status, current_order_id = _order_id, current_booking_id = _booking_id,
    updated_at = now() where id = _table_id;
  return _table_id;
end $$;

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.menu_items enable row level security;
alter table public.tables enable row level security;
alter table public.table_sessions enable row level security;
alter table public.table_session_members enable row level security;

-- menu_items: anon read for ONBOARDED cafes only (anchored on cafes_safe —
-- DR-001: never anchor on cafes here, it either leaks secrets or hides menus).
create policy "Public read menu" on public.menu_items
  for select using (
    exists (
      select 1 from public.cafes_safe cs
      where cs.id = menu_items.cafe_id and cs.onboarding_completed = true
    )
  );

create policy "Owner manage menu" on public.menu_items
  for all using (public.is_cafe_owner((select auth.uid()), cafe_id))
  with check (public.is_cafe_owner((select auth.uid()), cafe_id));

-- tables: owner + active staff (no public policy — see migration header).
create policy "Owner manage" on public.tables
  for all using (public.is_cafe_owner((select auth.uid()), cafe_id))
  with check (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Staff read tables" on public.tables
  for select using (public.is_active_cafe_staff((select auth.uid()), cafe_id));

-- table_sessions: owner/staff read; session members read their session.
create policy "table_sessions_read" on public.table_sessions
  for select using (
    public.is_cafe_owner((select auth.uid()), cafe_id)
    or public.is_active_cafe_staff((select auth.uid()), cafe_id)
    or exists (
      select 1 from public.table_session_members m
      where m.session_id = table_sessions.id and m.user_id = (select auth.uid())
    )
  );

create policy "table_session_members_read" on public.table_session_members
  for select using (
    exists (
      select 1 from public.table_sessions s
      where s.id = table_session_members.session_id
        and (
          public.is_cafe_owner((select auth.uid()), s.cafe_id)
          or public.is_active_cafe_staff((select auth.uid()), s.cafe_id)
        )
    )
    or user_id = (select auth.uid())
  );

-- ─── Triggers ─────────────────────────────────────────────────────────────

create trigger trg_menu_items_set_updated_at
before update on public.menu_items
for each row execute function public.set_updated_at();

create trigger update_tables_updated_at
before update on public.tables
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
