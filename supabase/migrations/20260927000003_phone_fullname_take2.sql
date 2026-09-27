-- ═══════════════════════════════════════════════════════════════════════════
-- v2.28 — phone-as-full_name cleanup, take 2 (2026-09-27)
--
-- The fix in 20260927000002 was buggy: when metadata full_name was phone-shaped,
-- the function nulled _cleaned_name and then coalesce() fell through to the
-- gotrue email — so a non-OTP user whose name was phone-shaped ended up with
-- their email planted as the display name. The intended outcome for that
-- case is NULL (a "profile incomplete" state), not the email.
--
-- This migration drops the previous trigger, then recreates it with the
-- correct logic: the email fallback ONLY applies when no metadata name
-- was supplied at all.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.handle_new_user()
returns trigger
set search_path to 'public'
as $$
declare
  _is_guest boolean;
  _metadata_name text;
  _cleaned_name text;
begin
  _is_guest := coalesce(new.is_anonymous, (new.raw_user_meta_data->>'is_anonymous')::boolean, false);
  _metadata_name := nullif(trim(new.raw_user_meta_data->>'full_name'), '');

  if _metadata_name is null then
    -- No name supplied: fall back to the gotrue email for real accounts, NULL
    -- for synthetic OTP accounts (where the email IS login plumbing, not a
    -- name). Legacy behaviour.
    _cleaned_name := case when new.email like '%@otp.cafeboost.app' then null else new.email end;
  elsif
       _metadata_name like '%@otp.cafeboost.app'
       or (_metadata_name = new.email and new.email like '%@otp.cafeboost.app')
       or _metadata_name = coalesce(new.raw_user_meta_data->>'phone', '')
       or _metadata_name ~ '^\+?[0-9][0-9\s\-]{6,}$' then
    -- Caller supplied something, but it's a placeholder (phone-shaped, or
    -- the synthetic OTP address). Drop it. Profile stays incomplete —
    -- profileDisplay.ticketName() / realName() handle the rest.
    _cleaned_name := null;
  else
    _cleaned_name := _metadata_name;
  end if;

  insert into public.profiles (user_id, role, full_name, email, phone, birthday, is_guest)
  values (
    new.id, 'customer'::public.app_role,
    _cleaned_name,
    new.email,
    new.raw_user_meta_data->>'phone',
    nullif(new.raw_user_meta_data->>'birthday','')::date,
    _is_guest
  )
  on conflict (user_id) do update set
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    email = excluded.email,
    is_guest = excluded.is_guest;

  insert into public.user_roles (user_id, role)
  values (new.id, 'customer'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$ language plpgsql security definer;

-- Backfill the bug introduced by the previous fix: any profile whose
-- full_name is now an email-shaped string (because v2.27 fell through to
-- the email fallback) gets scrubbed. Idempotent.
update public.profiles
set full_name = null
where full_name ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$';

comment on function public.handle_new_user() is
  'Auth trigger: creates a customer profile on auth.users insert. Strips phone- and synthetic-email-shaped full_name; falls back to the email ONLY when no metadata name was supplied. Reverts the v2.27 regression that fell through to email after scrubbing.';
