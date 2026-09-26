-- Add the missing partial-refund state (2026-09-26 round-3 review): partial
-- external refunds need a distinct payment_status; the enum only had
-- pending/paid/failed/refunded. Own migration: PG allows ADD VALUE in a
-- transaction, but the new value is only usable in LATER transactions.
alter type public.payment_status add value if not exists 'partially_refunded' after 'paid';
