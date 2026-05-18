-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000004_ordering
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000004_01_tables.sql
-- Domain: ordering
-- Depends on: 00000000000003_menu
-- Rollback: NO
-- Description: Ordering domain tables (orders, order_items, payments, etc.)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- DEFECT-001 FIX: Sequences for invoice generation
CREATE TABLE IF NOT EXISTS public.cafe_invoice_sequences (
  cafe_id UUID PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  last_seq BIGINT NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.cafe_invoice_sequences IS 'Domain: ordering. Purpose: Safe invoice number sequence generation (fixes concurrent count issues). RLS: deny-all default applies.';

CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL, customer_phone TEXT,
  status public.order_status NOT NULL DEFAULT 'placed',
  payment_status public.payment_status NOT NULL DEFAULT 'pending',
  source public.order_source NOT NULL DEFAULT 'app',
  table_no TEXT,
  subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  earned_points INT NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ, notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_staff_id UUID,
  accepted_by UUID, prepared_by UUID, ready_by UUID, served_by UUID, completed_by UUID,
  accepted_at TIMESTAMPTZ, preparing_at TIMESTAMPTZ, ready_at TIMESTAMPTZ,
  served_at TIMESTAMPTZ, completed_at TIMESTAMPTZ,
  wait_eta_minutes INTEGER, eta_updated_at TIMESTAMPTZ, eta_set_by UUID,
  payment_method TEXT,
  razorpay_order_id TEXT, razorpay_payment_id TEXT, razorpay_signature TEXT,
  discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  invoice_number TEXT,
  cancellation_requested BOOLEAN NOT NULL DEFAULT false,
  paid_collected_by UUID,
  refund_id TEXT, refunded_amount NUMERIC NOT NULL DEFAULT 0,
  refunded_at TIMESTAMPTZ, refunded_by UUID,
  refund_requested BOOLEAN NOT NULL DEFAULT false,
  refund_workflow_status public.refund_status NOT NULL DEFAULT 'none',
  refund_rejection_reason TEXT,
  priority public.order_priority NOT NULL DEFAULT 'normal',
  original_order_id UUID REFERENCES public.orders(id),
  modification_reason TEXT, modified_by UUID, modified_at TIMESTAMPTZ,
  split_parent_id UUID REFERENCES public.orders(id),
  split_sequence INTEGER NOT NULL DEFAULT 1,
  split_total_count INTEGER NOT NULL DEFAULT 1,
  timer_started_at TIMESTAMPTZ, timer_paused_at TIMESTAMPTZ,
  timer_total_seconds INTEGER NOT NULL DEFAULT 0,
  timer_expected_seconds INTEGER, timer_alert_sent BOOLEAN NOT NULL DEFAULT false,
  login_session_id TEXT,
  CONSTRAINT valid_order_status CHECK (status IN ('placed','accepted','preparing','ready','served','completed','cancelled')),
  CONSTRAINT valid_payment_status CHECK (payment_status IN ('pending','paid','refunded','failed'))
);

COMMENT ON TABLE public.orders IS 'Domain: ordering. Purpose: Core order entity. Key relationships: cafe_id -> cafes, customer_user_id -> auth.users. RLS: Staff read/update for their cafe, Customer read/insert self.';
COMMENT ON COLUMN public.orders.split_parent_id IS 'References original order if this is part of a split bill.';
COMMENT ON COLUMN public.orders.login_session_id IS 'Used to link guest orders to a session before account claim.';

CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  price NUMERIC(10,2) NOT NULL DEFAULT 0,
  CONSTRAINT positive_quantity CHECK (quantity > 0)
);

COMMENT ON TABLE public.order_items IS 'Domain: ordering. Purpose: Line items for an order. Key relationships: order_id -> orders. RLS: Inherits order visibility logic.';

CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  event TEXT NOT NULL, status TEXT NOT NULL,
  method TEXT, amount NUMERIC(10,2),
  razorpay_payment_id TEXT, razorpay_order_id TEXT,
  raw JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.payment_attempts IS 'Domain: ordering. Purpose: Log of all payment webhook events. RLS: Owner read-only.';

CREATE TABLE IF NOT EXISTS public.split_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  split_order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  split_type TEXT NOT NULL CHECK (split_type IN ('equal','percentage','custom')),
  split_details JSONB NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(original_order_id, split_order_id)
);

COMMENT ON TABLE public.split_bills IS 'Domain: ordering. Purpose: Metadata for split orders. Key relationships: original/split -> orders. RLS: Customer read self, Staff insert/read.';

-- DEFECT-005 FIX: customer_visits customer_id Type Mismatch
CREATE TABLE IF NOT EXISTS public.customer_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id TEXT NOT NULL, -- Historically TEXT, will be altered below
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  login_session_id TEXT NOT NULL,
  counted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(customer_id, cafe_id, login_session_id)
);

DO $$ 
BEGIN
  -- Verification before altering to UUID
  IF EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'customer_visits' AND column_name = 'customer_id' AND data_type = 'text'
  ) THEN
    ASSERT NOT EXISTS (
      SELECT 1 FROM public.customer_visits 
      WHERE customer_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ), 'Cannot cast customer_visits.customer_id to UUID: found non-UUID values';
  END IF;
END $$;

ALTER TABLE public.customer_visits ALTER COLUMN customer_id TYPE UUID USING customer_id::UUID;
ALTER TABLE public.customer_visits DROP CONSTRAINT IF EXISTS fk_customer_visits_user;
ALTER TABLE public.customer_visits ADD CONSTRAINT fk_customer_visits_user FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE CASCADE;

COMMENT ON TABLE public.customer_visits IS 'Domain: ordering. Purpose: Tracks customer sessions per cafe to prevent duplicate visit counting in analytics. RLS: Staff/Owner read. Notes: customer_id is a UUID (DEFECT-005 fixed).';

-- Indexes (Performance Phase 6)
CREATE INDEX IF NOT EXISTS idx_orders_cafe_id ON public.orders(cafe_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer_user_id ON public.orders(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_orders_fk_original_order ON public.orders(original_order_id) WHERE original_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_fk_split_parent ON public.orders(split_parent_id) WHERE split_parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_menu_item_id ON public.order_items(menu_item_id);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_fk_order ON public.payment_attempts(order_id);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_fk_cafe ON public.payment_attempts(cafe_id);

CREATE INDEX IF NOT EXISTS idx_split_bills_fk_split_order ON public.split_bills(split_order_id);
CREATE INDEX IF NOT EXISTS idx_split_bills_created_by ON public.split_bills(created_by);

CREATE INDEX IF NOT EXISTS idx_customer_visits_cafe_id ON public.customer_visits(cafe_id);

-- customer_feedback
CREATE TABLE IF NOT EXISTS public.customer_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  booking_id UUID,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  category TEXT NOT NULL DEFAULT 'general',
  comments TEXT,
  anonymous BOOLEAN NOT NULL DEFAULT false,
  responded BOOLEAN NOT NULL DEFAULT false,
  response TEXT,
  responded_by UUID,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.customer_feedback IS 'Customer feedback and ratings for orders and bookings.';
ALTER TABLE public.customer_feedback ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_customer_feedback_cafe_id ON public.customer_feedback(cafe_id);
CREATE INDEX IF NOT EXISTS idx_customer_feedback_order_id ON public.customer_feedback(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_feedback_booking_id ON public.customer_feedback(booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_feedback_customer_id ON public.customer_feedback(customer_id);

-- Triggers
CREATE TRIGGER trg_orders_set_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────
-- Source: 02_trigger_functions.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000004_02_trigger_functions.sql
-- Domain: ordering
-- Depends on: 00000000000004_01_tables.sql
-- Rollback: NO
-- Description: Trigger functions for ordering domain
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- DEFECT-001 FIX: Invoice Number Race Condition
CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _seq BIGINT;
BEGIN
  UPDATE public.cafe_invoice_sequences
  SET last_seq = last_seq + 1
  WHERE cafe_id = NEW.cafe_id
  RETURNING last_seq INTO _seq;
  
  IF NOT FOUND THEN
    INSERT INTO public.cafe_invoice_sequences (cafe_id, last_seq)
    VALUES (NEW.cafe_id, 1) RETURNING last_seq INTO _seq;
  END IF;

  NEW.invoice_number := 'INV-' || LPAD(_seq::TEXT, 6, '0');
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.generate_invoice_number() IS
  'Purpose: Generates a sequential invoice number for a cafe.
   Security: DEFINER. Caller: trigger.
   Auth: Runs as owner.
   Side effects: Updates cafe_invoice_sequences, sets NEW.invoice_number.';

CREATE TRIGGER trg_generate_invoice 
  BEFORE INSERT ON public.orders 
  FOR EACH ROW
  WHEN (NEW.invoice_number IS NULL) 
  EXECUTE FUNCTION public.generate_invoice_number();


-- ─────────────────────────────────────────────
-- Source: 03_functions.sql
-- ─────────────────────────────────────────────

-- ============================================================
-- SECTION: ORDERING FUNCTIONS
-- ============================================================

CREATE OR REPLACE FUNCTION public.check_order_rate_limit(p_user_id UUID, p_cafe_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_recent_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_recent_count FROM public.orders
  WHERE customer_user_id = p_user_id AND cafe_id = p_cafe_id
    AND status != 'cancelled'
    AND created_at >= (now() - INTERVAL '1 minute');

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'Rate limit exceeded' USING ERRCODE = '42900';
  END IF;
END $$;
COMMENT ON FUNCTION public.check_order_rate_limit(UUID, UUID) IS 'Purpose: Rate limits order creation. Security: DEFINER. Caller: Internal/RPC. Auth checks: None. Side effects: Raises exception if limit exceeded.';

CREATE OR REPLACE FUNCTION public.place_order_and_update_loyalty(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _notes TEXT, _source TEXT, _table_no TEXT, _items JSONB, _login_session_id TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _order_id UUID; _subtotal NUMERIC := 0; _tax_rate NUMERIC := 0;
  _tax_amount NUMERIC := 0; _total NUMERIC := 0; _accept_online BOOLEAN;
  _ppc NUMERIC := 0; _earned INTEGER := 0; _line JSONB; _item RECORD; _qty INTEGER;
  _src public.order_source;
BEGIN
  _src := COALESCE(_source::public.order_source, 'app'::public.order_source);
  
  PERFORM public.check_order_rate_limit(_customer_user_id, _cafe_id);

  IF (select auth.uid()) IS NULL OR (select auth.uid()) != _customer_user_id THEN 
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = 'insufficient_privilege'; 
  END IF;

  IF JSONB_ARRAY_LENGTH(_items) = 0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;
  SELECT tax_rate, accept_online_orders, points_per_currency
  INTO _tax_rate, _accept_online, _ppc FROM public.cafes WHERE id = _cafe_id;
  IF _tax_rate IS NULL THEN RAISE EXCEPTION 'Cafe not found'; END IF;
  IF _accept_online = false AND _src != 'table' THEN RAISE EXCEPTION 'Not accepting online orders'; END IF;
  CREATE TEMP TABLE _resolved_items (menu_item_id UUID, name TEXT, price NUMERIC, quantity INTEGER) ON COMMIT DROP;
  FOR _line IN SELECT * FROM JSONB_ARRAY_ELEMENTS(_items) LOOP
    _qty := COALESCE((_line->>'quantity')::INT, 0);
    IF _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    SELECT id, name, price, available, cafe_id INTO _item FROM public.menu_items WHERE id = (_line->>'menu_item_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item not on menu'; END IF;
    IF _item.cafe_id != _cafe_id THEN RAISE EXCEPTION 'Item belongs to different cafe'; END IF;
    IF _item.available = false THEN RAISE EXCEPTION '"%" unavailable', _item.name; END IF;
    INSERT INTO _resolved_items VALUES (_item.id, _item.name, _item.price, _qty);
    _subtotal := _subtotal + (_item.price * _qty);
  END LOOP;
  _tax_amount := ROUND((_subtotal * (_tax_rate / 100.0))::NUMERIC, 2);
  _total := _subtotal + _tax_amount;
  _earned := FLOOR(_subtotal * COALESCE(_ppc, 0))::INT;
  INSERT INTO public.orders (cafe_id, customer_user_id, customer_name, customer_phone, notes, source, table_no,
    subtotal, tax_amount, total_amount, earned_points, status, payment_status, login_session_id)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes, _src, _table_no,
    _subtotal, _tax_amount, _total, _earned, 'placed', 'pending', _login_session_id)
  RETURNING id INTO _order_id;
  INSERT INTO public.order_items (order_id, menu_item_id, name, price, quantity)
  SELECT _order_id, menu_item_id, name, price, quantity FROM _resolved_items;
  RETURN JSONB_BUILD_OBJECT('id', _order_id, 'subtotal', _subtotal, 'tax_amount', _tax_amount,
    'total_amount', _total, 'earned_points', _earned);
END $$;
COMMENT ON FUNCTION public.place_order_and_update_loyalty(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) IS 'Purpose: Places an order and calculates loyalty points. Security: DEFINER. Caller: RPC from client. Auth checks: Validates customer_user_id matches auth.uid(). Side effects: Creates order and order_items, checks rate limits.';

CREATE OR REPLACE FUNCTION public.advance_order_workflow(_order_id UUID, _next_status public.order_status)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _user UUID := auth.uid(); _o RECORD; _action TEXT;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _next_status = 'completed' AND _o.payment_status != 'paid' THEN
    RAISE EXCEPTION 'Order must be paid before completion';
  END IF;
  _action := CASE _next_status
    WHEN 'accepted' THEN 'accept' WHEN 'preparing' THEN 'prepare'
    WHEN 'ready' THEN 'ready' WHEN 'served' THEN 'serve' WHEN 'completed' THEN 'complete'
    ELSE NULL END;
  IF _action IS NULL THEN RAISE EXCEPTION 'Invalid transition target'; END IF;
  IF NOT public.can_user_act_on(_user, _o.cafe_id, _action) THEN
    RAISE EXCEPTION 'Not authorised for this step'; END IF;
  IF NOT (
    (_o.status = 'placed' AND _next_status = 'accepted') OR
    (_o.status = 'accepted' AND _next_status = 'preparing') OR
    (_o.status = 'preparing' AND _next_status = 'ready') OR
    (_o.status = 'ready' AND _next_status = 'served') OR
    (_o.status = 'served' AND _next_status = 'completed') OR
    (_o.status = 'ready' AND _next_status = 'completed')
  ) THEN RAISE EXCEPTION 'Invalid transition from % to %', _o.status, _next_status; END IF;
  UPDATE public.orders SET status = _next_status,
    assigned_staff_id = COALESCE(assigned_staff_id, _user),
    accepted_by = CASE WHEN _next_status = 'accepted' THEN _user ELSE accepted_by END,
    prepared_by = CASE WHEN _next_status = 'ready' THEN _user ELSE prepared_by END,
    served_by = CASE WHEN _next_status = 'served' THEN _user ELSE served_by END,
    completed_by = CASE WHEN _next_status = 'completed' THEN _user ELSE completed_by END,
    accepted_at = CASE WHEN _next_status = 'accepted' THEN now() ELSE accepted_at END,
    preparing_at = CASE WHEN _next_status = 'preparing' THEN now() ELSE preparing_at END,
    ready_at = CASE WHEN _next_status = 'ready' THEN now() ELSE ready_at END,
    served_at = CASE WHEN _next_status = 'served' THEN now() ELSE served_at END,
    completed_at = CASE WHEN _next_status = 'completed' THEN now() ELSE completed_at END,
    updated_at = now()
  WHERE id = _order_id;
  RETURN jsonb_build_object('id', _order_id, 'status', _next_status);
END $$;
COMMENT ON FUNCTION public.advance_order_workflow(UUID, public.order_status) IS 'Purpose: Advances the status of an order. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies user has staff role to act on order. Side effects: Updates order status and timestamps.';

CREATE OR REPLACE FUNCTION public.mark_order_paid(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD; _u UUID := auth.uid();
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  IF _o.payment_status = 'paid' THEN RETURN JSONB_BUILD_OBJECT('id', _o.id, 'already_paid', true); END IF;
  UPDATE public.orders SET payment_status = 'paid', paid_at = now(), paid_collected_by = _u,
    payment_method = COALESCE(payment_method, 'cash'),
    status = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
    accepted_at = COALESCE(accepted_at, now()), accepted_by = COALESCE(accepted_by, _u)
  WHERE id = _order_id;
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id::UUID, _o.earned_points, 0, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
      loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points, last_visit_at = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id::UUID, _o.earned_points, 'earned',
      'Order #' || SUBSTR(_o.id::text, 1, 8), _o.id);
  END IF;
  IF _o.customer_user_id IS NOT NULL THEN
    UPDATE public.loyalty_memberships SET total_visits = total_visits + 1, last_visit_at = now()
    WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id::UUID;
  END IF;
  RETURN JSONB_BUILD_OBJECT('id', _o.id, 'paid', true, 'awarded_points', _o.earned_points);
END $$;
COMMENT ON FUNCTION public.mark_order_paid(UUID) IS 'Purpose: Marks an order as paid manually. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies caller is cafe owner or runner. Side effects: Updates payment status, awards loyalty points.';

CREATE OR REPLACE FUNCTION public.set_payment_method(_order_id UUID, _method TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.orders SET payment_method = _method, updated_at = now()
  WHERE id = _order_id AND customer_user_id = auth.uid() AND payment_status != 'paid';
END $$;
COMMENT ON FUNCTION public.set_payment_method(UUID, TEXT) IS 'Purpose: Sets the payment method of an unpaid order. Security: DEFINER. Caller: RPC from client. Auth checks: Verifies order belongs to authenticated user. Side effects: Updates payment_method field.';

CREATE OR REPLACE FUNCTION public.simulate_payment(_order_id UUID, _outcome TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD; _cafe RECORD; _u UUID := auth.uid();
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _outcome NOT IN ('success','failure') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  SELECT razorpay_mode, allow_payment_simulation INTO _cafe FROM public.cafes WHERE id = _o.cafe_id;
  IF _cafe.razorpay_mode <> 'test' OR _cafe.allow_payment_simulation = false THEN
    RAISE EXCEPTION 'Simulation only in test mode'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')
          OR _o.customer_user_id = _u) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF _outcome = 'failure' THEN
    INSERT INTO public.payment_attempts (order_id, cafe_id, event, status, method, amount, raw)
    VALUES (_o.id, _o.cafe_id, 'simulation.failed', 'failed', 'upi', _o.total_amount, '{"simulated":true}'::JSONB);
    RETURN jsonb_build_object('id', _o.id, 'status', 'failed');
  END IF;
  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;
  UPDATE public.orders SET payment_status = 'paid', paid_at = now(),
    payment_method = COALESCE(payment_method, 'upi'),
    razorpay_payment_id = COALESCE(razorpay_payment_id, 'sim_' || substr(_o.id::text, 1, 12)),
    status = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;
  INSERT INTO public.payment_attempts (order_id, cafe_id, event, status, method, amount, raw)
  VALUES (_o.id, _o.cafe_id, 'simulation.captured', 'captured', 'upi', _o.total_amount, '{"simulated":true}'::JSONB);
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
      loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
      total_visits = public.loyalty_memberships.total_visits + 1, last_visit_at = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 'earned', 'Order #' || substr(_o.id::text, 1, 8), _o.id);
  END IF;
  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;
COMMENT ON FUNCTION public.simulate_payment(UUID, TEXT) IS 'Purpose: Simulates a successful or failed payment for testing. Security: DEFINER. Caller: RPC from client/staff. Auth checks: Owner, runner, or customer validation. Side effects: Updates payment status and loyalty points if success.';

CREATE OR REPLACE FUNCTION public.record_payment_capture(
  _order_id UUID, _method TEXT, _rzp_order_id TEXT, _rzp_payment_id TEXT, _rzp_signature TEXT,
  _paid_amount_paise BIGINT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD; _expected_paise BIGINT;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;
  IF _paid_amount_paise IS NOT NULL THEN
    _expected_paise := ROUND(_o.total_amount * 100)::BIGINT;
    IF ABS(_paid_amount_paise - _expected_paise) > 100 THEN
      RAISE EXCEPTION 'Payment amount mismatch'; END IF;
  END IF;
  UPDATE public.orders SET payment_status = 'paid', paid_at = now(),
    payment_method = COALESCE(_method, payment_method),
    razorpay_order_id = COALESCE(_rzp_order_id, razorpay_order_id),
    razorpay_payment_id = COALESCE(_rzp_payment_id, razorpay_payment_id),
    razorpay_signature = COALESCE(_rzp_signature, razorpay_signature),
    status = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
      loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
      total_visits = public.loyalty_memberships.total_visits + 1, last_visit_at = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 'earned', 'Order #' || substr(_o.id::text, 1, 8), _o.id);
  END IF;
  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;
COMMENT ON FUNCTION public.record_payment_capture(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT) IS 'Purpose: Records a successfully captured payment from Razorpay. Security: DEFINER. Caller: Edge function webhook/RPC. Auth checks: Relies on service role or client signature verification. Side effects: Marks order paid, adds loyalty points.';

CREATE OR REPLACE FUNCTION public.record_payment_refund(_order_id UUID, _refund_id TEXT, _amount NUMERIC)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (select auth.uid());
  _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_role(_u, 'owner') OR public.has_role(_u, 'manager')) THEN
    RAISE EXCEPTION 'Not authorized to refund this order';
  END IF;
  UPDATE public.orders SET payment_status = 'refunded', refund_id = _refund_id,
    refunded_amount = COALESCE(_amount, total_amount), refunded_at = now(), status = 'cancelled'
  WHERE id = _order_id;
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
    WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'manual', 'Refund', _o.id);
  END IF;
  RETURN jsonb_build_object('id', _o.id, 'refunded', true);
END $$;
COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) IS 'Purpose: Records a payment refund. Security: DEFINER. Caller: Edge function/RPC. Auth checks: Verifies caller is cafe owner or manager. Side effects: Cancels order, deducts loyalty points.';

CREATE OR REPLACE FUNCTION public.cancel_order_by_customer(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _o.customer_user_id IS NULL OR _o.customer_user_id != _u THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  IF _o.status NOT IN ('placed', 'accepted') THEN
    RAISE EXCEPTION 'Cannot cancel once in preparation'; END IF;
  UPDATE public.orders SET cancellation_requested = true, updated_at = now() WHERE id = _order_id;
  INSERT INTO public.notifications (cafe_id, kind, title, body, owner_user_id, related_id)
  SELECT _o.cafe_id, 'order_update', 'Cancellation Requested',
    'Customer requested cancellation of Order #' || upper(left(_o.id::text, 6)), owner_user_id, _o.id
  FROM public.cafes WHERE id = _o.cafe_id;
  RETURN jsonb_build_object('id', _order_id, 'cancellation_requested', true);
END $$;
COMMENT ON FUNCTION public.cancel_order_by_customer(UUID) IS 'Purpose: Customer requests order cancellation. Security: DEFINER. Caller: RPC from client. Auth checks: Validates order belongs to user. Side effects: Sets cancellation_requested flag, sends notification.';

CREATE OR REPLACE FUNCTION public.cancel_order_by_staff(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _user UUID := auth.uid(); _o RECORD;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_user, _o.cafe_id) OR public.has_cafe_staff_role(_user, _o.cafe_id, 'runner')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.orders SET status = 'cancelled' WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.cancel_order_by_staff(UUID) IS 'Purpose: Staff cancels an order. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies owner or runner role. Side effects: Updates order status to cancelled.';

CREATE OR REPLACE FUNCTION public.deny_order_cancellation(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')
          OR public.has_cafe_staff_role(_u, _o.cafe_id, 'cashier')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.orders SET cancellation_requested = false, updated_at = now() WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.deny_order_cancellation(UUID) IS 'Purpose: Denies a customer cancellation request. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies owner, manager, or cashier role. Side effects: Resets cancellation_requested flag.';

CREATE OR REPLACE FUNCTION public.set_order_eta(_order_id UUID, _minutes INT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _minutes IS NULL OR _minutes < 0 OR _minutes > 240 THEN RAISE EXCEPTION 'Invalid ETA'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT public.can_user_act_on(_u, _o.cafe_id, 'set_eta') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.orders SET wait_eta_minutes = _minutes, eta_updated_at = now(), eta_set_by = _u WHERE id = _order_id;
  RETURN jsonb_build_object('id', _order_id, 'eta_minutes', _minutes);
END $$;
COMMENT ON FUNCTION public.set_order_eta(UUID, INT) IS 'Purpose: Sets the expected time of arrival for an order. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies staff role with set_eta permission. Side effects: Updates ETA fields.';

CREATE OR REPLACE FUNCTION public.initiate_refund_request(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Order not found'); END IF;
  IF _o.customer_user_id != auth.uid() THEN RETURN jsonb_build_object('success', false, 'error', 'Unauthorized'); END IF;
  IF _o.status != 'cancelled' OR _o.payment_status != 'paid' OR _o.refunded_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not eligible'); END IF;
  UPDATE public.orders SET refund_requested = true, refund_workflow_status = 'requested', updated_at = now() WHERE id = _order_id;
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund requested for Order #' || upper(left(_order_id::text, 8)), 'financial');
  RETURN jsonb_build_object('success', true);
END $$;
COMMENT ON FUNCTION public.initiate_refund_request(UUID) IS 'Purpose: Customer initiates a refund request for a cancelled order. Security: DEFINER. Caller: RPC from client. Auth checks: Verifies order belongs to user. Side effects: Updates refund workflow status, logs activity.';

CREATE OR REPLACE FUNCTION public.finalize_order_refund(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Permission denied'; END IF;
  IF _o.status != 'cancelled' OR _o.payment_status != 'paid' OR _o.refunded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Not eligible for refund'; END IF;
  UPDATE public.orders SET refunded_amount = _o.total_amount, refunded_at = now(), refunded_by = _u,
    refund_requested = false, refund_workflow_status = 'refunded', updated_at = now() WHERE id = _order_id;
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
    WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'redeemed', 'Refund reversal', _o.id);
  END IF;
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund processed for #' || upper(left(_o.id::text, 8)), 'financial');
  RETURN jsonb_build_object('success', true);
END $$;
COMMENT ON FUNCTION public.finalize_order_refund(UUID) IS 'Purpose: Manager approves and finalizes a refund. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies manager or owner role. Side effects: Deducts loyalty points, logs activity, updates refund status.';

CREATE OR REPLACE FUNCTION public.deny_refund_request(_order_id UUID, _reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Unauthorized'; END IF;
  UPDATE public.orders SET refund_workflow_status = 'rejected', refund_rejection_reason = _reason,
    refund_requested = false, updated_at = now() WHERE id = _order_id;
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund REJECTED for #' || upper(left(_order_id::text, 8)), 'financial');
  RETURN jsonb_build_object('success', true);
END $$;
COMMENT ON FUNCTION public.deny_refund_request(UUID, TEXT) IS 'Purpose: Manager denies a refund request. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies manager or owner role. Side effects: Updates refund workflow status and reason, logs activity.';

CREATE OR REPLACE FUNCTION public.get_live_ops_board(_cafe_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _orders JSONB; _staff JSONB; _cfg RECORD; _today TIMESTAMPTZ := date_trunc('day', now());
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes, eta_presets
    INTO _cfg FROM public.cafes WHERE id = _cafe_id;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at), '[]'::JSONB) INTO _orders FROM (
    SELECT o.id, o.customer_name, o.table_no, o.source::TEXT, o.status::TEXT, o.payment_status::TEXT,
      o.payment_method, o.total_amount, o.created_at, o.accepted_at, o.preparing_at, o.ready_at, o.served_at,
      o.wait_eta_minutes, o.eta_updated_at, o.assigned_staff_id, o.cancellation_requested,
      EXTRACT(EPOCH FROM (now() - o.created_at))::INT AS age_seconds,
      CASE WHEN o.status = 'placed' AND EXTRACT(EPOCH FROM (now() - o.created_at)) > _cfg.stuck_unaccepted_minutes*60 THEN 'unaccepted'
           WHEN o.status IN ('accepted','preparing') AND EXTRACT(EPOCH FROM (now() - COALESCE(o.accepted_at,o.created_at))) > _cfg.stuck_kitchen_minutes*60 THEN 'kitchen'
           WHEN o.status = 'ready' AND EXTRACT(EPOCH FROM (now() - o.ready_at)) > _cfg.stuck_ready_minutes*60 THEN 'ready'
           ELSE NULL END AS stuck_reason,
      COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email) AS assignee_name,
      cs.role::TEXT AS assignee_role
    FROM public.orders o
    LEFT JOIN public.cafe_staff cs ON cs.user_id = o.assigned_staff_id AND cs.cafe_id = o.cafe_id
    LEFT JOIN public.profiles p ON p.user_id = o.assigned_staff_id
    WHERE o.cafe_id = _cafe_id AND o.payment_method IS NOT NULL
      AND o.status IN ('placed','accepted','preparing','ready','served')
  ) t;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.on_shift DESC, t.name), '[]'::JSONB) INTO _staff FROM (
    SELECT cs.user_id, cs.role::TEXT AS role,
      COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email, 'Staff') AS name,
      public.is_on_shift(cs.user_id, _cafe_id) AS on_shift,
      EXISTS (SELECT 1 FROM public.staff_breaks b JOIN public.staff_shifts s ON s.id = b.shift_id
              WHERE b.user_id = cs.user_id AND s.cafe_id = _cafe_id AND b.ended_at IS NULL AND s.clock_out_at IS NULL) AS on_break,
      (SELECT clock_in_at FROM public.staff_shifts s WHERE s.user_id = cs.user_id AND s.cafe_id = _cafe_id AND s.clock_out_at IS NULL LIMIT 1) AS clock_in_at,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id
        AND (o.accepted_by = cs.user_id OR o.prepared_by = cs.user_id OR o.served_by = cs.user_id OR o.completed_by = cs.user_id)
        AND o.created_at >= _today)::INT AS orders_today
    FROM public.cafe_staff cs LEFT JOIN public.profiles p ON p.user_id = cs.user_id
    WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;
  RETURN jsonb_build_object('orders', _orders, 'staff', _staff, 'config', jsonb_build_object(
    'stuck_unaccepted_minutes', _cfg.stuck_unaccepted_minutes, 'stuck_kitchen_minutes', _cfg.stuck_kitchen_minutes,
    'stuck_ready_minutes', _cfg.stuck_ready_minutes, 'eta_presets', _cfg.eta_presets));
END $$;
COMMENT ON FUNCTION public.get_live_ops_board(UUID) IS 'Purpose: Retrieves data for the manager live operations dashboard. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies manager or owner role. Side effects: None (STABLE).';

CREATE OR REPLACE FUNCTION public.start_order_timer(_order_id UUID, _expected_minutes INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  UPDATE public.orders SET timer_started_at = now(), timer_expected_seconds = _expected_minutes * 60,
    timer_paused_at = NULL, timer_alert_sent = false WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.start_order_timer(UUID, INTEGER) IS 'Purpose: Starts or resets the preparation timer for an order. Security: DEFINER. Caller: Internal/RPC. Auth checks: None explicit (relies on calling context). Side effects: Updates timer fields.';

CREATE OR REPLACE FUNCTION public.pause_order_timer(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _started TIMESTAMPTZ; _total INTEGER;
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT timer_started_at, timer_total_seconds INTO _started, _total FROM public.orders WHERE id = _order_id;
  IF _started IS NOT NULL THEN
    UPDATE public.orders SET timer_paused_at = now(),
      timer_total_seconds = COALESCE(_total, 0) + EXTRACT(EPOCH FROM (now() - _started))::INT WHERE id = _order_id;
  END IF;
END $$;
COMMENT ON FUNCTION public.pause_order_timer(UUID) IS 'Purpose: Pauses the preparation timer for an order. Security: DEFINER. Caller: Internal/RPC. Auth checks: None explicit. Side effects: Updates timer_paused_at and timer_total_seconds.';

CREATE OR REPLACE FUNCTION public.resume_order_timer(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  UPDATE public.orders SET timer_started_at = now(), timer_paused_at = NULL WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.resume_order_timer(UUID) IS 'Purpose: Resumes a paused order timer. Security: DEFINER. Caller: Internal/RPC. Auth checks: None explicit. Side effects: Resets timer_started_at and timer_paused_at.';

CREATE OR REPLACE FUNCTION public.get_order_timer_status(_order_id UUID)
RETURNS TABLE(elapsed_seconds INTEGER, expected_seconds INTEGER, is_running BOOLEAN, is_paused BOOLEAN, should_alert BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _r RECORD; _elapsed INTEGER;
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT timer_started_at, timer_paused_at, timer_total_seconds, timer_expected_seconds, timer_alert_sent
  INTO _r FROM public.orders WHERE id = _order_id;
  _elapsed := COALESCE(_r.timer_total_seconds, 0);
  IF _r.timer_started_at IS NOT NULL AND _r.timer_paused_at IS NULL THEN
    _elapsed := _elapsed + EXTRACT(EPOCH FROM (now() - _r.timer_started_at))::INT; END IF;
  RETURN QUERY SELECT _elapsed, _r.timer_expected_seconds,
    _r.timer_started_at IS NOT NULL AND _r.timer_paused_at IS NULL,
    _r.timer_paused_at IS NOT NULL,
    _r.timer_expected_seconds IS NOT NULL AND _elapsed > _r.timer_expected_seconds AND NOT _r.timer_alert_sent;
END $$;
COMMENT ON FUNCTION public.get_order_timer_status(UUID) IS 'Purpose: Gets the current status of an order timer. Security: DEFINER. Caller: RPC from client. Auth checks: None explicit. Side effects: None.';

CREATE OR REPLACE FUNCTION public.manager_reassign_order(_order_id UUID, _new_assignee UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Only manager or owner'; END IF;
  IF _new_assignee IS NOT NULL AND NOT public.is_active_cafe_staff(_new_assignee, _o.cafe_id) THEN
    RAISE EXCEPTION 'Assignee not active staff'; END IF;
  UPDATE public.orders SET assigned_staff_id = _new_assignee WHERE id = _order_id;
  RETURN jsonb_build_object('id', _order_id, 'assigned_to', _new_assignee);
END $$;
COMMENT ON FUNCTION public.manager_reassign_order(UUID, UUID) IS 'Purpose: Reassigns an order to a different staff member. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies manager or owner role. Side effects: Updates assigned_staff_id.';


-- ─────────────────────────────────────────────
-- Source: 04_policies.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000004_04_policies.sql
-- Domain: ordering
-- Depends on: 00000000000004_01_tables.sql
-- Rollback: NO
-- Description: RLS policies for ordering domain
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


ALTER TABLE public.cafe_invoice_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.split_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_visits ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.cafe_invoice_sequences IS 'Domain: ordering. Purpose: Sequence. RLS: deny-all default applies (accessed via trigger).';
COMMENT ON TABLE public.payment_attempts IS 'Domain: ordering. Purpose: Webhook log. RLS: deny-all default applies.';
COMMENT ON TABLE public.split_bills IS 'Domain: ordering. Purpose: Split orders. RLS: deny-all default applies.';
COMMENT ON TABLE public.customer_visits IS 'Domain: ordering. Purpose: Visit deduplication. RLS: deny-all default applies.';

-- ============================================================
-- orders
-- ============================================================

CREATE POLICY orders_customer_select ON public.orders FOR SELECT
  USING (
    (select auth.uid()) = customer_user_id OR 
    (select public.is_cafe_owner((select auth.uid()), cafe_id)) OR 
    (select public.is_active_cafe_staff((select auth.uid()), cafe_id))
  );
COMMENT ON POLICY orders_customer_select ON public.orders IS 'Who: customer, staff, owner. Why: Customers see their orders, staff/owners see all cafe orders. When: UID matches customer_user_id or active staff/owner.';

CREATE POLICY orders_customer_insert ON public.orders FOR INSERT
  WITH CHECK ((select auth.uid()) = customer_user_id);
COMMENT ON POLICY orders_customer_insert ON public.orders IS 'Who: customer. Why: Customers place their own orders. When: UID matches customer_user_id.';

CREATE POLICY orders_staff_update ON public.orders FOR UPDATE
  USING (
    (select public.is_cafe_owner((select auth.uid()), cafe_id)) OR 
    (select public.is_active_cafe_staff((select auth.uid()), cafe_id))
  );
COMMENT ON POLICY orders_staff_update ON public.orders IS 'Who: staff, owner. Why: Staff progress order workflow. When: Active staff/owner.';

-- ============================================================
-- order_items
-- ============================================================

CREATE POLICY order_items_customer_select ON public.order_items FOR SELECT
  USING (
    (select public.owns_order((select auth.uid()), order_id)) OR 
    EXISTS (
      SELECT 1 FROM public.orders o 
      WHERE o.id = order_items.order_id AND (select public.is_active_cafe_staff((select auth.uid()), o.cafe_id))
    )
  );
COMMENT ON POLICY order_items_customer_select ON public.order_items IS 'Who: customer, staff. Why: View items on accessible orders. When: Owns order or staff at order cafe.';

CREATE POLICY order_items_customer_insert ON public.order_items FOR INSERT
  WITH CHECK ((select public.owns_order((select auth.uid()), order_id)));
COMMENT ON POLICY order_items_customer_insert ON public.order_items IS 'Who: customer. Why: Insert items for own order. When: Owns order.';

-- ============================================================
-- payment_attempts
-- ============================================================

CREATE POLICY payment_attempts_owner_select ON public.payment_attempts FOR SELECT
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY payment_attempts_owner_select ON public.payment_attempts IS 'Who: owner. Why: Owners review raw payment logs. When: is_cafe_owner is true.';

-- ============================================================
-- split_bills
-- ============================================================

CREATE POLICY split_bills_customer_select ON public.split_bills FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.orders WHERE id = original_order_id AND customer_user_id = (select auth.uid())) OR 
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = original_order_id AND (select public.is_active_cafe_staff((select auth.uid()), o.cafe_id)))
  );
COMMENT ON POLICY split_bills_customer_select ON public.split_bills IS 'Who: customer, staff. Why: Customers see splits of their orders, staff see all splits. When: Owns original order or is staff.';

CREATE POLICY split_bills_staff_insert ON public.split_bills FOR INSERT
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = original_order_id AND (select public.is_active_cafe_staff((select auth.uid()), o.cafe_id)))
  );
COMMENT ON POLICY split_bills_staff_insert ON public.split_bills IS 'Who: staff. Why: Staff initiate split bills. When: Active staff at original order cafe.';

-- ============================================================
-- customer_visits
-- ============================================================

CREATE POLICY customer_visits_staff_select ON public.customer_visits FOR SELECT
  USING (
    (select auth.uid()) = customer_id OR 
    (select public.is_active_cafe_staff((select auth.uid()), cafe_id)) OR 
    (select public.is_cafe_owner((select auth.uid()), cafe_id))
  );
COMMENT ON POLICY customer_visits_staff_select ON public.customer_visits IS 'Who: customer, staff, owner. Why: Visit tracking. When: Matches customer_id (UUID) or active staff/owner.';


COMMIT;
