-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518170000_super_admin_enum.sql
-- Phase: 3 (Sellability)
--
-- Adds the `super_admin` value to the app_role enum.
--
-- This is intentionally split from the rest of the subscription/billing
-- migration because PostgreSQL requires `ALTER TYPE ... ADD VALUE` to
-- COMMIT before the new value can be used in expressions inside the same
-- transaction (`'super_admin'::public.app_role` would otherwise fail at
-- parse time in functions/policies).
--
-- Subsequent migration: 20260518170001_subscriptions_schema.sql
-- ═══════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'app_role' AND e.enumlabel = 'super_admin'
  ) THEN
    ALTER TYPE public.app_role ADD VALUE 'super_admin';
  END IF;
END $$;
