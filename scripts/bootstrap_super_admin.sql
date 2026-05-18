-- ═══════════════════════════════════════════════════════════════════════
-- Bootstrap a super_admin user on production
--
-- Run this in the Supabase Dashboard → SQL Editor (production project).
-- It cannot be run from a normal client because it writes to user_roles
-- and we don't expose a public super-admin signup flow on purpose.
--
-- Three-step usage:
--
--   1. Look up your auth user's UUID:
--      Replace 'you@yours.com' with the email you signed in with.
-- ═══════════════════════════════════════════════════════════════════════
SELECT id, email, created_at FROM auth.users WHERE email = 'you@yours.com';

-- ═══════════════════════════════════════════════════════════════════════
--   2. Insert the super_admin role for that UUID. Copy the id from
--      step 1's result and paste it below as a UUID literal.
--      (replace 00000000-0000-0000-0000-000000000000 with your real id)
-- ═══════════════════════════════════════════════════════════════════════
-- INSERT INTO public.user_roles (user_id, role)
-- VALUES ('00000000-0000-0000-0000-000000000000'::uuid, 'super_admin'::public.app_role)
-- ON CONFLICT DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════════
--   3. Verify:
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT u.email, ur.role
-- FROM public.user_roles ur
-- JOIN auth.users u ON u.id = ur.user_id
-- WHERE ur.role = 'super_admin';

-- ═══════════════════════════════════════════════════════════════════════
-- After bootstrapping, sign in normally at /for-cafes/auth (or /auth)
-- and visit /admin in the app.
--
-- To remove super_admin from a user:
--   DELETE FROM public.user_roles
--   WHERE user_id = '<uuid>'::uuid AND role = 'super_admin';
-- ═══════════════════════════════════════════════════════════════════════
