-- ═══════════════════════════════════════════════════════════════════════════
-- v2.35 — publish Terms v2 (2026-09-28)
--
-- The Terms page gained the commercial terms a paid B2B product in India
-- actually needs and was missing entirely: GST-exclusive pricing with a valid
-- GSTIN, auto-renewal and cancellation mechanics, a refund-policy pointer, and
-- governing law + jurisdiction. v1 covered food orders and payments but said
-- nothing about subscription fees, tax, or dispute venue.
--
-- requires_reacceptance is FALSE deliberately: this ships immediately before
-- launch, and flipping it true would lock every existing cafe owner out of
-- the product until they re-paper. New signups always accept the CURRENT
-- version, so every new cafe is on v2. Flip it to true (or send a
-- PolicyReacceptance prompt) once the owner decides whether to re-paper the
-- existing base.
-- ═══════════════════════════════════════════════════════════════════════════

insert into public.policy_documents
  (policy_type, version, title, effective_date, requires_reacceptance)
values
  ('terms', 2, 'CafeBoost Terms of Use', '2026-09-28', false)
on conflict do nothing;
