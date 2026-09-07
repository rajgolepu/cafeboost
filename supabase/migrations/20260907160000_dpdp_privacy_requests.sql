-- ═══════════════════════════════════════════════════════════════════════
-- DPDP Act 2023 groundwork: record privacy/Data-Principal requests so
-- withdrawal/erasure/grievance promises in the /privacy page are trackable
-- instead of living only in email.
--
-- Status note (2026-09-07): the DPDP Rules 2025 operational detail (Rule 3
-- notice contents, Rule 8 erasure timelines) commences ~13 May 2027
-- (18 months after the 14 Nov 2025 gazette). This table is the launch-ready
-- plumbing so requests are never lost; formal DPDP Board-facing process
-- is a post-commencement item (see docs/LEGAL_COMPLIANCE_2026-09.md).
--
-- Crash-safe shape per 20260905030000_function_acl_crash_safety.sql: no
-- REVOKE-only functions. There are no new functions here, only a table +
-- policies; anon cannot touch it.
-- ═══════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.privacy_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (
    request_type IN ('withdraw_consent', 'erasure', 'correction', 'export', 'grievance')
  ),
  status TEXT NOT NULL DEFAULT 'received' CHECK (
    status IN ('received', 'in_progress', 'completed', 'rejected')
  ),
  -- Denormalized snapshot of who asked, at request time: the FK targets
  -- auth.users so PostgREST cannot embed profiles (no FK relationship),
  -- and the identity at submission time is what an audit trail needs.
  customer_name TEXT,
  customer_phone TEXT,
  details TEXT,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Customer: submit + see own requests only.
ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customer submit privacy requests" ON public.privacy_requests;
CREATE POLICY "Customer submit privacy requests" ON public.privacy_requests
  FOR INSERT WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Customer read own privacy requests" ON public.privacy_requests;
CREATE POLICY "Customer read own privacy requests" ON public.privacy_requests
  FOR SELECT USING (user_id = (select auth.uid()));

-- Platform operator handles the queue; customers cannot edit history.
DROP POLICY IF EXISTS "Super admin manage privacy requests" ON public.privacy_requests;
CREATE POLICY "Super admin manage privacy requests" ON public.privacy_requests
  FOR ALL USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE INDEX IF NOT EXISTS idx_privacy_requests_status
  ON public.privacy_requests (status, created_at DESC);

COMMENT ON TABLE public.privacy_requests IS
  'DPDP s.4(3)(ii) withdrawal, s.12 correction/erasure, s.13(4) grievance requests submitted from the /privacy page. Handled by the platform super admin.';
