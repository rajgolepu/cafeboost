-- One-shot: remove the 2026-09-26 E2E verification artifacts (test cafe +
-- test owner created through the real signup flow during final testing).
-- Archived immediately after applying (see migrations_applied_once/README.md).
delete from public.billing_events where cafe_id in (select id from public.cafes where slug='e2e-test-cafe');
delete from public.cafes where slug='e2e-test-cafe';
delete from public.deleted_account_tombstones where email='cafebooste2eowner@uberip.com';
delete from public.user_consents where user_id in (select id from auth.users where email='cafebooste2eowner@uberip.com');
delete from public.user_roles where user_id in (select id from auth.users where email='cafebooste2eowner@uberip.com');
delete from public.profiles where user_id in (select id from auth.users where email='cafebooste2eowner@uberip.com');
delete from auth.users where email='cafebooste2eowner@uberip.com';
