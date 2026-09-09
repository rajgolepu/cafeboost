-- ═══════════════════════════════════════════════════════
-- Migration: Fix can_user_act_on for runner role
-- Domain: staff
-- Depends on: 20260516000008_staff.sql
-- Rollback: DROP FUNCTION public.can_user_act_on(UUID, UUID, TEXT);
-- Description: Runner role was missing from can_user_act_on, blocking
--              accept/complete/cancel actions for the only login-based staff role.
-- Author: Claude
-- Date: 2026-05-17
-- ═══════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.can_user_act_on(_user_id UUID, _cafe_id UUID, _action TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _role public.app_role;
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  IF public.is_cafe_owner(_user_id, _cafe_id) THEN RETURN true; END IF;
  SELECT cs.role INTO _role FROM public.cafe_staff cs
   WHERE cs.user_id = _user_id AND cs.cafe_id = _cafe_id AND cs.status = 'active' LIMIT 1;
  IF _role IS NULL THEN RETURN false; END IF;
  IF _role = 'manager' THEN RETURN true; END IF;
  CASE _action
    WHEN 'accept' THEN RETURN _role IN ('chef', 'runner')
          OR (_role IN ('cashier','waiter') AND public.role_on_shift_count(_cafe_id,'chef') = 0);
    WHEN 'prepare' THEN RETURN _role = 'chef';
    WHEN 'ready' THEN RETURN _role = 'chef';
    WHEN 'set_eta' THEN RETURN _role = 'chef';
    WHEN 'serve' THEN RETURN _role IN ('cashier','waiter')
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'complete' THEN RETURN _role IN ('cashier','waiter','runner')
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'payment' THEN RETURN _role IN ('cashier','runner')
          OR (_role = 'waiter' AND public.role_on_shift_count(_cafe_id,'cashier') = 0)
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'cancel' THEN RETURN _role IN ('cashier','waiter','chef','runner');
    WHEN 'reassign' THEN RETURN false;
    ELSE RETURN false;
  END CASE;
END $$;

COMMENT ON FUNCTION public.can_user_act_on(UUID, UUID, TEXT) IS
  'Purpose: Checks if user can perform an action on a cafe. Security: DEFINER. Caller: advance_order_workflow, RLS.
   Auth: None (predicate). Runner added: accept, complete, payment, cancel.';
