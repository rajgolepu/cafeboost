-- ═══════════════════════════════════════════════════════════════════════════
-- BOOKING REMINDERS (full-product audit 2026-09-30)
--
-- The v2 cleanup deliberately dropped send_booking_reminder with the note
-- "ready-to-wire" (send-email existed with zero callers). This wires it:
--
--   bookings.reminder_sent_at          — one-shot marker
--   collect_booking_reminders()        — service-only feed: confirmed
--     bookings starting within the window whose customer has an email,
--     not yet reminded (maintenance-tick calls it every 30 min and emails
--     via send-email's booking_reminder template, then marks each row)
--   mark_booking_reminder_sent()       — idempotent marker set
--
-- No-show FEES stay out of scope here (config columns exist but collection
-- needs Razorpay mandates — a deliberate future decision, not an omission).
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.bookings add column if not exists reminder_sent_at timestamptz;

create or replace function public.collect_booking_reminders(p_window_hours integer default 24, p_limit integer default 50)
returns table (
  booking_id uuid, cafe_id uuid, cafe_name text, customer_name text,
  customer_email text, booking_date date, booking_time text, persons integer, status text
)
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
  select b.id, b.cafe_id, c.name, b.customer_name, p.email,
         b.booking_date, b.booking_time, b.persons, b.status::text
  from public.bookings b
  join public.cafes c on c.id = b.cafe_id
  join public.profiles p on p.user_id = b.customer_user_id
  where b.reminder_sent_at is null
    and b.status = 'confirmed'
    and p.email is not null
    and b.booking_time ~ '^\d{1,2}:\d{2}$'
    and (b.booking_date + b.booking_time::time) >= now()
    and (b.booking_date + b.booking_time::time) < now() + make_interval(hours => greatest(p_window_hours, 1))
  limit greatest(p_limit, 1);
end $$;

create or replace function public.mark_booking_reminder_sent(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;
  update public.bookings set reminder_sent_at = now()
    where id = p_booking_id and reminder_sent_at is null;
end $$;

grant execute on function public.collect_booking_reminders(integer, integer) to anon, authenticated;
grant execute on function public.mark_booking_reminder_sent(uuid) to anon, authenticated;

comment on column public.bookings.reminder_sent_at is
  'One-shot email-reminder marker (24h window). Set by maintenance-tick after send-email accepted the booking_reminder message.';
comment on function public.collect_booking_reminders(integer, integer) is
  'Service-only feed for the maintenance-tick reminder pass: confirmed bookings inside the window with an emailable customer.';
comment on function public.mark_booking_reminder_sent(uuid) is
  'Service-only: idempotently stamp a booking as reminded.';

notify pgrst, 'reload schema';
