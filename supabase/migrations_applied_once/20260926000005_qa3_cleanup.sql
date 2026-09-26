-- One-shot: remove the 2026-09-26 subscription-repro artifacts (QA3 Cafe +
-- the two unconfirmed test signups). Archived after applying.
delete from public.billing_events where cafe_id in (select id from public.cafes where slug='qa3-cafe');
delete from public.cafes where slug='qa3-cafe';
delete from public.user_consents where user_id in (select id from auth.users where email in ('cafeboost.qa2@uberip.com','cafeboost.qa3@uberip.com'));
delete from public.user_roles where user_id in (select id from auth.users where email in ('cafeboost.qa2@uberip.com','cafeboost.qa3@uberip.com'));
delete from public.profiles where user_id in (select id from auth.users where email in ('cafeboost.qa2@uberip.com','cafeboost.qa3@uberip.com'));
delete from auth.users where email in ('cafeboost.qa2@uberip.com','cafeboost.qa3@uberip.com');
