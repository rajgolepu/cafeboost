-- ═══════════════════════════════════════════════════════════════════════
-- Model A pricing: one plan, one price + 30-day trial (owner decision
-- 2026-10-01, supersedes the 3-tier ₹1 test pricing).
--
--   * Single active plan `pro` — "CafeBoost Pro" ₹499/mo or ₹4,999/yr.
--   * razorpay_plan_id is NULLed so create-subscription mints a fresh
--     Razorpay plan at the REAL amount (a stale minted ₹1 plan would
--     otherwise be reused forever — see AGENTS.md gotcha).
--   * Old tier rows are kept (cafe_subscriptions FK) and deactivated.
--   * trial_days 14 → 30 (platform_settings drives the cafe-insert
--     trigger); existing trialing cafes extended by the 16-day delta.
--   * Test cafes' ₹1 menu items floored to a realistic demo price so the
--     live directory no longer sells ₹1 coffee; owner can fine-tune in
--     the menu UI (this only touches price = 1 rows).
-- ═══════════════════════════════════════════════════════════════════════

insert into public.subscription_plans
  (code, name, description, price_monthly_inr, price_yearly_inr, features, display_order, is_active)
values
  ('pro', 'CafeBoost Pro', 'Everything CafeBoost offers — one cafe, one simple price.',
   499, 4999,
   '["QR ordering + customer PWA","Kitchen display (KDS)","Bookings & table management","Loyalty & rewards","GST invoices & 80mm printing","Partial & full refunds","Staff roles & shifts","Analytics & growth tools","Multi-cafe ready","Email + push notifications","1-month free trial"]'::jsonb,
   1, true)
on conflict (code) do update
  set name = excluded.name,
      description = excluded.description,
      price_monthly_inr = excluded.price_monthly_inr,
      price_yearly_inr = excluded.price_yearly_inr,
      features = excluded.features,
      display_order = excluded.display_order,
      is_active = true,
      razorpay_plan_id = null,
      updated_at = now();

-- Retire the test tiers (rows stay for subscription FK history).
update public.subscription_plans
   set is_active = false, updated_at = now()
 where code <> 'pro';

update public.platform_settings
   set value = '{"days":30}'::jsonb, updated_at = now()
 where key = 'trial_days';

update public.platform_settings
   set value = '"pro"'::jsonb, updated_at = now()
 where key = 'default_plan_code';

-- 30-day trials: extend live trialing cafes by the 14→30 delta.
update public.cafe_subscriptions
   set trial_ends_at = trial_ends_at + interval '16 days'
 where status = 'trialing'
   and trial_ends_at is not null
   and trial_ends_at > now();

-- Demo-price floor for the launch-day ₹1 test menus (Smart Sip / Dream
-- Brew). Idempotent: only touches items still priced at ₹1.
update public.menu_items
   set price = 40, updated_at = now()
 where price <= 1
   and cafe_id in (select id from public.cafes where slug in ('ss', 'dd'));
