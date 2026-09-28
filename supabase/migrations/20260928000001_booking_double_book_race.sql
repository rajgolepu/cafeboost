-- ═══════════════════════════════════════════════════════════════════════════
-- v2.30 — close the booking double-booking race (2026-09-28)
--
-- PROVEN, not theorised. Two concurrent create_booking_atomic() calls for the
-- same (cafe, table, date, time) BOTH committed, leaving two confirmed
-- bookings on one table. Reproduced against the live local stack:
--
--   request A: {"ok":true,"id":"0cf2292c-…"}
--   request B: {"ok":true,"id":"54971ff5-…"}
--   → 2 rows persisted for RACE1 at 20:30
--
-- Root cause: the overlap guard was
--
--     perform 1 from public.bookings
--     where … overlap predicate …
--     for update;
--
-- `FOR UPDATE` locks the rows the predicate MATCHES. When the table is free
-- (no existing booking) that set is EMPTY, so ZERO rows are locked and the
-- two transactions never serialise. The lock only worked when a conflicting
-- row already existed — i.e. it protected the already-broken case and did
-- nothing for the case that actually creates the conflict.
--
-- Fix: take a row lock on public.tables, which ALWAYS exists for a valid
-- table_no and is validated a few lines above. That serialises every booking
-- attempt against a given table regardless of what bookings exist yet.
-- The original `for update` on bookings is KEPT as defence in depth so the
-- already-conflicting case still short-circuits.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.create_booking_atomic(
  _cafe_id uuid, _customer_user_id uuid, _customer_name text, _customer_phone text,
  _booking_date date, _booking_time text, _persons integer,
  _notes text default null, _table_no text default null,
  _occasion text default null, _requests text[] default '{}'::text[]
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

  if _table_no is not null then
    if not exists (
      select 1 from public.tables
      where cafe_id = _cafe_id and table_number = _table_no and capacity >= _persons
    ) then
      raise exception 'Table not found or too small for your party';
    end if;

    -- ── THE FIX ──────────────────────────────────────────────────────────
    -- Serialise every booking attempt on this table. The tables row always
    -- exists (validated immediately above), so this lock is always taken —
    -- unlike locking the bookings overlap set, which is empty exactly when
    -- a conflict is about to be created. A concurrent second request now
    -- blocks here until the first commits, then sees its row below and is
    -- rejected. Lock order is always cafes → tables → bookings, so this
    -- cannot deadlock against itself.
    perform 1
      from public.tables
     where cafe_id = _cafe_id and table_number = _table_no
     for update;

    -- Defence in depth: the already-conflicting case still short-circuits.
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

comment on function public.create_booking_atomic(uuid,uuid,text,text,date,text,integer,text,text,text,text[]) is
  'Creates a booking atomically. Locks the public.tables row (which always exists) to serialise concurrent attempts — locking the bookings overlap set does NOT work because it is empty exactly when a conflict is created (double-booking race proven 2026-09-28).';
