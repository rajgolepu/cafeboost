-- Final cleanup: drop remaining vestigial broken functions
-- Uses pg_proc to find and drop by name regardless of signature

DO $$
DECLARE
  r RECORD;
  funcs TEXT[] := ARRAY['split_order','split_bill','place_order','export_analytics_data'];
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY funcs LOOP
    FOR r IN
      SELECT p.oid::regprocedure::text AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = fn
    LOOP
      EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig || ' CASCADE';
    END LOOP;
  END LOOP;
END $$;
