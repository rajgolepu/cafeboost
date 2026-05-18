-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000011_security
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.security_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  user_id UUID DEFAULT auth.uid() REFERENCES auth.users(id),
  cafe_id UUID REFERENCES public.cafes(id),
  details JSONB, 
  ip_address INET, 
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.security_audit_log IS 'Log of security related events.';

CREATE INDEX IF NOT EXISTS idx_security_audit_log_user_id ON public.security_audit_log(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_security_audit_log_cafe_id ON public.security_audit_log(cafe_id) WHERE cafe_id IS NOT NULL;


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.log_security_event(p_event_type TEXT, p_details JSONB DEFAULT NULL,
  p_ip_address INET DEFAULT NULL, p_user_agent TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  INSERT INTO public.security_audit_log (event_type, user_id, details, ip_address, user_agent)
  VALUES (p_event_type, auth.uid(), p_details, p_ip_address, p_user_agent);
END $$;
COMMENT ON FUNCTION public.log_security_event(TEXT, JSONB, INET, TEXT) IS 'Logs security events to the audit log.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────

ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS security_log_service_read ON public.security_audit_log;
CREATE POLICY security_log_service_read ON public.security_audit_log FOR SELECT USING ((select auth.role()) = 'service_role');
COMMENT ON POLICY security_log_service_read ON public.security_audit_log IS 'Allow service role to read security logs.';

DROP POLICY IF EXISTS security_log_insert ON public.security_audit_log;
CREATE POLICY security_log_insert ON public.security_audit_log FOR INSERT WITH CHECK ((select auth.role()) = 'service_role');
COMMENT ON POLICY security_log_insert ON public.security_audit_log IS 'Allow service role to insert security logs (Fix DEFECT-006).';


COMMIT;
