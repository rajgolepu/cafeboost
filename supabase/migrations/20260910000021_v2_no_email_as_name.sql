-- v2.21 — never plant a gotrue email as a display name (2026-09-24)
--
-- Found by walking the app as a fresh customer: handle_new_user falls back
-- to new.email when signup metadata carries no full_name. For phone-OTP
-- accounts that email is the synthetic gotrue login plumbing
-- (<digits>@otp.cafeboost.app), so the synthetic address became
-- profiles.full_name and leaked into the customer greeting, the booking
-- form prefill, the profile form, the owner orders board and the CRM.
--
-- The real OTP flow always passes full_name=phone in metadata (otp-verify
-- generateLink data), and otp-verify treats NULL/phone as "profile
-- incomplete" → needs_details — so a NULL name here is safe and is what
-- src/lib/profileDisplay.ts already expects.
--
-- UI-side hardening lives in profileDisplay.isPlaceholderName (also treats a
-- synthetic-email-shaped full_name as a placeholder); this migration fixes
-- the source for future users and scrubs existing rows.

create or replace function public.handle_new_user()
returns trigger
set search_path to 'public'
as $$
declare
  _is_guest boolean;
  _metadata_name text;
begin
  _is_guest := coalesce(new.is_anonymous, (new.raw_user_meta_data->>'is_anonymous')::boolean, false);
  _metadata_name := nullif(new.raw_user_meta_data->>'full_name', '');

  -- Always default to 'customer'. Privileged roles must be assigned by
  -- trusted RPCs (become_cafe_owner, join_staff_with_code) or bootstrap
  -- scripts running as service_role. We deliberately ignore any role value
  -- supplied via raw_user_meta_data or raw_app_meta_data here.
  insert into public.profiles (user_id, role, full_name, email, phone, birthday, is_guest)
  values (
    new.id, 'customer'::public.app_role,
    -- Synthetic OTP emails are login plumbing, not a name. Anything the
    -- user actually typed (metadata) or a real email is fine.
    coalesce(
      _metadata_name,
      case when new.email like '%@otp.cafeboost.app' then null else new.email end
    ),
    new.email,
    new.raw_user_meta_data->>'phone',
    nullif(new.raw_user_meta_data->>'birthday','')::date,
    _is_guest
  )
  on conflict (user_id) do update set
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    email = excluded.email,
    is_guest = excluded.is_guest;
    -- NOTE: we do NOT update role on conflict — once promoted by an RPC,
    -- a re-signup attempt with metadata cannot demote/escalate the role.
    -- full_name likewise never overwrites a real name with a placeholder.

  insert into public.user_roles (user_id, role)
  values (new.id, 'customer'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$ language plpgsql security definer;

-- Scrub existing profiles that already carry the synthetic address as a
-- name (found live 2026-09-24: e2e users and magic-link-minted sessions).
update public.profiles
set full_name = null
where full_name like '%@otp.cafeboost.app';
