-- ═══════════════════════════════════════════════════════
-- Validation Script: validate_schema.sql
-- Description: Executes the Phase 10 checklist assertions
-- Author: Gemini CLI
-- Date: 2026-05-16
-- ═══════════════════════════════════════════════════════

DO $$
DECLARE
  missing_fks INTEGER;
BEGIN
  -- 6.1 FOREIGN KEY INDEX RULE
  SELECT COUNT(*) INTO missing_fks
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
  WHERE c.contype = 'f'
    AND NOT EXISTS (
      SELECT 1 FROM pg_index i
      JOIN pg_attribute ia ON ia.attrelid = i.indrelid
        AND ia.attnum = i.indkey[0]
      WHERE i.indrelid = c.conrelid AND ia.attnum = a.attnum
    );

  IF missing_fks > 0 THEN
    RAISE EXCEPTION 'Validation Failed: Found % unindexed foreign keys.', missing_fks;
  END IF;

  -- Phase 2 DEFECT-001 Check
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'cafe_invoice_sequences') THEN
    RAISE EXCEPTION 'Validation Failed: cafe_invoice_sequences table is missing (DEFECT-001 not fixed).';
  END IF;

  -- Phase 2 DEFECT-004 Check
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_cafe_staff_cafe') THEN
    RAISE EXCEPTION 'Validation Failed: cafe_staff is missing explicit FK to cafes (DEFECT-004 not fixed).';
  END IF;

  -- Phase 2 DEFECT-005 Check
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customer_visits' AND column_name = 'customer_id' AND data_type = 'text') THEN
    RAISE EXCEPTION 'Validation Failed: customer_visits.customer_id is still TEXT (DEFECT-005 not fixed).';
  END IF;

  RAISE NOTICE 'Schema validation passed successfully!';
END $$;
