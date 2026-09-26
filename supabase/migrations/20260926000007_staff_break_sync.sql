-- Staff break state must live in exactly one place: the DB.
-- Found 2026-09-26: the client called start_break (RPC) THEN
-- set_staff_break(true), but set_staff_break also performs start_break()
-- internally → 'Break already in progress' raise rolled back the whole
-- function including the on_break update it had just made. Net effect:
-- cafe_staff.on_break was NEVER set, so the "on break = no new orders"
-- gating never engaged; clock_out also left a stale true on the table.
-- Fix: start_break/end_break/clock_out keep the flag in sync themselves
-- (single writer, race-free); the client no longer calls set_staff_break.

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
  update public.cafe_staff set on_break = true, updated_at = now()
    where user_id = _u and status = 'active';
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
  update public.cafe_staff set on_break = false, updated_at = now()
    where user_id = _u and status = 'active';
  return jsonb_build_object('id', _br.id, 'seconds', _secs);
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
  update public.cafe_staff set on_break = false, updated_at = now()
    where user_id = _u and status = 'active';
  return jsonb_build_object('id', _shift.id, 'closed', true);
end $$;

-- set_staff_break stays for compatibility but is now a thin flag writer
-- (the client should not call it; start_break/end_break own the flag).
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
end $$;
