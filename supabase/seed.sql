-- ═══════════════════════════════════════════════════════════════════════
-- CafeBoost local-dev seed (applied by `supabase db reset`)
--
-- Creates the demo cafe the marketing landing links to ("See it live" →
-- /cafe/brew-and-bite) plus a sign-in-able demo owner. Idempotent: every
-- insert uses ON CONFLICT DO NOTHING so re-running (or resetting onto a
-- partially-seeded DB) is safe.
--
-- Demo owner sign-in (local dev only):
--   email:    demo@cafeboost.test
--   password: demo1234
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Demo owner (auth + profile + roles). The handle_new_user trigger
--    creates the profile + 'customer' role on insert; we add 'owner'.
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  'demo@cafeboost.test',
  crypt('demo1234', gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Demo Owner"}'::jsonb,
  now(), now()
) ON CONFLICT (id) DO NOTHING;

-- Belt-and-braces in case the trigger misses a column the UI expects.
INSERT INTO public.profiles (user_id, full_name, email)
VALUES ('00000000-0000-4000-8000-0000000000c0'::uuid, 'Demo Owner', 'demo@cafeboost.test')
ON CONFLICT DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-8000-0000000000c0'::uuid, 'owner')
ON CONFLICT DO NOTHING;

-- 2. The demo cafe. The B1 trigger auto-seeds tables T1–T4 and the
--    subscription trigger creates the 14-day trial row.
INSERT INTO public.cafes (
  name, slug, owner_user_id, city, description,
  onboarding_completed, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled,
  tax_rate, booking_duration_minutes, opening_hours, timezone
) VALUES (
  'Brew & Bite', 'brew-and-bite',
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  'Mumbai',
  'Cozy specialty coffee house in Mumbai. Single-origin espresso, fresh bakes, and a sunny corner seat with your name on it.',
  true, true, true, true, true,
  5, 90,
  '{
    "mon": {"open": "09:00", "close": "21:00"},
    "tue": {"open": "09:00", "close": "21:00"},
    "wed": {"open": "09:00", "close": "21:00"},
    "thu": {"open": "09:00", "close": "21:00"},
    "fri": {"open": "09:00", "close": "22:30"},
    "sat": {"open": "09:00", "close": "22:30"},
    "sun": {"open": "10:00", "close": "20:00"}
  }'::jsonb,
  'Asia/Kolkata'
) ON CONFLICT (slug) DO NOTHING;

-- 3. Menu. Cafe id resolved by slug so this is idempotent regardless of the
--    generated uuid. Fixed item codes come from the `tags` column so we can
--    upsert deterministically.
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.menu_items (cafe_id, category, name, description, price, available, tags)
SELECT c.id, v.category, v.name, v.description, v.price, true, ARRAY[v.tag]
FROM c,
  (VALUES
    ('Coffee',   'Cappuccino',        'Classic double-shot with velvety microfoam.',                 180.00, 'seed-cappuccino'),
    ('Coffee',   'Cold Brew',         '18-hour slow steeped, served over ice.',                      200.00, 'seed-coldbrew'),
    ('Coffee',   'Iced Latte',        'Oat milk, double shot, gently sweetened.',                    220.00, 'seed-icedlatte'),
    ('Bakery',   'Almond Croissant',  'Flaky, buttery, generously filled.',                         240.00, 'seed-almondcroissant'),
    ('Bakery',   'Banana Bread',      'Toasted, with a salted butter pat.',                          160.00, 'seed-bananabread'),
    ('Food',     'Grilled Sandwich', 'Three-cheese sourdough, pressed crisp.',                      260.00, 'seed-sandwich'),
    ('Dessert',  'Dark Chocolate Cake','70% Valrhona, flourless, dense and fudgy.',                  280.00, 'seed-choccake')
  ) AS v(category, name, description, price, tag)
ON CONFLICT DO NOTHING;
