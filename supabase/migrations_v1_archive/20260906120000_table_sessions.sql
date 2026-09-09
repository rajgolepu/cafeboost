-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906120000_table_sessions.sql
--
-- Table-ordering P0 + table-session system.
--
-- Problem 1 (P0): place_order_and_update_loyalty accepted ANY _table_no
-- string — a cafe with 4 tables happily recorded orders for "5", "6",
-- "999". QR codes could be generated for arbitrary numbers too. Fix at
-- the single DB chokepoint: every table-sourced order must reference a
-- real table of that cafe, in a serviceable state.
--
-- Problem 2: occupancy was just a status enum flip. No concept of a
-- table SESSION — who opened the table, who else is sitting there,
-- when it ends. Friends at the same table each scanned the QR and
-- placed independent orders; nobody could tell a table was occupied.
--
-- This migration introduces `table_sessions`:
--   id, cafe_id, table_id, table_no (snapshot), state
--     ('open' | 'closed'), join_code (6-digit, unique per cafe while
--     open), opened_by (customer), opened_at, closed_at, closed_reason,
--     order_count (maintained by trigger), last_order_at.
--   ACTIVE session = state 'open'. One active session per table
--     (partial unique index). The QR owner can share the join code so
--   friends join the same session and place their own orders.
--
-- Occupancy lifecycle (DB-enforced, all triggers):
--   open   : first 'table'-sourced order on an available/reserved
--            table creates the session (per-customer dedupe: re-scans
--            rejoin silently) and marks the table occupied.
--   join   : friends scan the SAME QR → they are told it's occupied →
--            they enter the join code → join_table_session RPC adds
--            them as participants (table_session_members) and they can
--            order on that table.
--   close  : ALL of a table's orders reach a terminal state
--            (completed/cancelled) → session auto-closes, table frees.
--            Owner can also force-close via close_table_session RPC
--            (walk-ins paid in cash, table re-set, etc.).
--
-- Booking integration: get_available_tables_for_booking already
-- excludes non-available tables; now it also excludes tables with an
-- open session. check_in_booking flips the table to occupied but the
-- session stays the single source of truth for ORDERING occupancy.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1) table_sessions + members
-- ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.table_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.tables(id) ON DELETE CASCADE,
  table_no TEXT NOT NULL,                       -- snapshot of table_number at open time
  state TEXT NOT NULL DEFAULT 'open'
    CONSTRAINT table_session_state CHECK (state IN ('open', 'closed')),
  join_code TEXT,                               -- 6 digits, unique among OPEN sessions of the cafe
  opened_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  closed_reason TEXT,
  closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  order_count INTEGER NOT NULL DEFAULT 0,
  last_order_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Members: who is (or was) part of the session. The opener is inserted
-- as a member by the open trigger.
CREATE TABLE IF NOT EXISTS public.table_session_members (
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member'
    CONSTRAINT table_session_member_role CHECK (role IN ('opener', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);

-- One OPEN session per table.
CREATE UNIQUE INDEX IF NOT EXISTS uq_table_sessions_open_per_table
  ON public.table_sessions(table_id) WHERE state = 'open';
-- Join codes don't collide among open sessions of the same cafe.
CREATE UNIQUE INDEX IF NOT EXISTS uq_table_sessions_join_code_cafe
  ON public.table_sessions(cafe_id, join_code) WHERE state = 'open' AND join_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_table_sessions_cafe_open
  ON public.table_sessions(cafe_id) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS idx_table_session_members_user
  ON public.table_session_members(user_id);

-- Join-code generation: random 6 digits, retried by callers on the rare
-- collision (the partial unique index is the real guard).
CREATE OR REPLACE FUNCTION public.gen_table_join_code()
RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE _code TEXT;
BEGIN
  _code := lpad((floor(random() * 1000000))::INT::TEXT, 6, '0');
  RETURN _code;
END $$;

COMMENT ON TABLE public.table_sessions IS
  'A dining session at one physical table — opened by the first table-QR order, joined by friends via code, closed when all orders finish. The single source of truth for table occupancy in ordering.';
COMMENT ON COLUMN public.table_sessions.join_code IS
  'Shareable 6-digit code; the opener shows it to friends so they can join the same table session. NULL after close.';

-- ─────────────────────────────────────────────────────────────────────
-- 2) RLS — owners/staff see their cafe's sessions; customers see the
--    sessions they're members of. All WRITES go through the SECURITY
--    DEFINER RPCs / triggers below (no direct client writes).
-- ─────────────────────────────────────────────────────────────────────

ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.table_session_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "table_sessions_owner_read" ON public.table_sessions;
CREATE POLICY "table_sessions_owner_read" ON public.table_sessions
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c
      WHERE c.id = table_sessions.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs
      WHERE cs.cafe_id = table_sessions.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
    OR EXISTS (SELECT 1 FROM public.table_session_members m
      WHERE m.session_id = table_sessions.id AND m.user_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "table_session_members_read" ON public.table_session_members;
CREATE POLICY "table_session_members_read" ON public.table_session_members
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.table_sessions s
      WHERE s.id = table_session_members.session_id
      AND (EXISTS (SELECT 1 FROM public.cafes c
            WHERE c.id = s.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
          OR EXISTS (SELECT 1 FROM public.cafe_staff cs
            WHERE cs.cafe_id = s.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')))
    OR user_id = (SELECT auth.uid())
  );

-- ─────────────────────────────────────────────────────────────────────
-- 3) Session lifecycle helpers (SECURITY DEFINER — trigger context has
--    no auth.uid(), so these run unguarded; they're only called from
--    triggers and the owner RPCs, never exposed to clients directly).
-- ─────────────────────────────────────────────────────────────────────

-- Open (or reuse) the session for a table order. Idempotent per
-- (table, customer): a re-scan by the same customer rejoins silently.
-- Returns the session id. Does NOT change table.status — callers do
-- that atomically with their own state transitions.
-- Guests (no auth user) can still open a table session: the membership
-- is keyed by user_id when present, opened_by falls back to the first
-- known member or stays NULL (the join code is the real capability).
CREATE OR REPLACE FUNCTION public._upsert_table_session_for_order(
  p_cafe_id UUID, p_table_id UUID, p_table_no TEXT, p_customer UUID, p_order_id UUID
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _sid UUID; _code TEXT;
BEGIN
  SELECT id INTO _sid FROM public.table_sessions
   WHERE table_id = p_table_id AND state = 'open'
   FOR UPDATE;
  IF _sid IS NULL THEN
    -- generate a non-colliding join code (open sessions of this cafe)
    LOOP
      _code := public.gen_table_join_code();
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.table_sessions
        WHERE cafe_id = p_cafe_id AND state = 'open' AND join_code = _code);
    END LOOP;
    INSERT INTO public.table_sessions
      (cafe_id, table_id, table_no, state, join_code, opened_by, order_count, last_order_at)
    VALUES (p_cafe_id, p_table_id, p_table_no, 'open', _code, p_customer, 1, now())
    RETURNING id INTO _sid;
    IF p_customer IS NOT NULL THEN
      INSERT INTO public.table_session_members (session_id, user_id, role)
      VALUES (_sid, p_customer, 'opener')
      ON CONFLICT DO NOTHING;
    END IF;
  ELSE
    UPDATE public.table_sessions
       SET order_count = order_count + 1, last_order_at = now()
     WHERE id = _sid;
    IF p_customer IS NOT NULL THEN
      INSERT INTO public.table_session_members (session_id, user_id, role)
      VALUES (_sid, p_customer, 'member')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN _sid;
END $$;

-- Try to close a table's open session. A session closes when the table
-- has no live orders left (placed/accepted/preparing/ready/served).
-- Returns TRUE if it closed the session.
CREATE OR REPLACE FUNCTION public._try_close_table_session(
  p_table_id UUID, p_closed_by UUID DEFAULT NULL, p_reason TEXT DEFAULT 'auto_all_orders_done'
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _sid UUID; _cafe UUID;
BEGIN
  SELECT id, cafe_id INTO _sid, _cafe FROM public.table_sessions
   WHERE table_id = p_table_id AND state = 'open'
   FOR UPDATE;
  IF _sid IS NULL THEN RETURN FALSE; END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
     WHERE o.cafe_id = _cafe
       AND o.table_no = (SELECT table_no FROM public.table_sessions WHERE id = _sid)
       AND o.status IN ('placed', 'accepted', 'preparing', 'ready', 'served')
  ) THEN
    RETURN FALSE;  -- still live orders on this table
  END IF;

  UPDATE public.table_sessions
     SET state = 'closed', closed_at = now(), closed_reason = p_reason, closed_by = p_closed_by,
         join_code = NULL
   WHERE id = _sid;
  RETURN TRUE;
END $$;

-- ─────────────────────────────────────────────────────────────────────
-- 4) Orders triggers — open/join on insert, try-close on terminal
-- ─────────────────────────────────────────────────────────────────────

-- BEFORE INSERT on orders: hard-validate the table for table-sourced
-- orders. Replaces the "any string goes" behaviour.
CREATE OR REPLACE FUNCTION public.validate_table_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _t RECORD;
BEGIN
  IF NEW.table_no IS NULL THEN RETURN NEW; END IF;

  SELECT id, status, cafe_id INTO _t
    FROM public.tables
   WHERE cafe_id = NEW.cafe_id AND table_number = NEW.table_no;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Table "%" does not exist at this cafe', NEW.table_no
      USING ERRCODE = 'check_violation';
  END IF;
  IF _t.status IN ('out_of_service', 'cleaning') THEN
    RAISE EXCEPTION 'Table "%" is currently %', NEW.table_no,
      CASE _t.status WHEN 'out_of_service' THEN 'out of service' ELSE 'being cleaned' END
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_validate_table_order ON public.orders;
CREATE TRIGGER trg_validate_table_order
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.table_no IS NOT NULL)
  EXECUTE FUNCTION public.validate_table_order();

-- AFTER INSERT on orders: open/join the table session and occupy the table.
-- (Replaces the old occupy_table_on_order — kept the trigger name so
-- downstream expectations about one occupancy trigger still hold.)
CREATE OR REPLACE FUNCTION public.occupy_table_on_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _sid UUID; _tid UUID; _code TEXT; _opened_by UUID;
BEGIN
  IF NEW.source = 'table' AND NEW.table_no IS NOT NULL THEN
    SELECT id INTO _tid FROM public.tables
     WHERE cafe_id = NEW.cafe_id AND table_number = NEW.table_no;
    IF _tid IS NULL THEN RETURN NEW; END IF;  -- validated by BEFORE trigger anyway

    _sid := public._upsert_table_session_for_order(NEW.cafe_id, _tid, NEW.table_no, NEW.customer_user_id, NEW.id);

    -- Mark occupied only if the table was free/reserved (a booking
    -- check-in may already have set it).
    UPDATE public.tables
       SET status = CASE WHEN status IN ('available', 'reserved') THEN 'occupied' ELSE status END,
           current_order_id = NEW.id
     WHERE id = _tid;
  END IF;
  RETURN NEW;
END $$;

-- Keep the old trigger name mounted on the new function body.
DROP TRIGGER IF EXISTS trg_occupy_table_on_order ON public.orders;
CREATE TRIGGER trg_occupy_table_on_order
  AFTER INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.source = 'table' AND NEW.table_no IS NOT NULL)
  EXECUTE FUNCTION public.occupy_table_on_order();

-- AFTER UPDATE on orders: when an order reaches a terminal state, try
-- to close the session (which frees the table if no live orders remain).
CREATE OR REPLACE FUNCTION public.close_table_session_on_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tid UUID; _closed BOOLEAN;
BEGIN
  IF NEW.table_no IS NULL THEN RETURN NEW; END IF;
  IF NEW.status IN ('completed', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT id INTO _tid FROM public.tables
     WHERE cafe_id = NEW.cafe_id AND table_number = NEW.table_no;
    IF _tid IS NOT NULL THEN
      _closed := public._try_close_table_session(_tid, NULL, 'auto_all_orders_done');
      IF _closed THEN
        UPDATE public.tables
           SET status = 'available', current_order_id = NULL
         WHERE id = _tid AND status = 'occupied';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_close_table_session_on_order ON public.orders;
CREATE TRIGGER trg_close_table_session_on_order
  AFTER UPDATE ON public.orders
  FOR EACH ROW
  WHEN (NEW.table_no IS NOT NULL)
  EXECUTE FUNCTION public.close_table_session_on_order();

-- Retire the old single-order-complete free trigger — freeing is now
-- session-aware via close_table_session_on_order.
DROP TRIGGER IF EXISTS trg_free_table_on_complete ON public.orders;
DROP FUNCTION IF EXISTS public.free_table_on_order_complete();

-- ─────────────────────────────────────────────────────────────────────
-- 5) Client-facing RPCs
-- ─────────────────────────────────────────────────────────────────────

-- What a table-QR scanner sees: the table + its live session state.
-- Anon-friendly (the QR landing needs it before login). Returns:
--   { exists, table_no, status, session_open, join_code (only for
--    members / when include_code), members_count, live_orders }
CREATE OR REPLACE FUNCTION public.get_table_session_state(
  _cafe_id UUID, _table_no TEXT
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _t RECORD; _s RECORD; _out JSONB;
BEGIN
  SELECT id, status, capacity INTO _t FROM public.tables
   WHERE cafe_id = _cafe_id AND table_number = _table_no;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists', false);
  END IF;

  SELECT s.id, s.state, s.join_code, s.opened_at,
         (SELECT COUNT(*) FROM public.table_session_members m WHERE m.session_id = s.id) AS members
    INTO _s
    FROM public.table_sessions s
   WHERE s.table_id = _t.id AND s.state = 'open';

  _out := jsonb_build_object(
    'exists', true,
    'table_no', _table_no,
    'status', _t.status,
    'capacity', _t.capacity,
    'session_open', _s.id IS NOT NULL,
    'members_count', COALESCE(_s.members, 0),
    'live_orders', (SELECT COUNT(*) FROM public.orders o
      WHERE o.cafe_id = _cafe_id AND o.table_no = _table_no
        AND o.status IN ('placed', 'accepted', 'preparing', 'ready', 'served'))
  );

  -- Expose the join code only to the session members or the cafe
  -- owner/staff (a friend at the table asks the opener for the code).
  IF _s.id IS NOT NULL THEN
    DECLARE _u UUID := (SELECT auth.uid());
    BEGIN
      IF _u IS NOT NULL AND (
        EXISTS (SELECT 1 FROM public.table_session_members m WHERE m.session_id = _s.id AND m.user_id = _u)
        OR EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = _cafe_id AND c.owner_user_id = _u)
      ) THEN
        _out := _out || jsonb_build_object('join_code', _s.join_code, 'session_id', _s.id);
      END IF;
    END;
  END IF;
  RETURN _out;
END $$;

-- Join an open session with the shared code. Any signed-in user; the
-- code itself is the capability. Adds caller as member. Returns the
-- session id or raises with a friendly message.
CREATE OR REPLACE FUNCTION public.join_table_session(
  _cafe_id UUID, _join_code TEXT
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid()); _sid UUID; _tid UUID;
BEGIN
  IF _u IS NULL THEN
    RAISE EXCEPTION 'Sign in to join the table' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT s.id, s.table_id INTO _sid, _tid
    FROM public.table_sessions s
   WHERE s.cafe_id = _cafe_id AND s.state = 'open' AND s.join_code = _join_code
   FOR UPDATE;
  IF _sid IS NULL THEN
    RAISE EXCEPTION 'That code doesn''t match any open table here' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.table_session_members (session_id, user_id, role)
  VALUES (_sid, _u, 'member')
  ON CONFLICT DO NOTHING;

  RETURN _sid;
END $$;

-- Owner/staff: force-close a session (cash walk-out, table re-set).
-- Frees the table regardless of live orders (those stay in the KDS).
CREATE OR REPLACE FUNCTION public.close_table_session(
  _session_id UUID, _reason TEXT DEFAULT 'owner_closed'
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid()); _s RECORD;
BEGIN
  IF _u IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO _s FROM public.table_sessions WHERE id = _session_id AND state = 'open';
  IF _s.id IS NULL THEN RETURN FALSE; END IF;
  IF NOT (public.is_cafe_owner(_u, _s.cafe_id) OR public.is_active_cafe_staff(_u, _s.cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.table_sessions
     SET state = 'closed', closed_at = now(), closed_reason = _reason,
         closed_by = _u, join_code = NULL
   WHERE id = _session_id;

  UPDATE public.tables
     SET status = 'available', current_order_id = NULL, updated_at = now()
   WHERE id = _s.table_id AND status = 'occupied';
  RETURN TRUE;
END $$;

-- ─────────────────────────────────────────────────────────────────────
-- 6) Booking integration: exclude tables with open sessions from
--    future booking availability (occupied NOW ≠ bookable NOW).
-- ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_available_tables_for_booking(
  _cafe_id UUID, _persons INTEGER, _booking_date DATE, _booking_time TEXT
) RETURNS TABLE(
  table_id UUID, table_number TEXT, table_name TEXT,
  seats INTEGER, location_description TEXT
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _duration_min INTEGER;
  _start_time TIME;
  _end_time TIME;
BEGIN
  -- The session-exclusion subquery touches table_sessions whose RLS
  -- recurses under anon callers; run DEFINER (like the other booking
  -- RPCs) — this is a public availability lookup, nothing sensitive.
  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  _start_time := _booking_time::TIME;
  _end_time := _start_time + (_duration_min || ' minutes')::INTERVAL;

  RETURN QUERY
  SELECT t.id, t.table_number::text, t.table_name::text, t.capacity, t.location_description
  FROM public.tables t
  WHERE t.cafe_id = _cafe_id
    AND t.capacity >= _persons
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.cafe_id = _cafe_id
        AND b.table_no = t.table_number
        AND b.booking_date = _booking_date
        AND b.status IN ('confirmed', 'pending', 'checked_in')
        AND b.booking_time::TIME < _end_time
        AND (b.booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _start_time
    )
    -- Physical table constraints: not out of service/cleaning and no
    -- open dining session (a table mid-meal can't be booked now).
    AND t.status IN ('available', 'reserved')
    AND NOT EXISTS (
      SELECT 1 FROM public.table_sessions s
      WHERE s.table_id = t.id AND s.state = 'open'
    )
  ORDER BY t.capacity ASC, t.table_number ASC;
END $$;

-- ─────────────────────────────────────────────────────────────────────
-- 7) Grants — crash-safe shape (see 20260905030000): GRANT to anon +
--    authenticated, guard inside the body. These are read/join flows
--    the QR landing and the customer PWA call pre/post login.
-- ─────────────────────────────────────────────────────────────────────

GRANT EXECUTE ON FUNCTION public.get_table_session_state(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_table_session(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_table_session(UUID, TEXT) TO authenticated, service_role;
GRANT SELECT ON public.table_sessions, public.table_session_members TO service_role;

COMMIT;
