-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260516000020_pre_baseline_reconcile.sql
--
-- Purpose:
--   Brings legacy production databases (built from the pre-rebaseline
--   per-feature migrations) up to the schema shape expected by the new
--   20260516000001..14 baseline migrations.
--
--   Staging was built fresh on the new baseline so this migration is a
--   no-op there. Production was built on the old per-feature migrations
--   and is missing a small number of objects/columns the new baseline
--   added during the rebaseline.
--
--   Everything in here is IDEMPOTENT (IF NOT EXISTS / DO $$ ... blocks)
--   so it's safe to run on any environment.
--
-- Identified gaps as of 2026-05-18 against the production schema dump:
--   1. public.cafe_invoice_sequences (table) — used by generate_invoice_number
--   2. public.cafes.updated_at — used by cafes_safe view (added in 20260517000001)
--   3. updated_at columns on other domain tables
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. cafe_invoice_sequences (per-cafe invoice number counter)
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cafe_invoice_sequences (
  cafe_id UUID PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  last_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.cafe_invoice_sequences IS
  'Atomic per-cafe invoice number sequence. Updated by generate_invoice_number() trigger.';
ALTER TABLE public.cafe_invoice_sequences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Cafe owners read own invoice sequence" ON public.cafe_invoice_sequences;
CREATE POLICY "Cafe owners read own invoice sequence" ON public.cafe_invoice_sequences
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_invoice_sequences.cafe_id AND c.owner_user_id = auth.uid())
  );

-- Backfill a row for every existing cafe so the trigger never has to insert.
INSERT INTO public.cafe_invoice_sequences (cafe_id, last_seq)
SELECT c.id, 0 FROM public.cafes c
LEFT JOIN public.cafe_invoice_sequences s ON s.cafe_id = c.id
WHERE s.cafe_id IS NULL
ON CONFLICT (cafe_id) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────
-- 2. updated_at columns where the new baseline expects them
-- ─────────────────────────────────────────────────────────────────────
-- cafes.updated_at — referenced by cafes_safe view in 20260517000001
ALTER TABLE public.cafes
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Other domain tables that the baseline gives an updated_at trigger.
-- IF NOT EXISTS makes these no-ops if the column was already there.
ALTER TABLE public.profiles            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.menu_items          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.bookings            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.orders              ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.loyalty_memberships ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.loyalty_rewards     ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- The set_updated_at trigger function is created in the baseline. Some
-- legacy production environments may not have it. Define defensively.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- Wire BEFORE UPDATE triggers on tables that need updated_at maintained.
-- DROP+CREATE pattern is idempotent.
DO $$
DECLARE _t TEXT;
BEGIN
  FOREACH _t IN ARRAY ARRAY['cafes','profiles','menu_items','bookings','orders','loyalty_memberships','loyalty_rewards']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_set_updated_at ON public.%I', _t, _t);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
      _t, _t
    );
  END LOOP;
END $$;

COMMIT;
