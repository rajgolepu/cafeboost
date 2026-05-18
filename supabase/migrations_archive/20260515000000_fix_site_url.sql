-- ADDENDUM: Define missing site_url function omitted from initial migration export
-- Created: 2026-05-15 (CTO Fix)
-- Optimized: Cloud-safe detection with overridable settings

CREATE OR REPLACE FUNCTION public.get_site_url()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  site_url TEXT;
BEGIN
  -- 1. Try to get the setting from the database config (Set via Dashboard or SQL)
  site_url := current_setting('app.settings.site_url', true);
  
  -- 2. Fallback to local development if not set
  IF site_url IS NULL OR site_url = '' THEN
    site_url := 'http://localhost:8080';
  END IF;

  RETURN site_url;
END;
$$;

-- Attempt to set local default if running locally
-- This might fail on Cloud Supabase due to permissions, so we wrap it in a safe block
DO $$
BEGIN
  BEGIN
    ALTER DATABASE postgres SET "app.settings.site_url" = 'http://localhost:8080';
  EXCEPTION WHEN others THEN
    RAISE NOTICE 'Could not set database-level site_url setting. This is expected on Cloud Supabase. Please set it manually via the dashboard if needed.';
  END;
END $$;
