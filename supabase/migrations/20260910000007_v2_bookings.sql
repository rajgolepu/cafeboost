-- ============================================================================
-- Backend v2 — Migration 07: bookings, waitlist, availability
-- ============================================================================
-- bookings + the _atomic family + slot/table availability + waitlist.
--
-- v1 inconsistencies fixed here:
--   * FOUR overlapping SELECT policies on bookings (three generations) →
--     one canonical set.
--   * TWO duplicate set_updated_at triggers on bookings → one.
--   * cancel_booking_atomic had TWO overloads (uuid) and (uuid, text) —
--     PostgREST called whichever matched; the no-reason one lacked the
--     audit columns. v2 ships ONLY the (uuid, text) shape with the reason
--     defaulting to null (frontend always passes {_booking_id} + optional
--     _reason → same named-arg shape).
--   * Waitlist runtime bug: v1's enum lacked 'waiting'/'left' that the RPCs
--     wrote → every join_waitlist call errored. The v2 enum (migration 01)
--     contains exactly the values the code writes; the RPCs below are
--     byte-identical to v1 otherwise. The waitlist WORKS now.
--   * promote_waitlist_booking / send_booking_reminder are DROPPED (zero
--     frontend callers, and both were unguarded mutators in v1).
--   * get_booking_analytics_dashboard / get_waitlist_analytics: v1 had NO
--     owner check (any signed-in user could read ANY cafe's numbers) → both
--     now is_cafe_owner-gated. (Currently unused by pages, kept for the
--     Bookings analytics tab's future use.)
--   * create_booking_atomic now enforces can_accept_bookings — the v2
--     subscription gate extension (cancelled cafes no longer take bookings).
-- ============================================================================

create table public.bookings (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_user_id uuid,
  customer_name text not null,
  customer_phone text,
  booking_date date not null,
  booking_time text not null,
  persons integer default 1 not null,
  status public.booking_status default 'pending' not null,
  notes text,
  checked_in_at timestamptz,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  table_no text,
  confirmed_at timestamptz,
  confirmed_by uuid,
  waitlist_position integer,
  waitlist_added_at timestamptz,
  waitlist_promoted_at timestamptz,
  estimated_wait_time_minutes integer,
  waitlist_notes text,
  no_show_count integer default 0 not null,
  total_visits integer default 0 not null,
  average_spend numeric(10,2),
  preferred_time text,
  special_requests text,
  waitlist_status public.waitlist_status,
  checked_out_at timestamptz,
  occasion text,
  requests text[] default '{}',
  cancellation_reason text,
  cancelled_at timestamptz,
  cancelled_by uuid,
  constraint bookings_pkey primary key (id),
  constraint bookings_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint bookings_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete set null,
  constraint bookings_cancelled_by_fkey
    foreign key (cancelled_by) references auth.users(id) on delete set null
);

create index idx_bookings_cafe_date on public.bookings (cafe_id, booking_date, booking_time);
create index idx_bookings_customer on public.bookings (customer_user_id);

create table public.customer_feedback (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_id uuid not null,
  order_id uuid,
  booking_id uuid,
  rating integer not null,
  category text default 'general' not null,
  comments text,
  anonymous boolean default false not null,
  responded boolean default false not null,
  response text,
  responded_by uuid,
  responded_at timestamptz,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint customer_feedback_pkey primary key (id),
  constraint customer_feedback_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint customer_feedback_customer_id_fkey
    foreign key (customer_id) references auth.users(id) on delete cascade,
  -- v1 had NO FK here (booking_id dangled) — fixed:
  constraint customer_feedback_booking_id_fkey
    foreign key (booking_id) references public.bookings(id) on delete set null,
  constraint customer_feedback_rating_check check (rating between 1 and 5)
);

-- ─── Availability RPCs (anon-safe: public lookups by design) ───────────────

create or replace function public.check_slot_availability(_cafe_id uuid, _date date, _time text)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $$
declare _cap integer; _taken integer;
begin
  select slot_capacity into _cap from public.cafes where id = _cafe_id;
  if _cap is null then _cap := 4; end if;
  select coalesce(sum(persons), 0) into _taken from public.bookings
  where cafe_id = _cafe_id and booking_date = _date and booking_time = _time
    and status not in ('cancelled','no_show');
  return jsonb_build_object('capacity', _cap * 8, 'taken', _taken, 'remaining', greatest(0, _cap * 8 - _taken));
end $$;

create or replace function public.get_available_slots_for_cafe(_cafe_id uuid, _booking_date date, _persons integer)
returns table(
  time_slot text, total_tables integer, available_tables integer,
  remaining_seats integer, is_quiet_hour boolean, is_popular boolean
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _duration_min integer;
  _day_config jsonb;
  _open_time time;
  _close_time time;
  _is_closed boolean;
  _quiet_hours jsonb;
  _slot time;
  _total integer;
  _avail integer;
  _seats integer;
  _popular_times text[];
  _last_seating time;
  _interval_min integer := 15;  -- industry standard
begin
  select booking_duration_minutes, opening_hours, quiet_hours
    into _duration_min, _day_config, _quiet_hours
  from public.cafes where id = _cafe_id;
  if _duration_min is null then _duration_min := 90; end if;

  -- Opening hours for this day-of-week
  _is_closed := coalesce((_day_config ->> to_char(_booking_date, 'dy'))::jsonb ->> 'closed', 'false')::boolean;
  if _is_closed then return; end if;

  _day_config := _day_config -> to_char(_booking_date, 'dy');
  _open_time := coalesce((_day_config ->> 'open')::time, '08:00'::time);
  _close_time := coalesce((_day_config ->> 'close')::time, '22:00'::time);

  -- Top 3 most-booked time slots historically
  select array_agg(t order by t.cnt desc) into _popular_times
  from (
    select to_char(booking_time::time, 'HH24:MI') as t, count(*) as cnt
    from public.bookings
    where cafe_id = _cafe_id and status in ('confirmed', 'checked_in', 'completed')
    group by to_char(booking_time::time, 'HH24:MI')
    order by cnt desc
    limit 3
  ) t;
  if _popular_times is null or array_length(_popular_times, 1) is null then
    _popular_times := array['12:30','13:00','19:00','19:30','20:00'];
  end if;

  select count(*), coalesce(sum(capacity), 0) into _total, _seats
  from public.tables where cafe_id = _cafe_id and status in ('available', 'reserved');

  -- Last seating: close - duration (booking must not extend past close)
  _last_seating := _close_time - (_duration_min || ' minutes')::interval;

  _slot := _open_time;
  while _slot <= _last_seating loop
    _avail := (
      select count(*) from public.tables t
      where t.cafe_id = _cafe_id
        and t.status in ('available', 'reserved')
        and t.capacity >= _persons
        and not exists (
          select 1 from public.bookings b
          where b.cafe_id = _cafe_id
            and b.table_no = t.table_number
            and b.booking_date = _booking_date
            and b.status in ('confirmed', 'pending', 'checked_in')
            and b.booking_time::time < (_slot + (_duration_min || ' minutes')::interval)
            and (b.booking_time::time + (_duration_min || ' minutes')::interval) > _slot
        )
    );

    time_slot := to_char(_slot, 'HH24:MI');
    total_tables := _total;
    available_tables := _avail;
    remaining_seats := _seats;
    is_quiet_hour := coalesce(_quiet_hours @> to_jsonb(to_char(_slot, 'HH24:MI')), false);
    is_popular := time_slot = any(_popular_times);
    return next;
    _slot := _slot + (_interval_min || ' minutes')::interval;
  end loop;
end $$;

create or replace function public.get_available_tables_for_booking(
  _cafe_id uuid, _persons integer, _booking_date date, _booking_time text
)
returns table(table_id uuid, table_number text, table_name text, seats integer, location_description text)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _duration_min integer;
  _start_time time;
  _end_time time;
begin
  -- DEFINER (like the other booking RPCs): the table_sessions subquery would
  -- recurse under anon callers — this is a public availability lookup.
  select booking_duration_minutes into _duration_min from public.cafes where id = _cafe_id;
  if _duration_min is null then _duration_min := 90; end if;

  _start_time := _booking_time::time;
  _end_time := _start_time + (_duration_min || ' minutes')::interval;

  return query
  select t.id, t.table_number::text, t.table_name::text, t.capacity, t.location_description
  from public.tables t
  where t.cafe_id = _cafe_id
    and t.capacity >= _persons
    and not exists (
      select 1 from public.bookings b
      where b.cafe_id = _cafe_id
        and b.table_no = t.table_number
        and b.booking_date = _booking_date
        and b.status in ('confirmed', 'pending', 'checked_in')
        and b.booking_time::time < _end_time
        and (b.booking_time::time + (_duration_min || ' minutes')::interval) > _start_time
    )
    -- Physical constraints: not out of service/cleaning, no open dining
    -- session (a table mid-meal can't be booked now).
    and t.status in ('available', 'reserved')
    and not exists (
      select 1 from public.table_sessions s
      where s.table_id = t.id and s.state = 'open'
    )
  order by t.capacity asc, t.table_number asc;
end $$;

-- ─── The _atomic family ───────────────────────────────────────────────────

create or replace function public.create_booking_atomic(
  _cafe_id uuid, _customer_user_id uuid, _customer_name text, _customer_phone text,
  _booking_date date, _booking_time text, _persons integer, _notes text default null,
  _table_no text default null, _occasion text default null, _requests text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _booking_id uuid;
  _duration_min integer;
  _start_time time;
  _end_time time;
  _accepts boolean;
begin
  if (select auth.uid()) is null or (select auth.uid()) != _customer_user_id then
    raise exception 'Not authorised';
  end if;
  if _persons < 1 or _persons > 20 then raise exception 'Invalid party size'; end if;

  select accept_reservations, booking_duration_minutes
  into _accepts, _duration_min
  from public.cafes where id = _cafe_id;

  if _accepts is not true then
    raise exception 'This cafe is not accepting reservations right now';
  end if;

  -- v2: subscription gate (cancelled/past-due cafes stop taking bookings).
  if not public.can_accept_bookings(_cafe_id) then
    raise exception 'This cafe is not accepting reservations right now';
  end if;

  if _duration_min is null then _duration_min := 90; end if;

  _start_time := _booking_time::time;
  _end_time := _start_time + (_duration_min || ' minutes')::interval;

  -- If table specified, validate it exists and check for overlaps
  if _table_no is not null then
    if not exists (
      select 1 from public.tables
      where cafe_id = _cafe_id and table_number = _table_no and capacity >= _persons
    ) then
      raise exception 'Table not found or too small for your party';
    end if;

    perform 1 from public.bookings
    where cafe_id = _cafe_id
      and table_no = _table_no
      and booking_date = _booking_date
      and status in ('confirmed', 'pending', 'checked_in')
      and booking_time::time < _end_time
      and (booking_time::time + (_duration_min || ' minutes')::interval) > _start_time
    for update;

    if found then
      raise exception 'This table is already booked for that time';
    end if;
  end if;

  insert into public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, table_no, status,
    occasion, requests
  ) values (
    _cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, _table_no, 'confirmed',
    _occasion, _requests
  )
  returning id into _booking_id;

  -- If a table was chosen, mark it reserved immediately
  if _table_no is not null then
    update public.tables
       set status = 'reserved',
           current_booking_id = _booking_id,
           updated_at = now()
     where cafe_id = _cafe_id and table_number = _table_no;
  end if;

  return _booking_id;
end $$;

create or replace function public.modify_booking_atomic(
  _booking_id uuid, _new_date date default null, _new_time text default null,
  _new_persons integer default null, _new_table_no text default null,
  _new_occasion text default '__SENTINEL_NO_CHANGE__', _new_requests text[] default array['__SENTINEL_NO_CHANGE__']
)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _caller uuid := auth.uid();
  _row public.bookings;
  _old_table_no text;
  _cafe_id uuid;
  _duration_min integer;
  _new_start time;
  _new_end time;
  _new_date_resolved date;
  _min_lead_min integer := 30;
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  -- Lock the booking row to prevent concurrent modifications
  select * into _row from public.bookings where id = _booking_id for update;
  if _row.id is null then raise exception 'Booking not found'; end if;
  if _row.customer_user_id != _caller then raise exception 'Not your booking'; end if;
  if _row.status not in ('pending', 'confirmed', 'checked_in') then
    raise exception 'Cannot modify a % booking', _row.status;
  end if;

  _cafe_id := _row.cafe_id;
  _old_table_no := _row.table_no;
  _new_date_resolved := coalesce(_new_date, _row.booking_date);

  -- Reject past dates (cafe-local calendar date)
  if _new_date_resolved < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'New date is in the past';
  end if;

  select booking_duration_minutes into _duration_min from public.cafes where id = _cafe_id;
  _duration_min := coalesce(_duration_min, 90);

  -- ALWAYS resolve the slot window from the (possibly unchanged) values so a
  -- table-only move still gets a real conflict check.
  _new_start := coalesce(_new_time::time, _row.booking_time::time);
  _new_end := _new_start + (_duration_min || ' minutes')::interval;

  -- Minimum lead time only applies when the slot itself moves.
  if _new_time is not null or _new_date is not null then
    if _new_date_resolved = (now() at time zone 'Asia/Kolkata')::date
       and _new_start::time < (now() at time zone 'Asia/Kolkata')::time + (_min_lead_min || ' minutes')::interval then
      raise exception 'New slot is too close — need at least 30 minutes lead time';
    end if;
  end if;

  -- Conflict check on the new table (if changed)
  if _new_table_no is not null and _new_table_no != _old_table_no then
    if exists (
      select 1 from public.bookings
      where cafe_id = _cafe_id
        and id != _booking_id
        and status in ('confirmed', 'pending', 'checked_in')
        and table_no = _new_table_no
        and booking_date = _new_date_resolved
        and booking_time::time < _new_end
        and (booking_time::time + (_duration_min || ' minutes')::interval) > _new_start
    ) then
      raise exception 'That table is already booked for that time';
    end if;
  end if;

  -- Apply changes
  update public.bookings
     set booking_date = coalesce(_new_date, booking_date),
         booking_time = coalesce(_new_time, booking_time),
         persons = coalesce(_new_persons, persons),
         table_no = case when _new_table_no is distinct from _old_table_no then _new_table_no else table_no end,
         occasion = case when _new_occasion != '__SENTINEL_NO_CHANGE__' then _new_occasion else occasion end,
         requests = case
           when _new_requests = array['__SENTINEL_NO_CHANGE__'] then requests
           else _new_requests
         end,
         updated_at = now()
   where id = _booking_id
   returning * into _row;

  -- Reassign tables using the captured OLD value
  if _new_table_no is distinct from _old_table_no then
    if _old_table_no is not null then
      update public.tables
        set status = 'available', current_booking_id = null, updated_at = now()
      where cafe_id = _cafe_id
        and table_number = _old_table_no
        and current_booking_id = _booking_id;
    end if;
    if _new_table_no is not null then
      update public.tables
        set status = 'reserved', current_booking_id = _booking_id, updated_at = now()
      where cafe_id = _cafe_id and table_number = _new_table_no;
    end if;
  end if;

  return _row;
end $$;

create or replace function public.cancel_booking_atomic(_booking_id uuid, _reason text default null)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _cafe_id uuid;
  _table_no text;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select b.cafe_id, b.customer_user_id, b.table_no
    into _cafe_id, _row.customer_user_id, _table_no
  from public.bookings b where b.id = _booking_id;
  if _cafe_id is null then raise exception 'Booking not found'; end if;

  -- Customer can cancel their own; owner can cancel anyone's
  if _row.customer_user_id != _caller and not public.is_cafe_owner(_caller, _cafe_id) then
    raise exception 'Not authorised';
  end if;

  update public.bookings
     set status = 'cancelled',
         cancellation_reason = _reason,
         cancelled_at = now(),
         cancelled_by = _caller,
         updated_at = now()
   where id = _booking_id
   returning * into _row;

  -- Free the assigned table
  if _table_no is not null then
    update public.tables
       set status = 'available',
           current_booking_id = null,
           updated_at = now()
     where cafe_id = _cafe_id and table_number = _table_no;
  end if;

  return _row;
end $$;

-- ─── Owner-side booking workflow ──────────────────────────────────────────

create or replace function public.check_in_booking(_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _cafe_id uuid;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select b.cafe_id, b.table_no into _cafe_id, _row.table_no
  from public.bookings b where b.id = _booking_id;
  if _cafe_id is null then raise exception 'Booking not found'; end if;
  if not public.is_cafe_owner(_caller, _cafe_id) then
    raise exception 'Not authorised';
  end if;

  update public.bookings
     set status = 'checked_in',
         checked_in_at = now(),
         updated_at = now()
   where id = _booking_id
  returning * into _row;

  if _row.table_no is not null then
    update public.tables
       set status = 'occupied',
           current_booking_id = _booking_id,
           updated_at = now()
     where cafe_id = _cafe_id and table_number = _row.table_no;
  end if;

  return _row;
end $$;

create or replace function public.complete_booking(_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _cafe_id uuid;
  _table_no text;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select b.cafe_id, b.table_no into _cafe_id, _table_no
  from public.bookings b where b.id = _booking_id;
  if _cafe_id is null then raise exception 'Booking not found'; end if;
  if not public.is_cafe_owner(_caller, _cafe_id) then
    raise exception 'Not authorised';
  end if;

  update public.bookings
     set status = 'completed',
         checked_out_at = now(),
         updated_at = now()
   where id = _booking_id
  returning * into _row;

  if _table_no is not null then
    update public.tables
       set status = 'available',
           current_booking_id = null,
           updated_at = now()
     where cafe_id = _cafe_id and table_number = _table_no;
  end if;

  return _row;
end $$;

create or replace function public.increment_no_show_count(_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _cafe_id uuid;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select b.cafe_id into _cafe_id from public.bookings b where b.id = _booking_id;
  if _cafe_id is null then raise exception 'Booking not found'; end if;
  if not public.is_cafe_owner(_caller, _cafe_id) then
    raise exception 'Not authorised';
  end if;

  update public.bookings
     set status = 'no_show',
         no_show_count = coalesce(no_show_count, 0) + 1,
         updated_at = now()
   where id = _booking_id
  returning * into _row;

  return _row;
end $$;

create or replace function public.assign_table_to_booking(_booking_id uuid, _table_no text)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _cafe_id uuid;
  _table_id uuid;
  _table_status public.table_status;
  _start_time time;
  _end_time time;
  _duration_min integer;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select b.cafe_id, b.booking_date, b.booking_time::time
    into _cafe_id, _row.booking_date, _start_time
  from public.bookings b where b.id = _booking_id;
  if _cafe_id is null then raise exception 'Booking not found'; end if;
  if not public.is_cafe_owner(_caller, _cafe_id) then
    raise exception 'Not authorised';
  end if;

  select booking_duration_minutes into _duration_min from public.cafes where id = _cafe_id;
  if _duration_min is null then _duration_min := 90; end if;
  _end_time := _start_time + (_duration_min || ' minutes')::interval;

  select id, status into _table_id, _table_status from public.tables
   where cafe_id = _cafe_id and table_number = _table_no;
  if _table_id is null then raise exception 'Table not found'; end if;

  if _table_status = 'occupied' then
    raise exception 'Table is currently occupied (walk-in)';
  end if;
  if _table_status = 'out_of_service' then
    raise exception 'Table is out of service';
  end if;

  -- Overlapping bookings on this table
  if exists (
    select 1 from public.bookings
     where cafe_id = _cafe_id
       and table_no = _table_no
       and id != _booking_id
       and booking_date = _row.booking_date
       and status in ('confirmed', 'pending', 'checked_in')
       and booking_time::time < _end_time
       and (booking_time::time + (_duration_min || ' minutes')::interval) > _start_time
  ) then
    raise exception 'Table is already booked for that time';
  end if;

  update public.bookings
     set table_no = _table_no, updated_at = now()
   where id = _booking_id
  returning * into _row;

  update public.tables
     set current_booking_id = _booking_id,
         status = 'reserved',
         updated_at = now()
   where id = _table_id;

  return _row;
end $$;

-- ─── Waitlist (works now — the enum contains the written values) ──────────

create or replace function public.join_waitlist(
  _cafe_id uuid, _booking_date date, _booking_time text, _persons integer,
  _customer_name text, _customer_phone text default null, _notes text default null
)
returns table(booking_id uuid, waitlist_pos integer, estimated_wait_minutes integer)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _caller uuid := auth.uid();
  _new_booking_id uuid;
  _existing_position integer;
  _pos integer;
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  -- Already on the waitlist for this slot?
  select b.id, b.waitlist_position into _new_booking_id, _existing_position
  from public.bookings b
  where b.cafe_id = _cafe_id
    and b.customer_user_id = _caller
    and b.booking_date = _booking_date
    and b.booking_time = _booking_time
    and b.waitlist_status is not null
    and b.waitlist_status != 'left'
    and b.waitlist_status != 'cancelled';
  if _new_booking_id is not null then
    return query select _new_booking_id, coalesce(_existing_position, 0), 15;
    return;
  end if;

  -- Next position
  select coalesce(max(b.waitlist_position), 0) + 1 into _pos
  from public.bookings b
  where b.cafe_id = _cafe_id
    and b.booking_date = _booking_date
    and b.booking_time = _booking_time
    and b.waitlist_status is not null
    and b.waitlist_status != 'left'
    and b.waitlist_status != 'cancelled';

  insert into public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status,
    waitlist_status, waitlist_position, waitlist_added_at
  ) values (
    _cafe_id, _caller, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'pending',
    'active', _pos, now()
  )
  returning id into _new_booking_id;

  return query select _new_booking_id, _pos, 15;
end $$;

create or replace function public.leave_waitlist(_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _row public.bookings;
  _caller uuid := auth.uid();
begin
  if _caller is null then raise exception 'Not signed in'; end if;

  select * into _row from public.bookings where id = _booking_id;
  if _row.id is null then raise exception 'Booking not found'; end if;
  if _row.customer_user_id != _caller and not public.is_cafe_owner(_caller, _row.cafe_id) then
    raise exception 'Not authorised';
  end if;
  if _row.waitlist_status is null or _row.waitlist_status = 'left' then
    raise exception 'Not on waitlist';
  end if;

  update public.bookings
     set waitlist_status = 'left',
         status = 'cancelled',
         updated_at = now()
   where id = _booking_id
   returning * into _row;

  return _row;
end $$;

-- ─── Booking analytics (owner-gated — v1 had NO auth check) ───────────────

create or replace function public.get_booking_analytics_dashboard(_cafe_id uuid, _days_back integer default 30)
returns table(
  total_bookings bigint, confirmed_bookings bigint, waitlist_bookings bigint,
  no_show_count bigint, cancellation_rate numeric, average_party_size numeric,
  peak_hour text, most_popular_day text, revenue_from_bookings numeric,
  repeat_customer_rate numeric
)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- v2 fix: v1 shipped this with zero caller checks — any signed-in user
  -- could read any cafe's booking analytics.
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then
    raise exception 'Not authorised' using errcode = 'insufficient_privilege';
  end if;

  return query
  with bs as (
    select b.*, o.total_amount as order_amount,
      lag(b.customer_user_id) over (partition by b.customer_user_id order by b.created_at) as prev_booking
    from public.bookings b left join public.orders o on o.customer_user_id = b.customer_user_id
      and o.cafe_id = b.cafe_id and o.created_at::date = b.booking_date
    where b.cafe_id = _cafe_id and b.booking_date >= current_date - (_days_back || ' days')::interval
  ), agg as (
    select count(*) as total, count(*) filter (where status = 'confirmed') as confirmed,
      count(*) filter (where waitlist_position is not null) as waitlist,
      count(*) filter (where status = 'no_show') as no_shows,
      count(*) filter (where status = 'cancelled') as cancelled,
      avg(persons) as avg_party,
      mode() within group (order by extract(hour from booking_time::time)) as peak_h,
      mode() within group (order by extract(dow from booking_date)) as peak_d,
      sum(coalesce(order_amount, 0)) as revenue,
      count(distinct customer_user_id) as unique_c,
      count(distinct customer_user_id) filter (where prev_booking is not null) as repeat_c
    from bs
  )
  select total::bigint, confirmed::bigint, waitlist::bigint, no_shows::bigint,
    (cancelled::numeric / nullif(total, 0) * 100), avg_party,
    lpad(peak_h::text, 2, '0') || ':00',
    case peak_d when 0 then 'Sunday' when 1 then 'Monday' when 2 then 'Tuesday'
      when 3 then 'Wednesday' when 4 then 'Thursday' when 5 then 'Friday' when 6 then 'Saturday' end,
    revenue, (repeat_c::numeric / nullif(unique_c, 0) * 100)
  from agg;
end $$;

create or replace function public.get_waitlist_analytics(
  _cafe_id uuid, _start_date date default null, _end_date date default null
)
returns table(
  total_waitlist_bookings bigint, average_wait_time_minutes numeric,
  promotion_rate numeric, average_party_size numeric,
  peak_waitlist_time text, most_common_party_size integer
)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- v2 fix: signed-in-only check → owner check.
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then
    raise exception 'Not authorised' using errcode = 'insufficient_privilege';
  end if;
  return query
  with wd as (
    select *, case when waitlist_status = 'promoted' then 1 else 0 end as promoted
    from public.bookings where cafe_id = _cafe_id and waitlist_position is not null
      and (_start_date is null or booking_date >= _start_date)
      and (_end_date is null or booking_date <= _end_date)
  )
  select count(*)::bigint, avg(estimated_wait_time_minutes), avg(promoted::integer) * 100,
    avg(persons), mode() within group (order by booking_time),
    mode() within group (order by persons)::integer
  from wd;
end $$;

-- ─── Booking notification trigger ────────────────────────────────────────

create or replace function public.notify_owner_new_booking()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _owner uuid;
begin
  select owner_user_id into _owner from public.cafes where id = new.cafe_id;
  if _owner is null then return new; end if;
  insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  values (_owner, new.cafe_id, 'new_booking', 'New booking from ' || new.customer_name,
    new.booking_date::text || ' at ' || new.booking_time || ' · ' || new.persons::text || ' people', new.id);
  insert into public.activity_logs (cafe_id, message, kind)
  values (new.cafe_id, 'New booking from ' || new.customer_name, 'booking');
  return new;
end $$;

create trigger trg_notify_new_booking
after insert on public.bookings
for each row execute function public.notify_owner_new_booking();

create trigger trg_bookings_set_updated_at
before update on public.bookings
for each row execute function public.set_updated_at();

-- ─── RLS ──────────────────────────────────────────────────────────────────
-- SELECT for owner/staff/customer; the ONLY direct write is the customer's
-- own-booking notes update (the one direct write the frontend makes —
-- app/Bookings.tsx updates notes). Everything else goes through _atomic RPCs.

alter table public.bookings enable row level security;

create policy "Customer read own bookings" on public.bookings
  for select using (customer_user_id = (select auth.uid()));

create policy "Owner read bookings" on public.bookings
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Staff read bookings" on public.bookings
  for select using (public.is_active_cafe_staff((select auth.uid()), cafe_id));

create policy "Customer update own booking notes" on public.bookings
  for update to authenticated
  using (
    customer_user_id = (select auth.uid())
    and status in ('pending','confirmed')
  )
  with check (
    customer_user_id = (select auth.uid())
    and status in ('pending','confirmed')
  );

alter table public.customer_feedback enable row level security;

create policy "Own feedback" on public.customer_feedback
  for all using (customer_id = (select auth.uid()))
  with check (customer_id = (select auth.uid()));

create policy "Owner reads feedback" on public.customer_feedback
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

notify pgrst, 'reload schema';
