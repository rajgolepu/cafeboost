-- ═══════════════════════════════════════════════════════════════════════════
-- v2.27 — never plant a phone number as profiles.full_name (2026-09-27)
--
-- Found by walking the customer flow as a fresh OTP user: handle_new_user
-- falls back to the metadata-supplied `full_name`, and otp-verify deliberately
-- passes `full_name = phone` in the generateLink metadata. The result was
-- profiles.full_name = "+919876543210" for every phone-OTP customer — a real
-- PII-derivation bug, because:
--
--   • The owner Loyalty page renders raw `p.full_name` (src/pages/owner/Loyalty.tsx:55)
--     so the café owner saw the customer's full phone number as the customer's
--     "name" in the CRM.
--   • Every search and `split(' ')[0]` greeting derived from that field
--     leaked the phone in places profileDisplay.ticketName() never touched.
--
-- profileDisplay.isPlaceholderName() correctly treats a phone-shaped
-- full_name as a placeholder and ticketName() collapses it to
-- "Guest ···{last4}" for the order ticket. This migration fixes the SOURCE
-- so future users get a clean NULL full_name (the desired state — the
-- profile is genuinely "incomplete" until the user fills in the details
-- step).
--
-- Defense in depth: also harden owner/Loyalty.tsx to never render raw
-- full_name, and patch otp-verify so it stops seeding the placeholder.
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

  -- Strip the placeholder seeds that callers (correctly) used to supply.
  -- 1) Anything matching the synthetic OTP email pattern (the legacy bug
  --    fixed by 20260910000021).
  -- 2) Anything that is a phone number (digits, +91 prefix, spaces, dashes)
  --    — covers both profile.phone-equality and bare phone-typed values.
  -- After this rule, full_name is either a real human-typed string or NULL.
  if _metadata_name is null then
    -- No name supplied: fall back to the gotrue email for real accounts, NULL
    -- for synthetic OTP accounts (where the email IS login plumbing, not a
    -- name). This is the legacy behaviour from migration 20260910000021.
    _cleaned_name := case when new.email like '%@otp.cafeboost.app' then null else new.email end;
  elsif
       _metadata_name like '%@otp.cafeboost.app'
       or (_metadata_name = new.email and new.email like '%@otp.cafeboost.app')
       or _metadata_name = coalesce(new.raw_user_meta_data->>'phone', '')
       or _metadata_name ~ '^\+?[0-9][0-9\s\-]{6,}$' then
    -- The caller supplied something, but it's a placeholder (a phone-shaped
    -- string, or the synthetic OTP address). Drop it. Profile stays
    -- incomplete — profileDisplay.ticketName() / realName() handle the rest.
    _cleaned_name := null;
  else
    _cleaned_name := _metadata_name;
  end if;

  -- Always default to 'customer'. Privileged roles must be assigned by
  -- trusted RPCs (become_cafe_owner, join_staff_with_code) or bootstrap
  -- scripts running as service_role.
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
    -- We do NOT update role on conflict — once promoted by an RPC,
    -- a re-signup attempt with metadata cannot demote/escalate the role.
    -- full_name likewise never overwrites a real name with a placeholder.

  insert into public.user_roles (user_id, role)
  values (new.id, 'customer'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$ language plpgsql security definer;

-- Backfill every profile that currently has a phone-shaped full_name
-- (or where full_name exactly matches profile.phone). Idempotent.
update public.profiles
set full_name = null
where full_name is not null
  and (
        full_name ~ '^\+?[0-9][0-9\s\-]{6,}$'
        or full_name like '%@otp.cafeboost.app'
        or exists (
          select 1 from public.profiles p2
          where p2.user_id = profiles.user_id
            and p2.phone is not null
            and profiles.full_name = p2.phone
        )
      );

comment on function public.handle_new_user() is
  'Auth trigger: creates a customer profile on auth.users insert. Strips phone- and synthetic-email-shaped full_name so the OTP placeholder never lands in profiles.full_name (was leaking into owner CRM as the customer''s "name").';
