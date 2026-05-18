node.exe : Initialising login role...
At line:1 char:1
+ & "C:\Program Files\nodejs/node.exe" "C:\Program Files\nodejs/node_mo ...
+ ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : NotSpecified: (Initialising login role...:String) [], RemoteException
    + FullyQualifiedErrorId : NativeCommandError
 
Dumping schemas from remote database...



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."app_role" AS ENUM (
    'owner',
    'customer',
    'manager',
    'cashier',
    'chef',
    'waiter',
    'runner'
);


ALTER TYPE "public"."app_role" OWNER TO "postgres";


CREATE TYPE "public"."booking_status" AS ENUM (
    'pending',
    'confirmed',
    'checked_in',
    'no_show',
    'cancelled',
    'completed'
);


ALTER TYPE "public"."booking_status" OWNER TO "postgres";


CREATE TYPE "public"."loyalty_txn_type" AS ENUM (
    'earned',
    'redeemed',
    'manual'
);


ALTER TYPE "public"."loyalty_txn_type" OWNER TO "postgres";


CREATE TYPE "public"."notification_kind" AS ENUM (
    'new_order',
    'new_booking',
    'new_customer',
    'reward_redeemed',
    'order_update',
    'info'
);


ALTER TYPE "public"."notification_kind" OWNER TO "postgres";


CREATE TYPE "public"."order_priority" AS ENUM (
    'low',
    'normal',
    'high',
    'vip'
);


ALTER TYPE "public"."order_priority" OWNER TO "postgres";


CREATE TYPE "public"."order_source" AS ENUM (
    'qr',
    'app',
    'walk_in',
    'table'
);


ALTER TYPE "public"."order_source" OWNER TO "postgres";


CREATE TYPE "public"."order_status" AS ENUM (
    'placed',
    'accepted',
    'preparing',
    'ready',
    'served',
    'completed',
    'delivered',
    'cancelled'
);


ALTER TYPE "public"."order_status" OWNER TO "postgres";


CREATE TYPE "public"."payment_status" AS ENUM (
    'pending',
    'paid',
    'failed',
    'refunded'
);


ALTER TYPE "public"."payment_status" OWNER TO "postgres";


CREATE TYPE "public"."redemption_status" AS ENUM (
    'pending',
    'redeemed',
    'cancelled'
);


ALTER TYPE "public"."redemption_status" OWNER TO "postgres";


CREATE TYPE "public"."refund_status" AS ENUM (
    'none',
    'requested',
    'refunded',
    'rejected'
);


ALTER TYPE "public"."refund_status" OWNER TO "postgres";


CREATE TYPE "public"."reward_kind" AS ENUM (
    'points',
    'visits',
    'birthday',
    'referral'
);


ALTER TYPE "public"."reward_kind" OWNER TO "postgres";


CREATE TYPE "public"."table_status" AS ENUM (
    'available',
    'occupied',
    'reserved',
    'cleaning',
    'out_of_service'
);


ALTER TYPE "public"."table_status" OWNER TO "postgres";


CREATE TYPE "public"."waitlist_status" AS ENUM (
    'active',
    'promoted',
    'cancelled',
    'expired'
);


ALTER TYPE "public"."waitlist_status" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."add_to_waitlist"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text" DEFAULT NULL::"text", "_special_requests" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _booking_id UUID;
  _waitlist_position INTEGER;
  _estimated_wait_time INTEGER;
BEGIN
  -- Calculate waitlist position (count of active waitlist bookings for same time slot)
  SELECT COALESCE(MAX(waitlist_position), 0) + 1 INTO _waitlist_position
  FROM public.bookings
  WHERE cafe_id = _cafe_id
    AND booking_date = _booking_date
    AND booking_time = _booking_time
    AND waitlist_status = 'active';
  
  -- Estimate wait time (15 minutes per position)
  _estimated_wait_time := _waitlist_position * 15;
  
  -- Create waitlist booking
  INSERT INTO public.bookings (
    cafe_id,
    customer_user_id,
    customer_name,
    customer_phone,
    booking_date,
    booking_time,
    persons,
    status,
    notes,
    waitlist_position,
    waitlist_added_at,
    estimated_wait_time_minutes,
    waitlist_status,
    special_requests
  ) VALUES (
    _cafe_id,
    _customer_user_id,
    _customer_name,
    _customer_phone,
    _booking_date,
    _booking_time,
    _persons,
    'pending',
    _notes,
    _waitlist_position,
    NOW(),
    _estimated_wait_time,
    'active',
    _special_requests
  )
  RETURNING id INTO _booking_id;
  
  RETURN _booking_id;
END;
$$;


ALTER FUNCTION "public"."add_to_waitlist"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text", "_special_requests" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."adjust_loyalty_points"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_points" integer, "_note" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    _current_points integer;
    _new_points integer;
BEGIN
    -- Verify caller is cafe owner
    IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN
        RAISE EXCEPTION 'Only cafe owners can adjust loyalty points';
    END IF;

    -- Get current points
    SELECT loyalty_points INTO _current_points
    FROM public.loyalty_memberships
    WHERE cafe_id = _cafe_id AND customer_user_id = _customer_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        -- Create membership if it doesn't exist
        INSERT INTO public.loyalty_memberships (
            cafe_id,
            customer_user_id,
            loyalty_points,
            total_visits,
            last_visit_at,
            created_at
        ) VALUES (
            _cafe_id,
            _customer_user_id,
            GREATEST(0, _points),
            0,
            now(),
            now()
        );
    ELSE
        -- Update existing membership
        _new_points := GREATEST(0, _current_points + _points);
        
        UPDATE public.loyalty_memberships
        SET
            loyalty_points = _new_points,
            last_visit_at = CASE WHEN _points > 0 THEN now() ELSE last_visit_at END
        WHERE cafe_id = _cafe_id AND customer_user_id = _customer_user_id;
    END IF;

    -- Record transaction
    INSERT INTO public.loyalty_transactions (
        cafe_id,
        customer_user_id,
        points,
        type,
        note,
        created_at
    ) VALUES (
        _cafe_id,
        _customer_user_id,
        _points,
        'manual',
        COALESCE(_note, 'Manual adjustment'),
        now()
    );
END;
$$;


ALTER FUNCTION "public"."adjust_loyalty_points"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_points" integer, "_note" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."advance_order_workflow"("_order_id" "uuid", "_next_status" "public"."order_status") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _user uuid := auth.uid(); _o RECORD; _action text;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- PAYMENT GATE: Absolute requirement for completion
  IF _next_status = 'completed' AND _o.payment_status != 'paid' THEN
    RAISE EXCEPTION 'Security Error: Order #% must be paid before it can be marked as completed.', upper(left(_order_id::text, 8));
  END IF;

  _action := CASE _next_status
    WHEN 'accepted' THEN 'accept'
    WHEN 'preparing' THEN 'prepare'
    WHEN 'ready' THEN 'ready'
    WHEN 'served' THEN 'serve'
    WHEN 'completed' THEN 'complete'
    ELSE NULL END;
  IF _action IS NULL THEN RAISE EXCEPTION 'Invalid transition target'; END IF;

  IF NOT public.can_user_act_on(_user, _o.cafe_id, _action) THEN
    RAISE EXCEPTION 'Your role is not allowed for this step right now';
  END IF;

  IF NOT (
    (_o.status = 'placed' AND _next_status = 'accepted') OR
    (_o.status = 'accepted' AND _next_status = 'preparing') OR
    (_o.status = 'preparing' AND _next_status = 'ready') OR
    (_o.status = 'ready' AND _next_status = 'served') OR
    (_o.status = 'served' AND _next_status = 'completed') OR
    (_o.status = 'ready' AND _next_status = 'completed')
  ) THEN RAISE EXCEPTION 'Invalid workflow transition from % to %', _o.status, _next_status; END IF;

  UPDATE public.orders
     SET status = _next_status,
         assigned_staff_id = COALESCE(assigned_staff_id, _user),
         accepted_by = CASE WHEN _next_status = 'accepted' THEN _user ELSE accepted_by END,
         prepared_by = CASE WHEN _next_status = 'ready' THEN _user ELSE prepared_by END,
         served_by   = CASE WHEN _next_status = 'served' THEN _user ELSE served_by END,
         completed_by= CASE WHEN _next_status = 'completed' THEN _user ELSE completed_by END,
         accepted_at = CASE WHEN _next_status = 'accepted' THEN now() ELSE accepted_at END,
         preparing_at= CASE WHEN _next_status = 'preparing' THEN now() ELSE preparing_at END,
         ready_at    = CASE WHEN _next_status = 'ready' THEN now() ELSE ready_at END,
         served_at   = CASE WHEN _next_status = 'served' THEN now() ELSE served_at END,
         completed_at= CASE WHEN _next_status = 'completed' THEN now() ELSE completed_at END,
         updated_at  = now()
   WHERE id = _order_id;

  RETURN jsonb_build_object('id', _order_id, 'status', _next_status);
END $$;


ALTER FUNCTION "public"."advance_order_workflow"("_order_id" "uuid", "_next_status" "public"."order_status") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."approve_redemption"("_redemption_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _cafe uuid;
BEGIN
  SELECT cafe_id INTO _cafe FROM public.reward_redemptions WHERE id = _redemption_id;
  IF _cafe IS NULL THEN RAISE EXCEPTION 'Redemption not found'; END IF;
  IF NOT public.is_cafe_owner(auth.uid(), _cafe) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.reward_redemptions SET status = 'redeemed', redeemed_at = now()
   WHERE id = _redemption_id AND status = 'pending';
END;
$$;


ALTER FUNCTION "public"."approve_redemption"("_redemption_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."approve_redemption_by_code"("_cafe_id" "uuid", "_code" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _rid uuid; _title text; _pts int;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT id, reward_title, points_spent INTO _rid, _title, _pts FROM public.reward_redemptions
   WHERE cafe_id = _cafe_id AND upper(code) = upper(_code) AND status = 'pending' LIMIT 1;
  IF _rid IS NULL THEN RAISE EXCEPTION 'Code is invalid or already used'; END IF;
  UPDATE public.reward_redemptions SET status = 'redeemed', redeemed_at = now() WHERE id = _rid;
  RETURN jsonb_build_object('id', _rid, 'title', _title, 'points_spent', _pts);
END;
$$;


ALTER FUNCTION "public"."approve_redemption_by_code"("_cafe_id" "uuid", "_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_modify_order"("order_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _order_status public.order_status;
  _order_created_at TIMESTAMPTZ;
  _cafe_mod_window INTEGER;
  _minutes_passed INTEGER;
BEGIN
  -- Get order status and creation time
  SELECT status, created_at INTO _order_status, _order_created_at
  FROM public.orders WHERE id = order_id;
  
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  
  -- Orders can only be modified if status is 'placed' (not yet accepted)
  IF _order_status != 'placed' THEN
    RETURN FALSE;
  END IF;
  
  -- Get cafe's modification window
  SELECT COALESCE(order_modification_window_minutes, 5) INTO _cafe_mod_window
  FROM public.cafes c
  JOIN public.orders o ON o.cafe_id = c.id
  WHERE o.id = order_id;
  
  -- Calculate minutes passed since order creation
  _minutes_passed := EXTRACT(EPOCH FROM (NOW() - _order_created_at)) / 60;
  
  -- Check if within modification window
  RETURN _minutes_passed <= _cafe_mod_window;
END;
$$;


ALTER FUNCTION "public"."can_modify_order"("order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_user_act_on"("_user_id" "uuid", "_cafe_id" "uuid", "_action" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _role app_role;
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  IF public.is_cafe_owner(_user_id, _cafe_id) THEN RETURN true; END IF;
  SELECT cs.role INTO _role FROM public.cafe_staff cs
   WHERE cs.user_id = _user_id AND cs.cafe_id = _cafe_id AND cs.status = 'active' LIMIT 1;
  IF _role IS NULL THEN RETURN false; END IF;
  IF _role = 'runner' THEN
    RETURN _action IN ('accept','prepare','ready','set_eta','serve','complete','payment','cancel');
  END IF;
  RETURN false;
END $$;


ALTER FUNCTION "public"."can_user_act_on"("_user_id" "uuid", "_cafe_id" "uuid", "_action" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_work_order_status"("_user_id" "uuid", "_cafe_id" "uuid", "_status" "public"."order_status") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT public.is_cafe_owner(_user_id, _cafe_id)
    OR EXISTS (
      SELECT 1 FROM public.cafe_staff s
      WHERE s.user_id = _user_id
        AND s.cafe_id = _cafe_id
        AND s.status = 'active'
        AND (
          s.role = 'manager'
          OR (s.role = 'cashier' AND _status = 'placed')
          OR (s.role = 'chef' AND _status IN ('accepted','preparing'))
          OR (s.role = 'waiter' AND _status IN ('ready','served'))
        )
    );
$$;


ALTER FUNCTION "public"."can_work_order_status"("_user_id" "uuid", "_cafe_id" "uuid", "_status" "public"."order_status") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_order_by_customer"("_order_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _u uuid := auth.uid();
  _o record;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _o.customer_user_id IS NULL OR _o.customer_user_id != _u THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _o.status NOT IN ('placed', 'accepted') THEN
    RAISE EXCEPTION 'Order cannot be cancelled once it is in preparation or ready';
  END IF;
  UPDATE public.orders SET cancellation_requested = true, updated_at = now() WHERE id = _order_id;
  INSERT INTO public.notifications (cafe_id, kind, title, body, owner_user_id, related_id)
  SELECT _o.cafe_id, 'order_update', 'Cancellation Requested',
    'Customer requested to cancel Order #' || upper(left(_o.id::text, 6)),
    owner_user_id, _o.id
  FROM public.cafes WHERE id = _o.cafe_id;
  RETURN jsonb_build_object('id', _order_id, 'status', _o.status, 'cancellation_requested', true);
END;
$$;


ALTER FUNCTION "public"."cancel_order_by_customer"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_order_by_staff"("_order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _user UUID := auth.uid(); _o RECORD;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (
    public.is_cafe_owner(_user, _o.cafe_id)
    OR public.has_cafe_staff_role(_user, _o.cafe_id, 'runner')
  ) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.orders SET status = 'cancelled' WHERE id = _order_id;
END;
$$;


ALTER FUNCTION "public"."cancel_order_by_staff"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_recent_count integer;
BEGIN
  SELECT COUNT(*) INTO v_recent_count
  FROM public.orders
  WHERE customer_user_id = p_user_id
    AND cafe_id = p_cafe_id
    AND created_at > (now() - interval '1 minute');
    
  RETURN v_recent_count < 5; -- Allow up to 5 orders per minute
END;
$$;


ALTER FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") IS 'Rate limiting for order placement (5 orders per minute per user per cafe)';



CREATE OR REPLACE FUNCTION "public"."check_rate_limit"("_user_id" "uuid", "_cafe_id" "uuid", "_time_window" interval DEFAULT '00:01:00'::interval, "_max_attempts" integer DEFAULT 5) RETURNS boolean
    LANGUAGE "plpgsql" STABLE
    AS $$
DECLARE
  _count integer;
BEGIN
  SELECT COUNT(*) INTO _count
  FROM public.orders
  WHERE customer_user_id = _user_id
    AND cafe_id = _cafe_id
    AND created_at > (now() - _time_window)
    AND status NOT IN ('cancelled');
    
  RETURN _count < _max_attempts;
END;
$$;


ALTER FUNCTION "public"."check_rate_limit"("_user_id" "uuid", "_cafe_id" "uuid", "_time_window" interval, "_max_attempts" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_slot_availability"("_cafe_id" "uuid", "_date" "date", "_time" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
DECLARE _cap integer; _taken integer;
BEGIN
  SELECT slot_capacity INTO _cap FROM public.cafes WHERE id = _cafe_id;
  IF _cap IS NULL THEN _cap := 4; END IF;
  SELECT COALESCE(SUM(persons), 0) INTO _taken FROM public.bookings
    WHERE cafe_id = _cafe_id AND booking_date = _date AND booking_time = _time
    AND status NOT IN ('cancelled','no_show');
  RETURN jsonb_build_object('capacity', _cap * 8, 'taken', _taken, 'remaining', GREATEST(0, _cap * 8 - _taken));
END;
$$;


ALTER FUNCTION "public"."check_slot_availability"("_cafe_id" "uuid", "_date" "date", "_time" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_old_analytics_data"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    deleted_count INTEGER := 0;
BEGIN
    -- Delete old customer feedback (older than 2 years)
    WITH deleted_feedback AS (
        DELETE FROM public.customer_feedback
        WHERE created_at < CURRENT_DATE - INTERVAL '2 years'
        RETURNING id
    )
    SELECT COUNT(*) INTO deleted_count FROM deleted_feedback;
    
    -- Delete old activity logs (older than 1 year)
    DELETE FROM public.activity_logs
    WHERE created_at < CURRENT_DATE - INTERVAL '1 year';
    
    -- Delete old notifications (older than 6 months)
    DELETE FROM public.notifications
    WHERE created_at < CURRENT_DATE - INTERVAL '6 months';
    
    RETURN deleted_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_old_analytics_data"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_old_analytics_data"() IS 'Cleans up old analytics data to maintain performance';



CREATE OR REPLACE FUNCTION "public"."clock_in"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _staff record; _shift_id uuid;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _staff FROM public.cafe_staff WHERE user_id = _u AND status = 'active' LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active staff assignment'; END IF;
  -- if there's already an open shift, return it
  SELECT id INTO _shift_id FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1;
  IF _shift_id IS NOT NULL THEN RETURN jsonb_build_object('id', _shift_id, 'already_open', true); END IF;
  INSERT INTO public.staff_shifts (cafe_id, user_id) VALUES (_staff.cafe_id, _u) RETURNING id INTO _shift_id;
  RETURN jsonb_build_object('id', _shift_id, 'started', true);
END $$;


ALTER FUNCTION "public"."clock_in"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."clock_out"("_notes" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _shift record; _open_break record; _extra int := 0;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _shift FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No open shift'; END IF;
  -- close any open break first
  SELECT * INTO _open_break FROM public.staff_breaks WHERE shift_id = _shift.id AND ended_at IS NULL FOR UPDATE;
  IF FOUND THEN
    UPDATE public.staff_breaks SET ended_at = now() WHERE id = _open_break.id;
    _extra := EXTRACT(EPOCH FROM (now() - _open_break.started_at))::int;
  END IF;
  UPDATE public.staff_shifts
     SET clock_out_at = now(),
         total_break_seconds = total_break_seconds + _extra,
         notes = COALESCE(_notes, notes)
   WHERE id = _shift.id;
  RETURN jsonb_build_object('id', _shift.id, 'closed', true);
END $$;


ALTER FUNCTION "public"."clock_out"("_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."close_cash_drawer"("_cafe_id" "uuid", "_closing_amount" numeric, "_staff_user_id" "uuid" DEFAULT NULL::"uuid", "_notes" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _last_balance NUMERIC(10,2);
  _transaction_id UUID;
BEGIN
  -- Get the last balance
  SELECT new_balance INTO _last_balance
  FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id
  ORDER BY created_at DESC
  LIMIT 1;
  
  IF _last_balance IS NULL THEN
    _last_balance := 0;
  END IF;
  
  INSERT INTO public.cash_drawer_transactions (
    cafe_id,
    staff_user_id,
    transaction_type,
    amount,
    previous_balance,
    new_balance,
    description,
    notes,
    created_by
  ) VALUES (
    _cafe_id,
    _staff_user_id,
    'close',
    _closing_amount,
    _last_balance,
    _closing_amount,
    'Cash drawer closed',
    _notes,
    auth.uid()
  ) RETURNING id INTO _transaction_id;
  
  RETURN _transaction_id;
END;
$$;


ALTER FUNCTION "public"."close_cash_drawer"("_cafe_id" "uuid", "_closing_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."complete_referral"("referral_id" "uuid", "cafe_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_referrer_id UUID;
    v_referred_id UUID;
    v_reward_points INTEGER;
    result JSONB;
BEGIN
    -- Get referral details
    SELECT referrer_id, referred_id, reward_points
    INTO v_referrer_id, v_referred_id, v_reward_points
    FROM public.referrals
    WHERE id = referral_id AND status = 'pending';
    
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'message', 'Referral not found or already processed');
    END IF;
    
    -- Update referral status
    UPDATE public.referrals
    SET 
        status = 'completed',
        completed_at = NOW(),
        reward_awarded_at = NOW(),
        cafe_id = cafe_id
    WHERE id = referral_id;
    
    -- Update referrer's stats
    UPDATE public.profiles
    SET 
        referral_count = COALESCE(referral_count, 0) + 1,
        total_referral_rewards = COALESCE(total_referral_rewards, 0) + COALESCE(v_reward_points, 100)
    WHERE id = v_referrer_id;
    
    -- Award loyalty points to referrer
    INSERT INTO public.loyalty_points (
        customer_id,
        cafe_id,
        points,
        kind,
        source_id,
        expires_at
    ) VALUES (
        v_referrer_id,
        cafe_id,
        COALESCE(v_reward_points, 100),
        'referral',
        referral_id,
        NOW() + INTERVAL '1 year'
    );
    
    -- Award welcome points to referred user
    INSERT INTO public.loyalty_points (
        customer_id,
        cafe_id,
        points,
        kind,
        source_id,
        expires_at
    ) VALUES (
        v_referred_id,
        cafe_id,
        50, -- Welcome bonus
        'referral',
        referral_id,
        NOW() + INTERVAL '1 year'
    );
    
    result := jsonb_build_object(
        'success', true,
        'message', 'Referral completed successfully',
        'referrer_id', v_referrer_id,
        'referred_id', v_referred_id,
        'reward_points', COALESCE(v_reward_points, 100)
    );
    
    RETURN result;
END;
$$;


ALTER FUNCTION "public"."complete_referral"("referral_id" "uuid", "cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _slot_capacity integer;
  _taken integer;
  _remaining integer;
  _booking_id uuid;
  _duplicate_count integer;
BEGIN
  -- Validate inputs
  IF _persons < 1 OR _persons > 50 THEN
    RAISE EXCEPTION 'Invalid party size';
  END IF;
  
  -- Get cafe slot capacity with FOR UPDATE to lock the row
  SELECT slot_capacity INTO _slot_capacity
  FROM public.cafes
  WHERE id = _cafe_id
  FOR UPDATE;
  
  IF _slot_capacity IS NULL THEN
    _slot_capacity := 4; -- default
  END IF;
  
  -- Calculate current bookings for this slot
  -- Use FOR UPDATE to lock existing bookings for this slot
  SELECT COALESCE(SUM(persons), 0) INTO _taken
  FROM public.bookings
  WHERE cafe_id = _cafe_id 
    AND booking_date = _booking_date 
    AND booking_time = _booking_time
    AND status NOT IN ('cancelled', 'no_show')
  FOR UPDATE;
  
  _remaining := GREATEST(0, _slot_capacity * 8 - _taken);
  
  IF _remaining < _persons THEN
    RAISE EXCEPTION 'This time slot is fully booked. Please pick another.';
  END IF;
  
  -- Check for duplicate booking for same customer
  SELECT COUNT(*) INTO _duplicate_count
  FROM public.bookings
  WHERE cafe_id = _cafe_id
    AND booking_date = _booking_date
    AND booking_time = _booking_time
    AND customer_user_id = _customer_user_id
    AND status NOT IN ('cancelled', 'no_show');
    
  IF _duplicate_count > 0 THEN
    RAISE EXCEPTION 'You already have a booking for this slot.';
  END IF;
  
  -- Create the booking
  INSERT INTO public.bookings (
    cafe_id,
    customer_user_id,
    customer_name,
    customer_phone,
    booking_date,
    booking_time,
    persons,
    notes
  ) VALUES (
    _cafe_id,
    _customer_user_id,
    _customer_name,
    _customer_phone,
    _booking_date,
    _booking_time,
    _persons,
    _notes
  )
  RETURNING id INTO _booking_id;
  
  RETURN _booking_id;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Duplicate booking detected.';
  WHEN OTHERS THEN
    RAISE;
END;
$$;


ALTER FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") IS 'Atomically creates a booking with slot availability check and duplicate prevention.
   Uses row-level locking to prevent race conditions.
   Frontend should migrate from bookingService.createBooking() to this function.';



CREATE OR REPLACE FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_booking_id uuid;
  v_existing_count integer;
BEGIN
  -- Check capacity with row-level locking
  SELECT COUNT(*) INTO v_existing_count
  FROM public.bookings
  WHERE cafe_id = p_cafe_id
    AND booking_date = p_booking_date
    AND booking_time = p_booking_time
    AND status IN ('confirmed', 'pending')
  FOR UPDATE;
  
  -- Simple capacity check (max 3 bookings per time slot)
  IF v_existing_count >= 3 THEN
    RAISE EXCEPTION 'Time slot is fully booked';
  END IF;
  
  -- Create the booking
  INSERT INTO public.bookings (
    cafe_id,
    customer_user_id,
    customer_name,
    customer_phone,
    booking_date,
    booking_time,
    persons,
    notes,
    status
  ) VALUES (
    p_cafe_id,
    p_customer_user_id,
    p_customer_name,
    p_customer_phone,
    p_booking_date,
    p_booking_time,
    p_persons,
    p_notes,
    'pending'
  ) RETURNING id INTO v_booking_id;
  
  RETURN v_booking_id;
END;
$$;


ALTER FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text") IS 'Atomic booking creation with row-level locking to prevent race conditions';



CREATE OR REPLACE FUNCTION "public"."create_operational_alert"("_cafe_id" "uuid", "_alert_type" character varying, "_severity" character varying, "_title" character varying, "_description" "text" DEFAULT NULL::"text", "_metadata" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _alert_id UUID;
BEGIN
  INSERT INTO public.operational_alerts (
    cafe_id,
    alert_type,
    severity,
    title,
    description,
    metadata
  ) VALUES (
    _cafe_id,
    _alert_type,
    _severity,
    _title,
    _description,
    _metadata
  ) RETURNING id INTO _alert_id;
  
  RETURN _alert_id;
END;
$$;


ALTER FUNCTION "public"."create_operational_alert"("_cafe_id" "uuid", "_alert_type" character varying, "_severity" character varying, "_title" character varying, "_description" "text", "_metadata" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."debug_owner_analytics"("_cafe_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    _total_orders_in_db INT;
    _orders_for_this_cafe INT;
    _cafe_exists BOOLEAN;
    _owner_matches BOOLEAN;
    _mv_count INT;
BEGIN
    SELECT COUNT(*) INTO _total_orders_in_db FROM public.orders;
    SELECT COUNT(*) INTO _orders_for_this_cafe FROM public.orders WHERE cafe_id = _cafe_id;
    SELECT EXISTS(SELECT 1 FROM public.cafes WHERE id = _cafe_id) INTO _cafe_exists;
    SELECT EXISTS(SELECT 1 FROM public.cafes WHERE id = _cafe_id AND owner_user_id = auth.uid()) INTO _owner_matches;
    SELECT COUNT(*) INTO _mv_count FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id;

    RETURN JSONB_BUILD_OBJECT(
        'auth_uid', auth.uid(),
        'target_cafe_id', _cafe_id,
        'total_orders_in_db', _total_orders_in_db,
        'orders_for_this_cafe', _orders_for_this_cafe,
        'cafe_exists', _cafe_exists,
        'owner_matches', _owner_matches,
        'mv_rows_for_cafe', _mv_count,
        'server_time', now(),
        'server_date', CURRENT_DATE
    );
END;
$$;


ALTER FUNCTION "public"."debug_owner_analytics"("_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."deny_order_cancellation"("_order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE 
  _u uuid := auth.uid(); 
  _o record;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  
  -- Auth check (owner/manager/cashier)
  IF NOT (
    public.is_cafe_owner(_u, _o.cafe_id)
    OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')
    OR public.has_cafe_staff_role(_u, _o.cafe_id, 'cashier')
  ) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  
  UPDATE public.orders SET cancellation_requested = false, updated_at = now() WHERE id = _order_id;
END $$;


ALTER FUNCTION "public"."deny_order_cancellation"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."deny_refund_request"("_order_id" "uuid", "_reason" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE 
  _u uuid := auth.uid(); 
  _o record;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  
  -- Permission check
  IF NOT (
    EXISTS (SELECT 1 FROM public.cafes WHERE id = _o.cafe_id AND owner_user_id = _u)
    OR EXISTS (SELECT 1 FROM public.cafe_staff WHERE cafe_id = _o.cafe_id AND user_id = _u AND role = 'manager' AND status = 'active')
  ) THEN RAISE EXCEPTION 'Unauthorized'; END IF;

  UPDATE public.orders SET 
    refund_workflow_status = 'rejected',
    refund_rejection_reason = _reason,
    refund_requested = false,
    updated_at = now()
  WHERE id = _order_id;
  
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund request REJECTED for order #' || upper(left(_order_id::text, 8)), 'financial');

  RETURN jsonb_build_object('success', true);
END;
$$;


ALTER FUNCTION "public"."deny_refund_request"("_order_id" "uuid", "_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."discover_cafes"() RETURNS TABLE("id" "uuid", "slug" "text", "name" "text", "logo_url" "text", "city" "text", "state" "text", "description" "text", "accept_online_orders" boolean, "accept_reservations" boolean)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT 
    id,
    slug,
    name,
    logo_url,
    city,
    state,
    description,
    accept_online_orders,
    accept_reservations
  FROM public.cafes
  WHERE onboarding_completed = true
  ORDER BY name;
$$;


ALTER FUNCTION "public"."discover_cafes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."end_break"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _br record; _secs int;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT b.* INTO _br FROM public.staff_breaks b
    JOIN public.staff_shifts s ON s.id = b.shift_id
   WHERE b.user_id = _u AND b.ended_at IS NULL AND s.clock_out_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active break'; END IF;
  _secs := EXTRACT(EPOCH FROM (now() - _br.started_at))::int;
  UPDATE public.staff_breaks SET ended_at = now() WHERE id = _br.id;
  UPDATE public.staff_shifts SET total_break_seconds = total_break_seconds + _secs WHERE id = _br.shift_id;
  RETURN jsonb_build_object('id', _br.id, 'seconds', _secs);
END $$;


ALTER FUNCTION "public"."end_break"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."export_analytics_data"("p_cafe_id" "uuid", "p_export_type" "text", "p_start_date" "date" DEFAULT NULL::"date", "p_end_date" "date" DEFAULT NULL::"date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '30 days');
    v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
    result JSONB;
BEGIN
    CASE p_export_type
        WHEN 'orders' THEN
            SELECT jsonb_agg(row_to_json(o))
            INTO result
            FROM (
                SELECT
                    o.id,
                    o.order_number,
                    o.customer_user_id,
                    p.full_name as customer_name,
                    o.total_amount,
                    o.status,
                    o.payment_status,
                    o.created_at,
                    o.updated_at,
                    (
                        SELECT jsonb_agg(jsonb_build_object(
                            'item_name', mi.name,
                            'quantity', oi.quantity,
                            'price', mi.price,
                            'total', oi.quantity * mi.price
                        ))
                        FROM public.order_items oi
                        JOIN public.menu_items mi ON oi.menu_item_id = mi.id
                        WHERE oi.order_id = o.id
                    ) as items
                FROM public.orders o
                LEFT JOIN public.profiles p ON o.customer_user_id = p.id
                WHERE o.cafe_id = p_cafe_id
                AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
                ORDER BY o.created_at DESC
            ) o;
        
        WHEN 'payments' THEN
            SELECT jsonb_agg(row_to_json(p))
            INTO result
            FROM (
                SELECT
                    o.id,
                    o.id as order_id,
                    o.total_amount as amount,
                    o.payment_method,
                    o.payment_status,
                    o.created_at,
                    o.order_number,
                    c.full_name as customer_name
                FROM public.orders o
                LEFT JOIN public.profiles c ON o.customer_user_id = c.id
                WHERE o.cafe_id = p_cafe_id
                AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
                AND o.payment_status IN ('paid', 'pending', 'failed')
                ORDER BY o.created_at DESC
            ) p;
        
        WHEN 'bookings' THEN
            SELECT jsonb_agg(row_to_json(b))
            INTO result
            FROM (
                SELECT
                    b.id,
                    b.customer_user_id,
                    p.full_name as customer_name,
                    b.party_size,
                    b.scheduled_for,
                    b.status,
                    b.created_at,
                    b.checked_in_at,
                    b.checked_out_at
                FROM public.bookings b
                LEFT JOIN public.profiles p ON b.customer_user_id = p.id
                WHERE b.cafe_id = p_cafe_id
                AND b.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
                ORDER BY b.scheduled_for DESC
            ) b;
        
        WHEN 'customers' THEN
            SELECT jsonb_agg(row_to_json(c))
            INTO result
            FROM (
                SELECT
                    p.id,
                    p.full_name,
                    p.email,
                    p.phone,
                    COUNT(DISTINCT o.id) as total_orders,
                    SUM(o.total_amount) as total_spent,
                    MIN(o.created_at) as first_order_date,
                    MAX(o.created_at) as last_order_date
                FROM public.profiles p
                LEFT JOIN public.orders o ON p.id = o.customer_user_id AND o.cafe_id = p_cafe_id
                WHERE EXISTS (
                    SELECT 1 FROM public.orders o2
                    WHERE o2.customer_user_id = p.id AND o2.cafe_id = p_cafe_id
                    AND o2.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
                )
                GROUP BY p.id, p.full_name, p.email, p.phone
                ORDER BY total_spent DESC NULLS LAST
            ) c;
        
        ELSE
            result := jsonb_build_object('error', 'Invalid export type');
    END CASE;
    
    RETURN COALESCE(result, '[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."export_analytics_data"("p_cafe_id" "uuid", "p_export_type" "text", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."finalize_order_refund"("_order_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE 
  _u uuid := auth.uid(); 
  _o record;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  
  IF NOT (
    EXISTS (SELECT 1 FROM public.cafes WHERE id = _o.cafe_id AND owner_user_id = _u)
    OR EXISTS (SELECT 1 FROM public.cafe_staff WHERE cafe_id = _o.cafe_id AND user_id = _u AND role = 'manager' AND status = 'active')
  ) THEN RAISE EXCEPTION 'Permission denied'; END IF;
  
  IF _o.status != 'cancelled' OR _o.payment_status != 'paid' OR _o.refunded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Order not eligible for refund';
  END IF;

  UPDATE public.orders SET 
    refunded_amount = _o.total_amount,
    refunded_at = now(),
    refunded_by = _u,
    refund_requested = false,
    refund_workflow_status = 'refunded',
    updated_at = now()
  WHERE id = _order_id;
  
  -- Loyalty Reversal
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships 
       SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
     WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;
     
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'redeemed', 'Refund reversal for Order #' || upper(left(_o.id::text, 8)), _o.id);
  END IF;
  
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund for order #' || upper(left(_o.id::text, 8)) || ' approved & processed', 'financial');
  
  RETURN jsonb_build_object('success', true);
END;
$$;


ALTER FUNCTION "public"."finalize_order_refund"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_invoice_number"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _seq INT;
BEGIN
  -- Count existing orders for this cafe to get the next sequence number
  SELECT COUNT(*) + 1 INTO _seq
    FROM public.orders
    WHERE cafe_id = NEW.cafe_id;

  NEW.invoice_number := 'INV-' || LPAD(_seq::TEXT, 6, '0');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."generate_invoice_number"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_referral_code"("user_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    code TEXT;
    base_code TEXT;
    suffix INTEGER := 0;
BEGIN
    -- Get user initials or first 3 chars of email
    SELECT SUBSTRING(
        COALESCE(
            (SELECT full_name FROM public.profiles WHERE id = user_id),
            (SELECT email FROM auth.users WHERE id = user_id::text)
        ) FROM 1 FOR 3
    ) INTO base_code;
    
    base_code := UPPER(REGEXP_REPLACE(base_code, '[^A-Za-z]', 'X'));
    
    -- Ensure at least 3 characters
    IF LENGTH(base_code) < 3 THEN
        base_code := 'REF';
    END IF;
    
    -- Try to find unique code
    LOOP
        IF suffix = 0 THEN
            code := base_code;
        ELSE
            code := base_code || suffix::TEXT;
        END IF;
        
        -- Check if code exists
        IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE referral_code = code) THEN
            RETURN code;
        END IF;
        
        suffix := suffix + 1;
        
        -- Safety break
        IF suffix > 999 THEN
            code := base_code || EXTRACT(EPOCH FROM NOW())::INTEGER::TEXT;
            RETURN SUBSTRING(code FROM 1 FOR 10);
        END IF;
    END LOOP;
END;
$$;


ALTER FUNCTION "public"."generate_referral_code"("user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_table_qr_code"("table_id" "uuid", "cafe_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  table_record RECORD;
  qr_url TEXT;
BEGIN
  -- Get table details
  SELECT table_number, table_name INTO table_record
  FROM tables 
  WHERE id = table_id AND cafe_id = generate_table_qr_code.cafe_id;
  
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Table not found or does not belong to cafe';
  END IF;
  
  -- Generate QR code URL (frontend will handle actual QR generation)
  qr_url := format(
    '%s/app/table/%s?cafe=%s&table=%s',
    (SELECT get_site_url()),
    table_id,
    cafe_id,
    table_record.table_number
  );
  
  -- Update table with QR code URL
  UPDATE tables 
  SET qr_code_url = qr_url,
      qr_code_generated_at = NOW()
  WHERE id = table_id;
  
  RETURN qr_url;
END;
$$;


ALTER FUNCTION "public"."generate_table_qr_code"("table_id" "uuid", "cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_available_tables"("_cafe_id" "uuid", "_persons" integer, "_booking_date" "date" DEFAULT NULL::"date", "_booking_time" time without time zone DEFAULT NULL::time without time zone) RETURNS TABLE("table_id" "uuid", "table_number" character varying, "table_name" character varying, "capacity" integer, "status" "public"."table_status", "location_description" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  SELECT 
    t.id,
    t.table_number,
    t.table_name,
    t.capacity,
    t.status,
    t.location_description
  FROM public.tables t
  WHERE t.cafe_id = _cafe_id
    AND t.status IN ('available', 'reserved')
    AND t.capacity >= _persons
    AND (t.current_booking_id IS NULL OR 
         NOT EXISTS (
           SELECT 1 FROM public.bookings b 
           WHERE b.id = t.current_booking_id 
           AND b.booking_date = _booking_date 
           AND b.booking_time::TIME = _booking_time
           AND b.status IN ('confirmed', 'checked_in')
         ))
  ORDER BY t.capacity, t.table_number;
END;
$$;


ALTER FUNCTION "public"."get_available_tables"("_cafe_id" "uuid", "_persons" integer, "_booking_date" "date", "_booking_time" time without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_booking_analytics_dashboard"("_cafe_id" "uuid", "_days_back" integer DEFAULT 30) RETURNS TABLE("total_bookings" bigint, "confirmed_bookings" bigint, "waitlist_bookings" bigint, "no_show_count" bigint, "cancellation_rate" numeric, "average_party_size" numeric, "peak_hour" "text", "most_popular_day" "text", "revenue_from_bookings" numeric, "repeat_customer_rate" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  WITH booking_stats AS (
    SELECT 
      b.*,
      o.total_amount as order_amount,
      LAG(b.customer_user_id) OVER (PARTITION BY b.customer_user_id ORDER BY b.created_at) as prev_booking
    FROM public.bookings b
    LEFT JOIN public.orders o ON o.customer_user_id = b.customer_user_id 
      AND o.cafe_id = b.cafe_id
      AND o.created_at::DATE = b.booking_date
    WHERE b.cafe_id = _cafe_id
      AND b.booking_date >= CURRENT_DATE - (_days_back || ' days')::INTERVAL
  ),
  aggregated AS (
    SELECT
      COUNT(*) as total,
      COUNT(*) FILTER (WHERE status = 'confirmed') as confirmed,
      COUNT(*) FILTER (WHERE waitlist_position IS NOT NULL) as waitlist,
      COUNT(*) FILTER (WHERE status = 'no_show') as no_shows,
      COUNT(*) FILTER (WHERE status = 'cancelled') as cancelled,
      AVG(persons) as avg_party,
      MODE() WITHIN GROUP (ORDER BY EXTRACT(HOUR FROM booking_time::TIME)) as peak_hour_num,
      MODE() WITHIN GROUP (ORDER BY EXTRACT(DOW FROM booking_date)) as peak_day_num,
      SUM(COALESCE(order_amount, 0)) as revenue,
      COUNT(DISTINCT customer_user_id) as unique_customers,
      COUNT(DISTINCT customer_user_id) FILTER (WHERE prev_booking IS NOT NULL) as repeat_customers
    FROM booking_stats
  )
  SELECT
    total::BIGINT,
    confirmed::BIGINT,
    waitlist::BIGINT,
    no_shows::BIGINT,
    (cancelled::NUMERIC / NULLIF(total, 0) * 100) as cancellation_rate,
    avg_party,
    LPAD(peak_hour_num::TEXT, 2, '0') || ':00' as peak_hour,
    CASE peak_day_num
      WHEN 0 THEN 'Sunday'
      WHEN 1 THEN 'Monday'
      WHEN 2 THEN 'Tuesday'
      WHEN 3 THEN 'Wednesday'
      WHEN 4 THEN 'Thursday'
      WHEN 5 THEN 'Friday'
      WHEN 6 THEN 'Saturday'
    END as most_popular_day,
    revenue,
    (repeat_customers::NUMERIC / NULLIF(unique_customers, 0) * 100) as repeat_customer_rate
  FROM aggregated;
END;
$$;


ALTER FUNCTION "public"."get_booking_analytics_dashboard"("_cafe_id" "uuid", "_days_back" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_cafe_feedback_analytics"("p_cafe_id" "uuid", "p_days" integer DEFAULT 30) RETURNS TABLE("total_feedback" integer, "average_rating" numeric, "category_ratings" "jsonb", "rating_distribution" "jsonb", "response_rate" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_total INTEGER;
    v_avg_rating NUMERIC;
    v_response_rate NUMERIC;
BEGIN
    -- Total feedback and average rating
    SELECT 
        COUNT(*),
        AVG(rating::NUMERIC)
    INTO v_total, v_avg_rating
    FROM public.customer_feedback
    WHERE cafe_id = p_cafe_id
    AND created_at >= NOW() - (p_days || ' days')::INTERVAL;
    
    -- Category ratings
    RETURN QUERY
    WITH category_stats AS (
        SELECT 
            category,
            COUNT(*) as count,
            AVG(rating::NUMERIC) as avg_rating
        FROM public.customer_feedback
        WHERE cafe_id = p_cafe_id
        AND created_at >= NOW() - (p_days || ' days')::INTERVAL
        GROUP BY category
    ),
    rating_dist AS (
        SELECT 
            rating,
            COUNT(*) as count
        FROM public.customer_feedback
        WHERE cafe_id = p_cafe_id
        AND created_at >= NOW() - (p_days || ' days')::INTERVAL
        GROUP BY rating
        ORDER BY rating
    ),
    response_stats AS (
        SELECT 
            COUNT(*) as total,
            COUNT(*) FILTER (WHERE responded = true) as responded_count
        FROM public.customer_feedback
        WHERE cafe_id = p_cafe_id
        AND created_at >= NOW() - (p_days || ' days')::INTERVAL
    )
    SELECT 
        COALESCE(v_total, 0)::INTEGER as total_feedback,
        ROUND(COALESCE(v_avg_rating, 0), 2) as average_rating,
        COALESCE(
            jsonb_object_agg(category_stats.category, 
                jsonb_build_object('count', category_stats.count, 'avg_rating', ROUND(category_stats.avg_rating, 2))
            ),
            '{}'::jsonb
        ) as category_ratings,
        COALESCE(
            jsonb_object_agg(rating_dist.rating::TEXT, rating_dist.count),
            '{}'::jsonb
        ) as rating_distribution,
        CASE 
            WHEN rs.total > 0 THEN ROUND((rs.responded_count::NUMERIC / rs.total) * 100, 2)
            ELSE 0
        END as response_rate
    FROM category_stats, rating_dist, response_stats rs
    GROUP BY rs.total, rs.responded_count;
END;
$$;


ALTER FUNCTION "public"."get_cafe_feedback_analytics"("p_cafe_id" "uuid", "p_days" integer) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."cafes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "email" "text",
    "phone" "text",
    "address" "text",
    "city" "text",
    "state" "text",
    "country" "text",
    "logo_url" "text",
    "banner_url" "text",
    "description" "text",
    "currency" "text" DEFAULT 'INR'::"text",
    "timezone" "text" DEFAULT 'Asia/Kolkata'::"text",
    "opening_hours" "jsonb" DEFAULT '{}'::"jsonb",
    "seating_capacity" integer DEFAULT 0,
    "slot_capacity" integer DEFAULT 4 NOT NULL,
    "tax_rate" numeric DEFAULT 0 NOT NULL,
    "points_per_currency" numeric DEFAULT 0.1 NOT NULL,
    "accept_online_orders" boolean DEFAULT false,
    "accept_reservations" boolean DEFAULT false,
    "table_ordering_enabled" boolean DEFAULT false NOT NULL,
    "loyalty_enabled" boolean DEFAULT true,
    "sound_alerts_enabled" boolean DEFAULT true NOT NULL,
    "onboarding_completed" boolean DEFAULT false,
    "owner_user_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "stuck_unaccepted_minutes" integer DEFAULT 2 NOT NULL,
    "stuck_kitchen_minutes" integer DEFAULT 10 NOT NULL,
    "stuck_ready_minutes" integer DEFAULT 5 NOT NULL,
    "eta_presets" integer[] DEFAULT ARRAY[5, 10, 15, 20, 30] NOT NULL,
    "razorpay_mode" "text" DEFAULT 'test'::"text" NOT NULL,
    "allow_payment_simulation" boolean DEFAULT true NOT NULL,
    "kds_pairing_code" "text",
    "kds_pin_hash" "text",
    "kds_pairing_code_set_at" timestamp with time zone,
    "gstin" "text",
    "razorpay_key_id" "text",
    "razorpay_key_secret" "text",
    "order_modification_window_minutes" integer DEFAULT 5,
    "table_management_enabled" boolean DEFAULT false,
    "cash_drawer_enabled" boolean DEFAULT false,
    "operational_alerts_enabled" boolean DEFAULT true,
    "feedback_enabled" boolean DEFAULT true,
    "referral_reward_points" integer DEFAULT 100,
    "auto_response_feedback" boolean DEFAULT false,
    "feedback_thank_you_message" "text" DEFAULT 'Thank you for your feedback! We appreciate your input.'::"text",
    "analytics_enabled" boolean DEFAULT true,
    "export_enabled" boolean DEFAULT true,
    "realtime_metrics_enabled" boolean DEFAULT true,
    "data_retention_days" integer DEFAULT 365,
    "table_qr_codes_enabled" boolean DEFAULT true,
    "split_bill_enabled" boolean DEFAULT true,
    "order_timer_enabled" boolean DEFAULT true,
    "staff_metrics_enabled" boolean DEFAULT true,
    "staff_runner_enabled" boolean DEFAULT true,
    "kds_enabled" boolean DEFAULT true
);


ALTER TABLE "public"."cafes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."cafes"."order_modification_window_minutes" IS 'Minutes after placement during which customers can modify orders';



COMMENT ON COLUMN "public"."cafes"."feedback_enabled" IS 'Whether feedback collection is enabled for this cafe';



COMMENT ON COLUMN "public"."cafes"."referral_reward_points" IS 'Points awarded for successful referrals';



COMMENT ON COLUMN "public"."cafes"."auto_response_feedback" IS 'Whether to automatically send thank you message for feedback';



COMMENT ON COLUMN "public"."cafes"."feedback_thank_you_message" IS 'Default thank you message for feedback submissions';



COMMENT ON COLUMN "public"."cafes"."analytics_enabled" IS 'Whether analytics features are enabled';



COMMENT ON COLUMN "public"."cafes"."export_enabled" IS 'Whether data export is enabled';



COMMENT ON COLUMN "public"."cafes"."realtime_metrics_enabled" IS 'Whether real-time metrics are enabled';



COMMENT ON COLUMN "public"."cafes"."data_retention_days" IS 'Number of days to retain analytics data';



COMMENT ON COLUMN "public"."cafes"."table_qr_codes_enabled" IS 'Enable QR codes for tables';



COMMENT ON COLUMN "public"."cafes"."split_bill_enabled" IS 'Enable split bill functionality';



COMMENT ON COLUMN "public"."cafes"."order_timer_enabled" IS 'Enable order timer tracking';



COMMENT ON COLUMN "public"."cafes"."staff_metrics_enabled" IS 'Enable staff performance metrics';



COMMENT ON COLUMN "public"."cafes"."staff_runner_enabled" IS 'When FALSE, staff runner functionality (staff dashboard, shift management, etc.) is completely disabled for this cafe.';



COMMENT ON COLUMN "public"."cafes"."kds_enabled" IS 'When FALSE, KDS (Kitchen Display System) functionality is completely disabled for this cafe.';



CREATE OR REPLACE VIEW "public"."cafes_public" AS
 SELECT "id",
    "name",
    "slug",
    "description",
    "logo_url",
    "banner_url",
    "address",
    "city",
    "state",
    "country",
    "currency",
    "timezone",
    "opening_hours",
    "seating_capacity",
    "slot_capacity",
    "accept_online_orders",
    "accept_reservations",
    "table_ordering_enabled",
    "loyalty_enabled",
    "sound_alerts_enabled",
    "created_at",
    '***'::"text" AS "sensitive_data_redacted"
   FROM "public"."cafes";


ALTER VIEW "public"."cafes_public" OWNER TO "postgres";


COMMENT ON VIEW "public"."cafes_public" IS 'Public view of cafes with sensitive columns redacted for security';



CREATE OR REPLACE FUNCTION "public"."get_cafe_public"("p_cafe_id" "uuid") RETURNS SETOF "public"."cafes_public"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  SELECT * FROM public.cafes_public WHERE id = p_cafe_id;
$$;


ALTER FUNCTION "public"."get_cafe_public"("p_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_cash_drawer_summary"("_cafe_id" "uuid", "_date" "date" DEFAULT CURRENT_DATE) RETURNS TABLE("opening_balance" numeric, "closing_balance" numeric, "total_sales" numeric, "total_refunds" numeric, "cash_in" numeric, "cash_out" numeric, "expected_balance" numeric, "discrepancy" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _opening_record RECORD;
  _closing_record RECORD;
BEGIN
  -- Get opening transaction
  SELECT amount, new_balance INTO _opening_record
  FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id
    AND transaction_type = 'open'
    AND DATE(created_at) = _date
  ORDER BY created_at ASC
  LIMIT 1;
  
  -- Get closing transaction
  SELECT amount, new_balance INTO _closing_record
  FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id
    AND transaction_type = 'close'
    AND DATE(created_at) = _date
  ORDER BY created_at DESC
  LIMIT 1;
  
  -- Calculate totals
  RETURN QUERY
  SELECT
    COALESCE(_opening_record.new_balance, 0) AS opening_balance,
    COALESCE(_closing_record.new_balance, 0) AS closing_balance,
    COALESCE(SUM(CASE WHEN transaction_type = 'sale' THEN amount ELSE 0 END), 0) AS total_sales,
    COALESCE(SUM(CASE WHEN transaction_type = 'refund' THEN amount ELSE 0 END), 0) AS total_refunds,
    COALESCE(SUM(CASE WHEN transaction_type = 'cash_in' THEN amount ELSE 0 END), 0) AS cash_in,
    COALESCE(SUM(CASE WHEN transaction_type = 'cash_out' THEN amount ELSE 0 END), 0) AS cash_out,
    COALESCE(_opening_record.new_balance, 0) + 
    COALESCE(SUM(CASE WHEN transaction_type IN ('sale', 'cash_in') THEN amount ELSE 0 END), 0) -
    COALESCE(SUM(CASE WHEN transaction_type IN ('refund', 'cash_out') THEN amount ELSE 0 END), 0) AS expected_balance,
    COALESCE(_closing_record.new_balance, 0) - (
      COALESCE(_opening_record.new_balance, 0) + 
      COALESCE(SUM(CASE WHEN transaction_type IN ('sale', 'cash_in') THEN amount ELSE 0 END), 0) -
      COALESCE(SUM(CASE WHEN transaction_type IN ('refund', 'cash_out') THEN amount ELSE 0 END), 0)
    ) AS discrepancy
  FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id
    AND DATE(created_at) = _date
    AND transaction_type IN ('sale', 'refund', 'cash_in', 'cash_out');
END;
$$;


ALTER FUNCTION "public"."get_cash_drawer_summary"("_cafe_id" "uuid", "_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_customer_analytics"("p_cafe_id" "uuid", "p_start_date" "date" DEFAULT NULL::"date", "p_end_date" "date" DEFAULT NULL::"date") RETURNS TABLE("total_customers" bigint, "new_customers" bigint, "returning_customers" bigint, "avg_visit_frequency_days" numeric, "avg_order_value" numeric, "customer_lifetime_value" numeric, "top_customers" "jsonb", "customer_acquisition_channels" "jsonb", "loyalty_engagement_rate" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '90 days');
    v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
BEGIN
    RETURN QUERY
    WITH customer_orders AS (
        SELECT
            o.customer_user_id as customer_id,
            COUNT(DISTINCT o.id) as order_count,
            SUM(o.total_amount) as total_spent,
            MIN(o.created_at) as first_order_date,
            MAX(o.created_at) as last_order_date,
            AVG(o.total_amount) as avg_order_value
        FROM public.orders o
        WHERE o.cafe_id = p_cafe_id
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY o.customer_user_id
    ),
    new_customers AS (
        SELECT
            COUNT(DISTINCT customer_id) as new_customer_count
        FROM customer_orders co
        WHERE co.first_order_date BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
    ),
    returning_customers AS (
        SELECT
            COUNT(DISTINCT customer_id) as returning_customer_count
        FROM customer_orders co
        WHERE co.order_count > 1
    ),
    visit_frequency AS (
        SELECT
            AVG(days_between_visits) as avg_frequency_days
        FROM (
            SELECT
                customer_user_id as customer_id,
                AVG(EXTRACT(EPOCH FROM (created_at - LAG(created_at) OVER (PARTITION BY customer_user_id ORDER BY created_at))) / 86400) as days_between_visits
            FROM public.orders
            WHERE cafe_id = p_cafe_id
            AND created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
            GROUP BY customer_user_id
        ) frequency_calc
    ),
    top_customers AS (
        SELECT
            co.customer_id,
            p.full_name,
            p.email,
            co.order_count,
            co.total_spent,
            co.avg_order_value,
            ROW_NUMBER() OVER (ORDER BY co.total_spent DESC) as rank
        FROM customer_orders co
        JOIN public.profiles p ON co.customer_id = p.id
        ORDER BY co.total_spent DESC
        LIMIT 10
    ),
    acquisition_channels AS (
        SELECT
            o.order_source,
            COUNT(DISTINCT o.customer_user_id) as customer_count,
            COUNT(DISTINCT o.id) as order_count,
            SUM(o.total_amount) as total_revenue
        FROM public.orders o
        WHERE o.cafe_id = p_cafe_id
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY o.order_source
    ),
    loyalty_stats AS (
        SELECT
            COUNT(DISTINCT lp.customer_user_id) as loyalty_members,
            COUNT(DISTINCT o.customer_user_id) as total_customers
        FROM public.loyalty_points lp
        JOIN public.orders o ON lp.customer_user_id = o.customer_user_id AND lp.cafe_id = o.cafe_id
        WHERE lp.cafe_id = p_cafe_id
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
    )
    SELECT
        COUNT(DISTINCT co.customer_id) as total_customers,
        nc.new_customer_count as new_customers,
        rc.returning_customer_count as returning_customers,
        ROUND(vf.avg_frequency_days, 2) as avg_visit_frequency_days,
        ROUND(AVG(co.avg_order_value), 2) as avg_order_value,
        ROUND(AVG(co.total_spent), 2) as customer_lifetime_value,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'customer_id', tc.customer_id,
                    'name', tc.full_name,
                    'email', tc.email,
                    'order_count', tc.order_count,
                    'total_spent', tc.total_spent,
                    'avg_order_value', tc.avg_order_value,
                    'rank', tc.rank
                ) ORDER BY tc.rank
            ),
            '[]'::jsonb
        ) as top_customers,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'channel', ac.order_source,
                    'customer_count', ac.customer_count,
                    'order_count', ac.order_count,
                    'total_revenue', ac.total_revenue,
                    'percentage', CASE
                        WHEN SUM(ac.customer_count) OVER () > 0
                        THEN ROUND((ac.customer_count::NUMERIC / SUM(ac.customer_count) OVER ()) * 100, 2)
                        ELSE 0
                    END
                )
            ),
            '[]'::jsonb
        ) as customer_acquisition_channels,
        CASE
            WHEN ls.total_customers > 0
            THEN ROUND((ls.loyalty_members::NUMERIC / ls.total_customers) * 100, 2)
            ELSE 0
        END as loyalty_engagement_rate
    FROM customer_orders co
    CROSS JOIN new_customers nc
    CROSS JOIN returning_customers rc
    CROSS JOIN visit_frequency vf
    CROSS JOIN top_customers tc
    CROSS JOIN acquisition_channels ac
    CROSS JOIN loyalty_stats ls
    GROUP BY nc.new_customer_count, rc.returning_customer_count, vf.avg_frequency_days, ls.loyalty_members, ls.total_customers;
END;
$$;


ALTER FUNCTION "public"."get_customer_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_customer_favorites"("p_customer_id" "uuid", "p_cafe_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("favorite_id" "uuid", "menu_item_id" "uuid", "item_name" "text", "item_description" "text", "item_price" numeric, "item_image_url" "text", "category" "text", "added_at" timestamp with time zone, "notes" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        cf.id AS favorite_id,
        mi.id AS menu_item_id,
        mi.name AS item_name,
        mi.description AS item_description,
        mi.price AS item_price,
        mi.image_url AS item_image_url,
        mi.category AS category,
        cf.added_at,
        cf.notes
    FROM public.customer_favorites cf
    JOIN public.menu_items mi ON cf.menu_item_id = mi.id
    WHERE cf.customer_id = p_customer_id
    AND (p_cafe_id IS NULL OR cf.cafe_id = p_cafe_id)
    ORDER BY cf.added_at DESC;
END;
$$;


ALTER FUNCTION "public"."get_customer_favorites"("p_customer_id" "uuid", "p_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_financial_analytics"("p_cafe_id" "uuid", "p_start_date" "date" DEFAULT NULL::"date", "p_end_date" "date" DEFAULT NULL::"date") RETURNS TABLE("period_start" "date", "period_end" "date", "total_revenue" bigint, "total_cogs" bigint, "gross_profit" bigint, "gross_margin" numeric, "payment_methods" "jsonb", "daily_revenue_trend" "jsonb", "refund_rate" numeric, "average_daily_revenue" numeric, "revenue_by_category" "jsonb")
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '30 days');
    v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
BEGIN
    RETURN QUERY
    WITH revenue_data AS (
        SELECT
            DATE(o.created_at) as revenue_date,
            SUM(o.total_amount) as daily_revenue,
            o.payment_method,
            COUNT(DISTINCT o.id) as transaction_count
        FROM public.orders o
        WHERE o.cafe_id = p_cafe_id
        AND o.payment_status = 'paid'
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY DATE(o.created_at), o.payment_method
    ),
    cogs_data AS (
        SELECT
            DATE(oi.created_at) as cogs_date,
            SUM(oi.quantity * mi.cost) as daily_cogs
        FROM public.order_items oi
        JOIN public.menu_items mi ON oi.menu_item_id = mi.id
        JOIN public.orders o ON oi.order_id = o.id
        WHERE o.cafe_id = p_cafe_id
        AND oi.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY DATE(oi.created_at)
    ),
    refund_data AS (
        SELECT
            COUNT(*) as refund_count,
            SUM(COALESCE(refunded_amount, 0)) as total_refund_amount
        FROM public.orders o
        WHERE o.cafe_id = p_cafe_id
        AND o.refunded_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
    ),
    category_revenue AS (
        SELECT
            mi.category,
            SUM(oi.quantity * mi.price) as revenue,
            SUM(oi.quantity * mi.cost) as cogs,
            SUM(oi.quantity) as quantity_sold
        FROM public.order_items oi
        JOIN public.menu_items mi ON oi.menu_item_id = mi.id
        JOIN public.orders o ON oi.order_id = o.id
        WHERE o.cafe_id = p_cafe_id
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY mi.category
    ),
    payment_method_summary AS (
        SELECT
            o.payment_method,
            SUM(o.total_amount) as total_amount,
            COUNT(*) as transaction_count
        FROM public.orders o
        WHERE o.cafe_id = p_cafe_id
        AND o.payment_status = 'paid'
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY o.payment_method
    )
    SELECT 
        v_start_date as period_start,
        v_end_date as period_end,
        COALESCE(SUM(rd.daily_revenue), 0) as total_revenue,
        COALESCE(SUM(cd.daily_cogs), 0) as total_cogs,
        COALESCE(SUM(rd.daily_revenue), 0) - COALESCE(SUM(cd.daily_cogs), 0) as gross_profit,
        CASE 
            WHEN COALESCE(SUM(rd.daily_revenue), 0) > 0 
            THEN ROUND(((COALESCE(SUM(rd.daily_revenue), 0) - COALESCE(SUM(cd.daily_cogs), 0))::NUMERIC / COALESCE(SUM(rd.daily_revenue), 0)) * 100, 2)
            ELSE 0
        END as gross_margin,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'method', pms.payment_method,
                    'total_amount', pms.total_amount,
                    'transaction_count', pms.transaction_count,
                    'percentage', CASE 
                        WHEN SUM(rd.daily_revenue) > 0 
                        THEN ROUND((pms.total_amount::NUMERIC / SUM(rd.daily_revenue)) * 100, 2)
                        ELSE 0
                    END
                )
            ),
            '[]'::jsonb
        ) as payment_methods,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'date', rd.revenue_date,
                    'revenue', rd.daily_revenue,
                    'cogs', cd.daily_cogs,
                    'profit', rd.daily_revenue - COALESCE(cd.daily_cogs, 0)
                ) ORDER BY rd.revenue_date
            ),
            '[]'::jsonb
        ) as daily_revenue_trend,
        CASE 
            WHEN COALESCE(SUM(rd.daily_revenue), 0) > 0 
            THEN ROUND((COALESCE(rd.total_refund_amount, 0)::NUMERIC / COALESCE(SUM(rd.daily_revenue), 0)) * 100, 2)
            ELSE 0
        END as refund_rate,
        CASE 
            WHEN COUNT(DISTINCT rd.revenue_date) > 0 
            THEN ROUND(AVG(rd.daily_revenue), 2)
            ELSE 0
        END as average_daily_revenue,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'category', cr.category,
                    'revenue', cr.revenue,
                    'cogs', cr.cogs,
                    'quantity_sold', cr.quantity_sold,
                    'profit', cr.revenue - cr.cogs,
                    'margin', CASE 
                        WHEN cr.revenue > 0 
                        THEN ROUND(((cr.revenue - cr.cogs)::NUMERIC / cr.revenue) * 100, 2)
                        ELSE 0
                    END
                )
            ),
            '[]'::jsonb
        ) as revenue_by_category
    FROM revenue_data rd
    LEFT JOIN cogs_data cd ON rd.revenue_date = cd.cogs_date
    CROSS JOIN refund_data rd
    CROSS JOIN payment_method_summary pms
    CROSS JOIN category_revenue cr
    GROUP BY rd.total_refund_amount, rd.refund_count;
END;
$$;


ALTER FUNCTION "public"."get_financial_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_live_ops_board"("_cafe_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _orders jsonb; _staff jsonb; _cfg RECORD; _today timestamptz := date_trunc('day', now());
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u,_cafe_id) OR public.has_cafe_staff_role(_u,_cafe_id,'manager')) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  SELECT stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes, eta_presets
    INTO _cfg FROM public.cafes WHERE id = _cafe_id;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at), '[]'::jsonb) INTO _orders FROM (
    SELECT o.id, o.customer_name, o.table_no, o.source::text, o.status::text, o.payment_status::text, o.payment_method,
           o.total_amount, o.created_at, o.accepted_at, o.preparing_at, o.ready_at, o.served_at,
           o.wait_eta_minutes, o.eta_updated_at, o.assigned_staff_id, o.cancellation_requested,
           EXTRACT(EPOCH FROM (now() - o.created_at))::int AS age_seconds,
           CASE
             WHEN o.status = 'placed'    AND EXTRACT(EPOCH FROM (now() - o.created_at)) > _cfg.stuck_unaccepted_minutes*60 THEN 'unaccepted'
             WHEN o.status IN ('accepted','preparing') AND EXTRACT(EPOCH FROM (now() - COALESCE(o.accepted_at,o.created_at))) > _cfg.stuck_kitchen_minutes*60 THEN 'kitchen'
             WHEN o.status = 'ready'     AND EXTRACT(EPOCH FROM (now() - o.ready_at)) > _cfg.stuck_ready_minutes*60 THEN 'ready'
             ELSE NULL END AS stuck_reason,
           COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email) AS assignee_name,
           cs.role::text AS assignee_role,
           COALESCE(NULLIF(pcs.full_name,''), pp.full_name, pp.email) AS collector_name
      FROM public.orders o
      LEFT JOIN public.cafe_staff cs ON cs.user_id = o.assigned_staff_id AND cs.cafe_id = o.cafe_id
      LEFT JOIN public.profiles p   ON p.user_id = o.assigned_staff_id
      LEFT JOIN public.cafe_staff pcs ON pcs.user_id = o.paid_collected_by AND pcs.cafe_id = o.cafe_id
      LEFT JOIN public.profiles pp ON pp.user_id = o.paid_collected_by
     WHERE o.cafe_id = _cafe_id
       AND o.payment_method IS NOT NULL -- FORCE: only show orders that have chosen a method
       AND o.status IN ('placed','accepted','preparing','ready','served')
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.on_shift DESC, t.name), '[]'::jsonb) INTO _staff FROM (
    SELECT cs.user_id, cs.role::text AS role,
           COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email, 'Staff') AS name,
           public.is_on_shift(cs.user_id, _cafe_id) AS on_shift,
           EXISTS (
             SELECT 1 FROM public.staff_breaks b
              JOIN public.staff_shifts s ON s.id = b.shift_id
             WHERE b.user_id = cs.user_id AND s.cafe_id = _cafe_id
               AND b.ended_at IS NULL AND s.clock_out_at IS NULL
           ) AS on_break,
           (SELECT clock_in_at FROM public.staff_shifts s
             WHERE s.user_id = cs.user_id AND s.cafe_id = _cafe_id AND s.clock_out_at IS NULL LIMIT 1) AS clock_in_at,
           (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id=_cafe_id
              AND (o.accepted_by=cs.user_id OR o.prepared_by=cs.user_id OR o.served_by=cs.user_id OR o.completed_by=cs.user_id)
              AND o.created_at >= _today)::int AS orders_today,
           COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at)))
              FROM public.orders WHERE cafe_id=_cafe_id AND prepared_by=cs.user_id
                AND ready_at >= _today AND preparing_at IS NOT NULL),0)::int AS avg_prep_seconds_today
      FROM public.cafe_staff cs
      LEFT JOIN public.profiles p ON p.user_id = cs.user_id
     WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;

  RETURN jsonb_build_object(
    'orders', _orders,
    'staff',  _staff,
    'config', jsonb_build_object(
      'stuck_unaccepted_minutes', _cfg.stuck_unaccepted_minutes,
      'stuck_kitchen_minutes',    _cfg.stuck_kitchen_minutes,
      'stuck_ready_minutes',      _cfg.stuck_ready_minutes,
      'eta_presets',              _cfg.eta_presets
    )
  );
END $$;


ALTER FUNCTION "public"."get_live_ops_board"("_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_staff_stats"("_days" integer DEFAULT 7) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _start timestamptz := now() - (_days || ' days')::interval; _out jsonb;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT jsonb_build_object(
    'orders_accepted', COALESCE((SELECT COUNT(*) FROM public.orders WHERE accepted_by = _u AND accepted_at >= _start), 0),
    'orders_prepared', COALESCE((SELECT COUNT(*) FROM public.orders WHERE prepared_by = _u AND ready_at >= _start), 0),
    'orders_served',   COALESCE((SELECT COUNT(*) FROM public.orders WHERE served_by   = _u AND served_at  >= _start), 0),
    'orders_completed',COALESCE((SELECT COUNT(*) FROM public.orders WHERE completed_by= _u AND completed_at>= _start), 0),
    'revenue_touched', COALESCE((SELECT SUM(total_amount) FROM public.orders
                                  WHERE (accepted_by = _u OR prepared_by = _u OR served_by = _u OR completed_by = _u)
                                    AND payment_status = 'paid' AND created_at >= _start), 0),
    'avg_prep_seconds', COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at)))
                                    FROM public.orders WHERE prepared_by = _u AND ready_at >= _start AND preparing_at IS NOT NULL), 0),
    'avg_serve_seconds',COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (served_at - ready_at)))
                                    FROM public.orders WHERE served_by = _u AND served_at >= _start AND ready_at IS NOT NULL), 0),
    'hours_worked',     COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
                                    FROM public.staff_shifts WHERE user_id = _u AND clock_in_at >= _start), 0),
    'open_shift',       (SELECT jsonb_build_object('id', id, 'clock_in_at', clock_in_at)
                           FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1),
    'open_break',       (SELECT jsonb_build_object('id', b.id, 'started_at', b.started_at)
                           FROM public.staff_breaks b JOIN public.staff_shifts s ON s.id = b.shift_id
                          WHERE b.user_id = _u AND b.ended_at IS NULL AND s.clock_out_at IS NULL LIMIT 1)
  ) INTO _out;
  RETURN _out;
END $$;


ALTER FUNCTION "public"."get_my_staff_stats"("_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_operational_analytics"("p_cafe_id" "uuid", "p_start_date" "date" DEFAULT NULL::"date", "p_end_date" "date" DEFAULT NULL::"date") RETURNS TABLE("period_start" "date", "period_end" "date", "total_orders" bigint, "total_revenue" bigint, "avg_order_value" numeric, "avg_preparation_time_minutes" numeric, "order_cancellation_rate" numeric, "popular_items" "jsonb", "peak_hours" "jsonb", "customer_retention_rate" numeric, "table_turnover_rate" numeric, "staff_efficiency" "jsonb")
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '30 days');
    v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
BEGIN
    RETURN QUERY
    WITH order_stats AS (
        SELECT 
            COUNT(*) as order_count,
            SUM(total_amount) as revenue,
            AVG(total_amount) as avg_value,
            AVG(EXTRACT(EPOCH FROM (updated_at - created_at)) / 60) as avg_prep_time,
            COUNT(CASE WHEN status = 'cancelled' THEN 1 END) as cancelled_count
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
    ),
    popular_items AS (
        SELECT 
            mi.name as item_name,
            mi.category,
            COUNT(oi.id) as order_count,
            SUM(oi.quantity) as total_quantity,
            SUM(oi.quantity * mi.price) as total_revenue
        FROM public.order_items oi
        JOIN public.menu_items mi ON oi.menu_item_id = mi.id
        JOIN public.orders o ON oi.order_id = o.id
        WHERE o.cafe_id = p_cafe_id
        AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY mi.id, mi.name, mi.category
        ORDER BY order_count DESC
        LIMIT 10
    ),
    peak_hours AS (
        SELECT 
            EXTRACT(HOUR FROM created_at) as hour_of_day,
            COUNT(*) as order_count
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
        GROUP BY EXTRACT(HOUR FROM created_at)
        ORDER BY order_count DESC
        LIMIT 5
    ),
    customer_stats AS (
        SELECT
            COUNT(DISTINCT customer_user_id) as total_customers,
            COUNT(DISTINCT CASE WHEN order_count > 1 THEN customer_user_id END) as returning_customers
        FROM (
            SELECT
                customer_user_id,
                COUNT(*) as order_count
            FROM public.orders
            WHERE cafe_id = p_cafe_id
            AND created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
            GROUP BY customer_user_id
        ) customer_orders
    ),
    table_stats AS (
        SELECT 
            COUNT(DISTINCT t.id) as total_tables,
            COUNT(DISTINCT CASE WHEN t.status = 'occupied' THEN t.id END) as occupied_tables,
            AVG(EXTRACT(EPOCH FROM (b.checked_out_at - b.checked_in_at)) / 3600) as avg_occupancy_hours
        FROM public.tables t
        LEFT JOIN public.bookings b ON t.current_booking_id = b.id
        WHERE t.cafe_id = p_cafe_id
        AND b.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
    ),
    staff_stats AS (
        SELECT 
            sa.role,
            COUNT(DISTINCT o.id) as orders_handled,
            AVG(EXTRACT(EPOCH FROM (o.updated_at - o.created_at)) / 60) as avg_order_time
        FROM public.cafe_staff sa
        LEFT JOIN public.orders o ON o.cafe_id = sa.cafe_id 
            AND o.created_at BETWEEN v_start_date AND v_end_date + INTERVAL '1 day'
            AND o.status IN ('completed', 'served', 'delivered')
        WHERE sa.cafe_id = p_cafe_id
        GROUP BY sa.role
    )
    SELECT 
        v_start_date as period_start,
        v_end_date as period_end,
        os.order_count as total_orders,
        os.revenue as total_revenue,
        ROUND(os.avg_value, 2) as avg_order_value,
        ROUND(os.avg_prep_time, 2) as avg_preparation_time_minutes,
        CASE 
            WHEN os.order_count > 0 THEN ROUND((os.cancelled_count::NUMERIC / os.order_count) * 100, 2)
            ELSE 0
        END as order_cancellation_rate,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'item_name', pi.item_name,
                    'category', pi.category,
                    'order_count', pi.order_count,
                    'total_quantity', pi.total_quantity,
                    'total_revenue', pi.total_revenue
                )
            ),
            '[]'::jsonb
        ) as popular_items,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'hour', ph.hour_of_day,
                    'order_count', ph.order_count
                )
            ),
            '[]'::jsonb
        ) as peak_hours,
        CASE 
            WHEN cs.total_customers > 0 THEN ROUND((cs.returning_customers::NUMERIC / cs.total_customers) * 100, 2)
            ELSE 0
        END as customer_retention_rate,
        CASE 
            WHEN ts.total_tables > 0 THEN ROUND((ts.occupied_tables::NUMERIC / ts.total_tables) * 100, 2)
            ELSE 0
        END as table_turnover_rate,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'role', ss.role,
                    'orders_handled', ss.orders_handled,
                    'avg_order_time', ROUND(ss.avg_order_time, 2)
                )
            ),
            '[]'::jsonb
        ) as staff_efficiency
    FROM order_stats os
    CROSS JOIN popular_items pi
    CROSS JOIN peak_hours ph
    CROSS JOIN customer_stats cs
    CROSS JOIN table_stats ts
    CROSS JOIN staff_stats ss
    GROUP BY os.order_count, os.revenue, os.avg_value, os.avg_prep_time, os.cancelled_count,
             cs.total_customers, cs.returning_customers, ts.total_tables, ts.occupied_tables;
END;
$$;


ALTER FUNCTION "public"."get_operational_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_order_timer_status"("order_id" "uuid") RETURNS TABLE("elapsed_seconds" integer, "expected_seconds" integer, "is_running" boolean, "is_paused" boolean, "should_alert" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  order_record RECORD;
  elapsed INTEGER;
BEGIN
  SELECT timer_started_at, timer_paused_at, timer_total_seconds, timer_expected_seconds, timer_alert_sent
  INTO order_record
  FROM orders 
  WHERE id = order_id;
  
  elapsed := COALESCE(order_record.timer_total_seconds, 0);
  
  IF order_record.timer_started_at IS NOT NULL AND order_record.timer_paused_at IS NULL THEN
    elapsed := elapsed + EXTRACT(EPOCH FROM (NOW() - order_record.timer_started_at));
  END IF;
  
  RETURN QUERY SELECT
    elapsed,
    order_record.timer_expected_seconds,
    order_record.timer_started_at IS NOT NULL AND order_record.timer_paused_at IS NULL,
    order_record.timer_paused_at IS NOT NULL,
    order_record.timer_expected_seconds IS NOT NULL 
      AND elapsed > order_record.timer_expected_seconds 
      AND NOT order_record.timer_alert_sent;
END;
$$;


ALTER FUNCTION "public"."get_order_timer_status"("order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_owner_analytics"("_cafe_id" "uuid", "_start" "date", "_end" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    _kpis JSONB;
    _series JSONB;
    _top JSONB;
    _staff JSONB;
    _peak JSONB;
    _prep_time NUMERIC;
    _cancel_rate NUMERIC;
    _ltv NUMERIC;
    _growth NUMERIC;
    _dow JSONB;
    _waitlist JSONB;
    _table_turnover NUMERIC;
    _refund_rate NUMERIC;
    _payment_methods JSONB;
    _today DATE := CURRENT_DATE;
    _days_in_period INT;
BEGIN
    IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;

    _days_in_period := GREATEST(1, (_end - _start) + 1);

    -- KPIs: Hybrid (MV for history + Live for today)
    WITH kpi_source AS (
        SELECT 
            SUM(total_orders) AS orders,
            SUM(paid_orders) AS paid,
            SUM(total_orders - paid_orders - cancelled_orders) AS pending,
            SUM(revenue) AS rev,
            SUM(revenue) / NULLIF(SUM(paid_orders), 0) AS ticket
        FROM public.mv_cafe_daily_stats
        WHERE cafe_id = _cafe_id AND stat_date BETWEEN _start AND LEAST(_end, _today - 1)
        UNION ALL
        SELECT 
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled')) AS orders,
            COUNT(*) FILTER (WHERE payment_status = 'paid') AS paid,
            COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')) AS pending,
            COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev,
            COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS ticket
        FROM public.orders
        WHERE cafe_id = _cafe_id AND created_at::date = _today AND _end >= _today
    )
    SELECT JSONB_BUILD_OBJECT(
        'orders',        COALESCE(SUM(orders), 0),
        'paid_orders',   COALESCE(SUM(paid), 0),
        'pending_orders',COALESCE(SUM(pending), 0),
        'revenue',       COALESCE(SUM(rev), 0),
        'avg_ticket',    COALESCE(AVG(ticket), 0),
        'new_customers', (SELECT COUNT(DISTINCT customer_user_id) FROM public.orders
                          WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL
                            AND created_at::date BETWEEN _start AND _end
                            AND customer_user_id NOT IN (
                              SELECT customer_user_id FROM public.orders
                              WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL
                                AND created_at::date < _start
                            ))
    ) INTO _kpis FROM kpi_source;

    -- Revenue & orders series
    SELECT JSONB_AGG(sub.x ORDER BY sub.d) INTO _series
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'date', d::date,
            'orders', COALESCE(
                CASE WHEN d::date = _today THEN (SELECT COUNT(*) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date = _today AND status != 'cancelled')
                     ELSE (SELECT total_orders FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::date)
                END, 0),
            'revenue', COALESCE(
                CASE WHEN d::date = _today THEN (SELECT SUM(total_amount) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date = _today AND payment_status = 'paid')
                     ELSE (SELECT revenue FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::date)
                END, 0)
        ) AS x,
        d::date AS d
        FROM generate_series(_start, _end, INTERVAL '1 day') d
    ) sub;

    -- Staff performance
    SELECT COALESCE(JSONB_AGG(sub.st ORDER BY sub.orders_handled DESC), '[]'::jsonb) INTO _staff
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'role', sa.role,
            'staff_id', sa.user_id,
            'staff_name', COALESCE(p.full_name, 'Staff'),
            'orders_handled', COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')),
            'avg_prep_minutes', COALESCE(ROUND(AVG(
                EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at)) / 60
            ) FILTER (WHERE o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL), 1), 0)
        ) AS st,
        COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')) AS orders_handled
        FROM public.cafe_staff sa
        JOIN public.profiles p ON p.id = sa.user_id
        LEFT JOIN public.orders o ON o.cafe_id = sa.cafe_id
            AND o.created_at::date BETWEEN _start AND _end
            AND o.status IN ('completed','served','ready')
            AND o.assigned_staff_id = sa.user_id
        WHERE sa.cafe_id = _cafe_id AND sa.status = 'active'
        GROUP BY sa.user_id, sa.role, p.full_name
    ) sub;

    -- Peak hours
    SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.h ASC), '[]'::jsonb) INTO _peak
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'slot', CASE WHEN t.h < 12 THEN 'Morning' WHEN t.h < 17 THEN 'Afternoon' WHEN t.h < 21 THEN 'Evening' ELSE 'Late' END,
            'hour', t.h,
            'orders', t.cnt,
            'revenue', COALESCE(t.rev, 0)
        ) AS x,
        t.h AS h
        FROM (
            SELECT EXTRACT(HOUR FROM created_at)::int AS h,
                   COUNT(*) AS cnt,
                   COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
              FROM public.orders
             WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end
               AND status NOT IN ('cancelled')
             GROUP BY 1
        ) t
    ) sub;

    -- Avg prep time
    SELECT COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (ready_at - accepted_at)) / 60), 1), 0)
    INTO _prep_time
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND ready_at IS NOT NULL AND accepted_at IS NOT NULL AND status NOT IN ('cancelled');

    -- Cancellation rate
    SELECT COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'cancelled') / NULLIF(COUNT(*), 0), 2), 0)
    INTO _cancel_rate
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end;

    -- Refund rate
    SELECT COALESCE(COUNT(*) FILTER (WHERE refunded_at IS NOT NULL)::numeric / NULLIF(COUNT(*), 0), 0)
    INTO _refund_rate
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end;

    -- Payment methods
    SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('method', COALESCE(payment_method, 'Unknown'), 'amount_cents', rev * 100) ORDER BY rev DESC), '[]'::jsonb)
    INTO _payment_methods
    FROM (
        SELECT payment_method, SUM(total_amount) as rev
        FROM public.orders
        WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND payment_status = 'paid'
        GROUP BY payment_method
    ) p;

    -- LTV
    SELECT COALESCE(ROUND(AVG(rev), 2), 0)
    INTO _ltv
    FROM (
        SELECT customer_user_id, SUM(total_amount) FILTER (WHERE payment_status = 'paid') AS rev
          FROM public.orders
         WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND customer_user_id IS NOT NULL
         GROUP BY customer_user_id
    ) sub;

    -- Week growth
    SELECT COALESCE(CASE WHEN prev_rev > 0 THEN ROUND(100.0 * (curr_rev - prev_rev) / prev_rev, 1) ELSE 0 END, 0)
    INTO _growth
    FROM (
        SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS curr_rev,
               (SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN (_start - 7) AND (_end - 7)) AS prev_rev
        FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end
    ) sub;

    -- DOW
    SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('day', day_of_week, 'revenue', rev, 'orders', cnt) ORDER BY day_of_week ASC), '[]'::jsonb)
    INTO _dow
    FROM (
        SELECT EXTRACT(DOW FROM created_at)::int AS day_of_week, COUNT(*) AS cnt, COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
          FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND status NOT IN ('cancelled') GROUP BY 1
    ) sub;

    -- Top items
    SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.qty DESC), '[]'::jsonb) INTO _top
    FROM (
        SELECT JSONB_BUILD_OBJECT('name', t.name, 'qty', t.qty, 'revenue', t.rev) AS x,
               t.qty AS qty
        FROM (
            SELECT oi.name, SUM(oi.quantity) AS qty, SUM(oi.quantity * oi.price) AS rev
              FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
             WHERE o.cafe_id = _cafe_id AND o.created_at::date BETWEEN _start AND _end AND o.status NOT IN ('cancelled')
             GROUP BY oi.name ORDER BY qty DESC LIMIT 5
        ) t
    ) sub;

    -- Waitlist
    WITH waitlist_entries AS (
        SELECT created_at, 
               waitlist_promoted_at AS converted_at, 
               CASE WHEN waitlist_status = 'cancelled' THEN updated_at ELSE NULL END AS cancelled_at, 
               EXTRACT(HOUR FROM created_at)::int as h
        FROM public.bookings
        WHERE cafe_id = _cafe_id AND waitlist_status IS NOT NULL AND booking_date BETWEEN _start AND _end
    )
    SELECT JSONB_BUILD_OBJECT(
        'total', COUNT(*),
        'converted', COUNT(*) FILTER (WHERE converted_at IS NOT NULL),
        'conversion_rate', COALESCE(COUNT(*) FILTER (WHERE converted_at IS NOT NULL)::numeric / NULLIF(COUNT(*), 0), 0),
        'no_show_rate', COALESCE(COUNT(*) FILTER (WHERE cancelled_at IS NOT NULL AND converted_at IS NULL)::numeric / NULLIF(COUNT(*), 0), 0),
        'peak_hours', COALESCE((
            SELECT JSONB_AGG(JSONB_BUILD_OBJECT('hour', h, 'count', cnt) ORDER BY cnt DESC)
            FROM (SELECT h, COUNT(*) as cnt FROM waitlist_entries GROUP BY h ORDER BY cnt DESC LIMIT 5) sub
        ), '[]'::jsonb)
    ) INTO _waitlist FROM waitlist_entries;

    -- Table turnover
    SELECT COALESCE(COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::numeric / NULLIF(_days_in_period, 0), 0)
    INTO _table_turnover
    FROM public.bookings
    WHERE cafe_id = _cafe_id AND booking_date BETWEEN _start AND _end AND status IN ('confirmed', 'checked_in', 'completed');

    RETURN JSONB_BUILD_OBJECT(
        'kpis', COALESCE(_kpis, '{"orders":0, "revenue":0, "paid_orders":0, "pending_orders":0, "avg_ticket":0, "new_customers":0}'::jsonb),
        'series', COALESCE(_series, '[]'::jsonb),
        'top_items', COALESCE(_top, '[]'::jsonb),
        'staff_performance', COALESCE(_staff, '[]'::jsonb),
        'peak_hours', COALESCE(_peak, '[]'::jsonb),
        'avg_prep_time_minutes', COALESCE(_prep_time, 0),
        'cancellation_rate', COALESCE(_cancel_rate, 0),
        'customer_ltv', COALESCE(_ltv, 0),
        'week_growth', COALESCE(_growth, 0),
        'dow_pattern', COALESCE(_dow, '[]'::jsonb),
        'waitlist', COALESCE(_waitlist, '{"total":0,"conversion_rate":0,"no_show_rate":0,"peak_hours":[]}'::jsonb),
        'table_turnover_rate', COALESCE(_table_turnover, 0),
        'refund_rate', COALESCE(_refund_rate, 0),
        'revenue_by_payment_method', COALESCE(_payment_methods, '[]'::jsonb)
    );
END;
$$;


ALTER FUNCTION "public"."get_owner_analytics"("_cafe_id" "uuid", "_start" "date", "_end" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_payments_dashboard"("_cafe_id" "uuid", "_start" "date", "_end" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _kpis jsonb; _series jsonb; _by_method jsonb; _pending jsonb; _refunds jsonb;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;

  SELECT jsonb_build_object(
    'gross_revenue', COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
    'refunded',      COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'net_revenue',   COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0)
                   - COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'paid_orders',   COUNT(*) FILTER (WHERE payment_status = 'paid'),
    'pending_orders',COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')),
    'refund_count',  COUNT(*) FILTER (WHERE payment_status = 'refunded'),
    'avg_ticket',    COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0)
  ) INTO _kpis FROM public.orders
  WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end;

  SELECT jsonb_agg(jsonb_build_object('date', d::date, 'revenue', COALESCE(o.rev,0), 'orders', COALESCE(o.cnt,0)) ORDER BY d) INTO _series
  FROM generate_series(_start, _end, interval '1 day') d
  LEFT JOIN (
    SELECT created_at::date AS day,
           COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev,
           COUNT(*) FILTER (WHERE payment_status = 'paid') AS cnt
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end
     GROUP BY 1
  ) o ON o.day = d::date;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('method', COALESCE(payment_method,'unknown'), 'amount', amt, 'count', cnt)), '[]'::jsonb)
    INTO _by_method
  FROM (
    SELECT payment_method, SUM(total_amount) AS amt, COUNT(*) AS cnt
      FROM public.orders
     WHERE cafe_id = _cafe_id AND payment_status = 'paid'
       AND created_at::date BETWEEN _start AND _end
     GROUP BY payment_method
  ) m;

  SELECT COALESCE(jsonb_agg(row_to_json(p)), '[]'::jsonb) INTO _pending FROM (
    SELECT id, customer_name, total_amount, created_at, source::text, table_no
      FROM public.orders
     WHERE cafe_id = _cafe_id AND payment_status = 'pending' AND status NOT IN ('cancelled')
     ORDER BY created_at DESC LIMIT 50
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb) INTO _refunds FROM (
    SELECT id, customer_name, total_amount, refunded_amount, refunded_at, refund_id
      FROM public.orders
     WHERE cafe_id = _cafe_id AND payment_status = 'refunded'
       AND refunded_at::date BETWEEN _start AND _end
     ORDER BY refunded_at DESC LIMIT 50
  ) r;

  RETURN jsonb_build_object('kpis', _kpis, 'series', COALESCE(_series,'[]'::jsonb),
    'by_method', _by_method, 'pending', _pending, 'refunds', _refunds);
END $$;


ALTER FUNCTION "public"."get_payments_dashboard"("_cafe_id" "uuid", "_start" "date", "_end" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_public_cafe_info"("cafe_id" "uuid") RETURNS TABLE("id" "uuid", "slug" "text", "name" "text", "logo_url" "text", "banner_url" "text", "description" "text", "city" "text", "state" "text", "country" "text", "opening_hours" "jsonb", "seating_capacity" integer, "slot_capacity" integer, "tax_rate" numeric, "accept_online_orders" boolean, "accept_reservations" boolean, "table_ordering_enabled" boolean, "loyalty_enabled" boolean)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT 
    id,
    slug,
    name,
    logo_url,
    banner_url,
    description,
    city,
    state,
    country,
    opening_hours,
    seating_capacity,
    slot_capacity,
    tax_rate,
    accept_online_orders,
    accept_reservations,
    table_ordering_enabled,
    loyalty_enabled
  FROM public.cafes
  WHERE id = cafe_id;
$$;


ALTER FUNCTION "public"."get_public_cafe_info"("cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_realtime_metrics"("p_cafe_id" "uuid") RETURNS TABLE("current_hour_orders" bigint, "current_hour_revenue" bigint, "today_orders" bigint, "today_revenue" bigint, "active_tables" bigint, "pending_orders" bigint, "preparing_orders" bigint, "waiting_customers" bigint, "avg_wait_time_minutes" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
    RETURN QUERY
    WITH current_hour AS (
        SELECT
            COUNT(*) as order_count,
            SUM(total_amount) as revenue
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND created_at >= date_trunc('hour', NOW())
    ),
    today_stats AS (
        SELECT
            COUNT(*) as order_count,
            SUM(total_amount) as revenue
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND created_at >= CURRENT_DATE
    ),
    table_stats AS (
        SELECT
            COUNT(*) as active_tables
        FROM public.tables
        WHERE cafe_id = p_cafe_id
        AND status = 'occupied'
    ),
    order_status_stats AS (
        SELECT
            COUNT(CASE WHEN status IN ('placed', 'accepted') THEN 1 END) as pending_orders,
            COUNT(CASE WHEN status = 'preparing' THEN 1 END) as preparing_orders
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND status NOT IN ('completed', 'cancelled', 'delivered')
    ),
    wait_stats AS (
        SELECT
            COUNT(*) as waiting_customers,
            AVG(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60) as avg_wait_time
        FROM public.orders
        WHERE cafe_id = p_cafe_id
        AND status IN ('placed', 'accepted')
    )
    SELECT
        ch.order_count as current_hour_orders,
        ch.revenue as current_hour_revenue,
        ts.order_count as today_orders,
        ts.revenue as today_revenue,
        tbs.active_tables,
        oss.pending_orders,
        oss.preparing_orders,
        ws.waiting_customers,
        ROUND(COALESCE(ws.avg_wait_time, 0), 2) as avg_wait_time_minutes
    FROM current_hour ch
    CROSS JOIN today_stats ts
    CROSS JOIN table_stats tbs
    CROSS JOIN order_status_stats oss
    CROSS JOIN wait_stats ws;
END;
$$;


ALTER FUNCTION "public"."get_realtime_metrics"("p_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_staff_leaderboard"("cafe_id" "uuid", "period_days" integer DEFAULT 7) RETURNS TABLE("staff_id" "uuid", "staff_name" "text", "role" "text", "orders_processed" integer, "average_preparation_time_seconds" numeric, "customer_satisfaction_rating" numeric, "rank" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  RETURN QUERY
  WITH staff_stats AS (
    SELECT 
      p.id as staff_id,
      p.full_name as staff_name,
      p.role,
      COUNT(DISTINCT o.id) as orders_processed,
      ROUND(AVG(EXTRACT(EPOCH FROM (o.updated_at - o.created_at)))) as avg_prep_time,
      ROUND(AVG(f.rating), 2) as satisfaction_rating
    FROM profiles p
    LEFT JOIN order_items oi ON oi.prepared_by = p.id
    LEFT JOIN orders o ON o.id = oi.order_id 
      AND o.cafe_id = get_staff_leaderboard.cafe_id
      AND o.created_at >= NOW() - (period_days || ' days')::INTERVAL
    LEFT JOIN customer_feedback f ON f.order_id = o.id AND f.cafe_id = get_staff_leaderboard.cafe_id
    WHERE p.cafe_id = get_staff_leaderboard.cafe_id
      AND p.role IN ('chef', 'waiter', 'runner', 'cashier')
    GROUP BY p.id, p.full_name, p.role
  )
  SELECT 
    staff_id,
    staff_name,
    role,
    orders_processed,
    avg_prep_time,
    satisfaction_rating,
    ROW_NUMBER() OVER (ORDER BY orders_processed DESC, satisfaction_rating DESC) as rank
  FROM staff_stats
  ORDER BY rank;
END;
$$;


ALTER FUNCTION "public"."get_staff_leaderboard"("cafe_id" "uuid", "period_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_staff_performance"("_cafe_id" "uuid", "_days" integer DEFAULT 7) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _start timestamptz := now() - (_days || ' days')::interval; _rows jsonb;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY (t.orders_accepted + t.orders_prepared + t.orders_served + t.orders_completed) DESC), '[]'::jsonb)
    INTO _rows
  FROM (
    SELECT
      cs.user_id,
      cs.role::text AS role,
      COALESCE(NULLIF(cs.full_name, ''), p.full_name, p.email, 'Staff') AS name,
      COALESCE(cs.email, p.email) AS email,
      cs.status,
      cs.joined_at,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.accepted_by = cs.user_id AND o.accepted_at >= _start) AS orders_accepted,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.prepared_by = cs.user_id AND o.ready_at >= _start) AS orders_prepared,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.served_by   = cs.user_id AND o.served_at  >= _start) AS orders_served,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.completed_by= cs.user_id AND o.completed_at>= _start) AS orders_completed,
      COALESCE((SELECT SUM(total_amount) FROM public.orders o
                  WHERE o.cafe_id = _cafe_id AND o.payment_status = 'paid'
                    AND (o.accepted_by = cs.user_id OR o.prepared_by = cs.user_id OR o.served_by = cs.user_id OR o.completed_by = cs.user_id)
                    AND o.created_at >= _start), 0) AS revenue_touched,
      COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at))) FROM public.orders
                 WHERE cafe_id = _cafe_id AND prepared_by = cs.user_id AND ready_at >= _start AND preparing_at IS NOT NULL), 0)::int AS avg_prep_seconds,
      COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (served_at - ready_at))) FROM public.orders
                 WHERE cafe_id = _cafe_id AND served_by = cs.user_id AND served_at >= _start AND ready_at IS NOT NULL), 0)::int AS avg_serve_seconds,
      COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
                  FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_in_at >= _start), 0)::numeric(10,2) AS hours_worked,
      EXISTS(SELECT 1 FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_out_at IS NULL) AS on_shift
    FROM public.cafe_staff cs
    LEFT JOIN public.profiles p ON p.user_id = cs.user_id
    WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;
  RETURN jsonb_build_object('staff', _rows, 'period_days', _days);
END $$;


ALTER FUNCTION "public"."get_staff_performance"("_cafe_id" "uuid", "_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_staff_shifts"("_cafe_id" "uuid", "_days" integer DEFAULT 14) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _start timestamptz := now() - (_days || ' days')::interval; _rows jsonb;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.clock_in_at DESC), '[]'::jsonb) INTO _rows
  FROM (
    SELECT s.id, s.user_id, s.clock_in_at, s.clock_out_at, s.total_break_seconds,
      COALESCE(NULLIF(cs.full_name, ''), p.full_name, p.email, 'Staff') AS name,
      cs.role::text AS role
    FROM public.staff_shifts s
    LEFT JOIN public.cafe_staff cs ON cs.user_id = s.user_id AND cs.cafe_id = s.cafe_id
    LEFT JOIN public.profiles p ON p.user_id = s.user_id
    WHERE s.cafe_id = _cafe_id AND s.clock_in_at >= _start
  ) t;
  RETURN _rows;
END $$;


ALTER FUNCTION "public"."get_staff_shifts"("_cafe_id" "uuid", "_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_waitlist_analytics"("_cafe_id" "uuid", "_start_date" "date" DEFAULT NULL::"date", "_end_date" "date" DEFAULT NULL::"date") RETURNS TABLE("total_waitlist_bookings" bigint, "average_wait_time_minutes" numeric, "promotion_rate" numeric, "average_party_size" numeric, "peak_waitlist_time" "text", "most_common_party_size" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  WITH waitlist_data AS (
    SELECT 
      b.*,
      CASE WHEN b.waitlist_status = 'promoted' THEN 1 ELSE 0 END as promoted
    FROM public.bookings b
    WHERE b.cafe_id = _cafe_id
      AND b.waitlist_position IS NOT NULL
      AND (_start_date IS NULL OR b.booking_date >= _start_date)
      AND (_end_date IS NULL OR b.booking_date <= _end_date)
  )
  SELECT
    COUNT(*)::BIGINT as total_waitlist_bookings,
    AVG(estimated_wait_time_minutes) as average_wait_time_minutes,
    AVG(promoted::INTEGER) * 100 as promotion_rate,
    AVG(persons) as average_party_size,
    MODE() WITHIN GROUP (ORDER BY booking_time) as peak_waitlist_time,
    MODE() WITHIN GROUP (ORDER BY persons)::INTEGER as most_common_party_size
  FROM waitlist_data;
END;
$$;


ALTER FUNCTION "public"."get_waitlist_analytics"("_cafe_id" "uuid", "_start_date" "date", "_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _role text;
  _is_guest boolean;
BEGIN
  -- Get role from user metadata OR app metadata (Supabase can store in either)
  _role := COALESCE(
    NEW.raw_user_meta_data->>'role',
    NEW.raw_app_meta_data->>'role',
    'customer'
  );

  _is_guest := COALESCE(
    NEW.is_anonymous,
    (NEW.raw_user_meta_data->>'is_anonymous')::boolean,
    (NEW.raw_user_meta_data->>'is_guest')::boolean,
    false
  );

  INSERT INTO public.profiles (user_id, role, full_name, email, phone, birthday, is_guest)
  VALUES (
    NEW.id, _role::public.app_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email,
    NEW.raw_user_meta_data->>'phone',
    NULLIF(NEW.raw_user_meta_data->>'birthday','')::DATE,
    _is_guest
  )
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, _role::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."handle_new_user"() IS 'Updated to always assign customer role for security';



CREATE OR REPLACE FUNCTION "public"."handle_user_claimed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF (OLD.is_anonymous IS TRUE OR OLD.is_anonymous IS NULL)
     AND NEW.is_anonymous IS FALSE
     AND (NEW.email IS NOT NULL OR NEW.phone IS NOT NULL) THEN
    UPDATE public.profiles
       SET is_guest = false,
           claimed_at = COALESCE(claimed_at, now()),
           email = COALESCE(NEW.email, email),
           phone = COALESCE(NEW.phone, phone)
     WHERE user_id = NEW.id;
    PERFORM public.merge_guest_into_user(NEW.id, NEW.email, NEW.phone);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_user_claimed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_cafe_staff_role"("_user_id" "uuid", "_cafe_id" "uuid", "_role" "public"."app_role") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.cafe_staff
    WHERE user_id = _user_id
      AND cafe_id = _cafe_id
      AND role = _role
      AND status = 'active'
  );
$$;


ALTER FUNCTION "public"."has_cafe_staff_role"("_user_id" "uuid", "_cafe_id" "uuid", "_role" "public"."app_role") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$$;


ALTER FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."initiate_refund_request"("_order_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o RECORD;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Order not found'); END IF;
  
  IF _o.customer_user_id != auth.uid() THEN 
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized'); 
  END IF;

  IF _o.status != 'cancelled' OR _o.payment_status != 'paid' OR _o.refunded_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order not eligible');
  END IF;

  UPDATE public.orders
     SET refund_requested = true,
         refund_workflow_status = 'requested',
         updated_at = now()
   WHERE id = _order_id;
     
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Customer requested refund for Order #' || upper(left(_order_id::text, 8)), 'financial');

  RETURN jsonb_build_object('success', true);
END;
$$;


ALTER FUNCTION "public"."initiate_refund_request"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_active_cafe_staff"("_user_id" "uuid", "_cafe_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.cafe_staff
    WHERE user_id = _user_id
      AND cafe_id = _cafe_id
      AND status = 'active'
  );
$$;


ALTER FUNCTION "public"."is_active_cafe_staff"("_user_id" "uuid", "_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_cafe_owner"("_user_id" "uuid", "_cafe_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = _cafe_id AND owner_user_id = _user_id);
$$;


ALTER FUNCTION "public"."is_cafe_owner"("_user_id" "uuid", "_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_on_shift"("_user_id" "uuid", "_cafe_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_shifts s
    WHERE s.user_id = _user_id AND s.cafe_id = _cafe_id AND s.clock_out_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_breaks b
         WHERE b.shift_id = s.id AND b.ended_at IS NULL
      )
  );
$$;


ALTER FUNCTION "public"."is_on_shift"("_user_id" "uuid", "_cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."join_staff_with_code"("_code" "text", "_full_name" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _user UUID := auth.uid(); _invite RECORD; _email text;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _invite FROM public.cafe_staff_codes
   WHERE (upper(code) = upper(trim(_code)) OR token = trim(_code))
     AND active = true
     AND (expires_at IS NULL OR expires_at > now())
     AND (max_uses IS NULL OR used_count < max_uses)
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This staff invite is invalid, expired, or already used'; END IF;
  IF _invite.role NOT IN ('chef','runner') THEN RAISE EXCEPTION 'Invalid staff role'; END IF;

  SELECT email INTO _email FROM auth.users WHERE id = _user;

  INSERT INTO public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  VALUES (_invite.cafe_id, _user, _invite.role, 'active', NULLIF(trim(COALESCE(_full_name, '')), ''), _email)
  ON CONFLICT (cafe_id, user_id) DO UPDATE
    SET role = EXCLUDED.role, status = 'active',
        full_name = COALESCE(EXCLUDED.full_name, public.cafe_staff.full_name),
        email = COALESCE(EXCLUDED.email, public.cafe_staff.email),
        updated_at = now();

  INSERT INTO public.user_roles (user_id, role) VALUES (_user, _invite.role)
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.profiles (user_id, role, full_name, email, cafe_id, is_guest)
  VALUES (_user, _invite.role, NULLIF(trim(COALESCE(_full_name, '')), ''), _email, _invite.cafe_id, false)
  ON CONFLICT (user_id) DO UPDATE
    SET cafe_id = EXCLUDED.cafe_id,
        full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
        email = COALESCE(EXCLUDED.email, public.profiles.email),
        is_guest = false;

  UPDATE public.cafe_staff_codes
     SET used_count = used_count + 1,
         active = CASE WHEN max_uses IS NOT NULL AND used_count + 1 >= max_uses THEN false ELSE active END,
         updated_at = now()
   WHERE id = _invite.id;
  RETURN jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role);
END $$;


ALTER FUNCTION "public"."join_staff_with_code"("_code" "text", "_full_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_act_on_order"("_token" "text", "_order_id" "uuid", "_action" "text", "_eta_minutes" integer DEFAULT NULL::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _dev record; _o record; _next order_status;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices WHERE device_token = _token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid KDS device'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND OR _o.cafe_id <> _dev.cafe_id THEN RAISE EXCEPTION 'Order not found'; END IF;

  UPDATE public.kds_devices SET last_seen_at = now() WHERE id = _dev.id;

  IF _action = 'set_eta' THEN
    IF _eta_minutes IS NULL OR _eta_minutes < 0 OR _eta_minutes > 240 THEN RAISE EXCEPTION 'Invalid ETA'; END IF;
    UPDATE public.orders SET wait_eta_minutes = _eta_minutes, eta_updated_at = now() WHERE id = _order_id;
    RETURN jsonb_build_object('ok', true, 'eta', _eta_minutes);
  END IF;

  _next := CASE _action
    WHEN 'prepare' THEN 'preparing'::order_status
    WHEN 'ready'   THEN 'ready'::order_status
    ELSE NULL END;
  IF _next IS NULL THEN RAISE EXCEPTION 'Invalid action'; END IF;

  IF NOT (
    (_o.status = 'accepted'  AND _next = 'preparing') OR
    (_o.status = 'preparing' AND _next = 'ready')
  ) THEN RAISE EXCEPTION 'Invalid transition'; END IF;

  UPDATE public.orders SET
    status = _next,
    preparing_at = CASE WHEN _next = 'preparing' THEN now() ELSE preparing_at END,
    ready_at = CASE WHEN _next = 'ready' THEN now() ELSE ready_at END
  WHERE id = _order_id;
  RETURN jsonb_build_object('ok', true, 'status', _next);
END $$;


ALTER FUNCTION "public"."kds_act_on_order"("_token" "text", "_order_id" "uuid", "_action" "text", "_eta_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_get_orders"("_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _dev record; _orders jsonb; _cafe record;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices WHERE device_token = _token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid KDS device'; END IF;
  SELECT id, name, currency, eta_presets INTO _cafe FROM public.cafes WHERE id = _dev.cafe_id;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at), '[]'::jsonb) INTO _orders FROM (
    SELECT o.id, o.customer_name, o.table_no, o.source::text, o.status::text, o.payment_status::text,
      o.total_amount, o.notes, o.created_at, o.accepted_at, o.preparing_at, o.ready_at,
      o.wait_eta_minutes, o.eta_updated_at,
      (SELECT jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'price', oi.price))
         FROM public.order_items oi WHERE oi.order_id = o.id) AS items
    FROM public.orders o
    WHERE o.cafe_id = _dev.cafe_id
      AND o.status IN ('accepted','preparing','ready')
    ORDER BY o.created_at
  ) t;

  RETURN jsonb_build_object(
    'cafe', jsonb_build_object('id', _cafe.id, 'name', _cafe.name, 'currency', _cafe.currency, 'eta_presets', _cafe.eta_presets),
    'orders', _orders,
    'device', jsonb_build_object('id', _dev.id, 'label', _dev.label)
  );
END $$;


ALTER FUNCTION "public"."kds_get_orders"("_token" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_pair_device"("_cafe_id" "uuid", "_code" "text", "_pin" "text", "_label" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _cafe record; _token text; _device_id uuid;
BEGIN
  SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes WHERE id = _cafe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cafe not found'; END IF;
  IF _cafe.kds_pairing_code IS NULL AND _cafe.kds_pin_hash IS NULL THEN
    RAISE EXCEPTION 'KDS not configured for this cafe yet';
  END IF;

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    IF upper(trim(_code)) <> upper(_cafe.kds_pairing_code) THEN
      RAISE EXCEPTION 'Invalid pairing code';
    END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _cafe.kds_pin_hash IS NULL OR encode(digest(trim(_pin), 'sha256'), 'hex') <> _cafe.kds_pin_hash THEN
      RAISE EXCEPTION 'Invalid PIN';
    END IF;
  ELSE
    RAISE EXCEPTION 'Provide a pairing code or PIN';
  END IF;

  _token := encode(gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at)
  VALUES (_cafe_id, _token, NULLIF(trim(_label),''), now())
  RETURNING id INTO _device_id;

  -- One-time pairing code is consumed after first successful use
  UPDATE public.cafes SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL WHERE id = _cafe_id;

  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;


ALTER FUNCTION "public"."kds_pair_device"("_cafe_id" "uuid", "_code" "text", "_pin" "text", "_label" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_pair_device_v2"("_code" "text" DEFAULT NULL::"text", "_pin" "text" DEFAULT NULL::"text", "_slug" "text" DEFAULT NULL::"text", "_label" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  _cafe record;
  _token text;
  _device_id uuid;
  _expected_hash text;
BEGIN
  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    SELECT id, kds_pairing_code, kds_pin_hash
      INTO _cafe
      FROM public.cafes
     WHERE kds_pairing_code IS NOT NULL
       AND upper(kds_pairing_code) = upper(trim(_code))
     LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid pairing code'; END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _slug IS NULL OR length(trim(_slug)) = 0 THEN
      RAISE EXCEPTION 'Cafe shortcode required when pairing with PIN';
    END IF;
    SELECT id, kds_pairing_code, kds_pin_hash
      INTO _cafe
      FROM public.cafes
     WHERE slug = lower(trim(_slug))
     LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cafe not found'; END IF;
    IF _cafe.kds_pin_hash IS NULL THEN RAISE EXCEPTION 'KDS PIN not configured for this cafe'; END IF;
    _expected_hash := encode(extensions.digest(_cafe.id::text || ':' || trim(_pin), 'sha256'), 'hex');
    IF _expected_hash <> _cafe.kds_pin_hash THEN
      RAISE EXCEPTION 'Invalid PIN';
    END IF;
  ELSE
    RAISE EXCEPTION 'Provide a pairing code or PIN';
  END IF;

  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at)
  VALUES (_cafe.id, _token, NULLIF(trim(_label),''), now())
  RETURNING id INTO _device_id;

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    UPDATE public.cafes
       SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL
     WHERE id = _cafe.id;
  END IF;

  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;


ALTER FUNCTION "public"."kds_pair_device_v2"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_pair_device_v3"("_code" "text" DEFAULT NULL::"text", "_pin" "text" DEFAULT NULL::"text", "_slug" "text" DEFAULT NULL::"text", "_label" "text" DEFAULT NULL::"text", "_identifier" "text" DEFAULT 'unknown'::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  _cafe record;
  _token text;
  _device_id uuid;
  _expected_hash text;
  _recent_attempts integer;
BEGIN
  -- Rate limiting: Max 5 attempts per 15 minutes per identifier
  SELECT COUNT(*) INTO _recent_attempts
  FROM public.kds_pairing_attempts
  WHERE identifier = _identifier
    AND attempted_at > (now() - interval '15 minutes')
    AND success = false;

  IF _recent_attempts >= 5 THEN
    RAISE EXCEPTION 'Too many pairing attempts. Please wait 15 minutes.';
  END IF;

  -- Verify Code or PIN
  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    SELECT id, kds_pairing_code, kds_pin_hash
      INTO _cafe
      FROM public.cafes
     WHERE kds_pairing_code IS NOT NULL
       AND upper(kds_pairing_code) = upper(trim(_code))
     LIMIT 1;
    
    IF NOT FOUND THEN 
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Invalid pairing code'; 
    END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _slug IS NULL OR length(trim(_slug)) = 0 THEN
      RAISE EXCEPTION 'Cafe shortcode required when pairing with PIN';
    END IF;
    
    SELECT id, kds_pairing_code, kds_pin_hash
      INTO _cafe
      FROM public.cafes
     WHERE slug = lower(trim(_slug))
     LIMIT 1;
     
    IF NOT FOUND THEN 
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Cafe not found'; 
    END IF;
    
    IF _cafe.kds_pin_hash IS NULL THEN RAISE EXCEPTION 'KDS PIN not configured for this cafe'; END IF;
    
    _expected_hash := encode(extensions.digest(_cafe.id::text || ':' || trim(_pin), 'sha256'), 'hex');
    IF _expected_hash <> _cafe.kds_pin_hash THEN
      INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, false);
      RAISE EXCEPTION 'Invalid PIN';
    END IF;
  ELSE
    RAISE EXCEPTION 'Provide a pairing code or PIN';
  END IF;

  -- Success: Create device token
  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at)
  VALUES (_cafe.id, _token, NULLIF(trim(_label),''), now())
  RETURNING id INTO _device_id;

  -- Record success
  INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, true);

  -- Consume one-time code
  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    UPDATE public.cafes
       SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL
     WHERE id = _cafe.id;
  END IF;

  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;


ALTER FUNCTION "public"."kds_pair_device_v3"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text", "_identifier" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kds_set_credentials"("_cafe_id" "uuid", "_new_code" "text", "_new_pin" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.cafes
     SET kds_pairing_code = NULLIF(trim(_new_code),''),
         kds_pin_hash = CASE WHEN _new_pin IS NULL OR length(trim(_new_pin)) = 0
                             THEN kds_pin_hash
                             ELSE encode(extensions.digest(_cafe_id::text || ':' || trim(_new_pin), 'sha256'), 'hex') END,
         kds_pairing_code_set_at = CASE WHEN NULLIF(trim(_new_code),'') IS NULL THEN kds_pairing_code_set_at ELSE now() END
   WHERE id = _cafe_id;
  RETURN jsonb_build_object('ok', true);
END $$;


ALTER FUNCTION "public"."kds_set_credentials"("_cafe_id" "uuid", "_new_code" "text", "_new_pin" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."log_security_event"("p_event_type" "text", "p_details" "jsonb" DEFAULT NULL::"jsonb", "p_ip_address" "inet" DEFAULT NULL::"inet", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  INSERT INTO public.security_audit_log (
    event_type,
    user_id,
    cafe_id,
    details,
    ip_address,
    user_agent
  ) VALUES (
    p_event_type,
    auth.uid(),
    NULL, -- Could be extracted from context if available
    p_details,
    p_ip_address,
    p_user_agent
  );
END;
$$;


ALTER FUNCTION "public"."log_security_event"("p_event_type" "text", "p_details" "jsonb", "p_ip_address" "inet", "p_user_agent" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."manager_reassign_order"("_order_id" "uuid", "_new_assignee" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id)
       OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Only manager or owner can reassign';
  END IF;
  IF _new_assignee IS NOT NULL AND NOT public.is_active_cafe_staff(_new_assignee, _o.cafe_id) THEN
    RAISE EXCEPTION 'Assignee is not active staff at this cafe';
  END IF;
  UPDATE public.orders SET assigned_staff_id = _new_assignee WHERE id = _order_id;
  RETURN jsonb_build_object('id', _order_id, 'assigned_to', _new_assignee);
END $$;


ALTER FUNCTION "public"."manager_reassign_order"("_order_id" "uuid", "_new_assignee" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_order_paid"("_order_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    _o RECORD;
    _u UUID := auth.uid();
BEGIN
    SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

    IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')) THEN
        RAISE EXCEPTION 'Not authorised';
    END IF;

    IF _o.payment_status = 'paid' THEN
        RETURN JSONB_BUILD_OBJECT('id', _o.id, 'already_paid', true);
    END IF;

    -- Mark paid + auto-accept
    UPDATE public.orders SET
        payment_status   = 'paid',
        paid_at          = now(),
        paid_collected_by = _u,
        payment_method   = COALESCE(payment_method, 'cash'),
        status           = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
        accepted_at      = COALESCE(accepted_at, now()),
        accepted_by      = COALESCE(accepted_by, _u)
    WHERE id = _order_id;

    -- Loyalty points
    IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
        INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
        VALUES (_o.cafe_id, _o.customer_user_id::uuid, _o.earned_points, 0, now())
        ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
            loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
            last_visit_at  = now();

        INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
        VALUES (_o.cafe_id, _o.customer_user_id::uuid, _o.earned_points, 'earned',
                'Order #' || SUBSTR(_o.id::text, 1, 8), _o.id);
    END IF;

    -- Visit counting: one per paid order (no customer_visits dependency)
    IF _o.customer_user_id IS NOT NULL THEN
        UPDATE public.loyalty_memberships
        SET total_visits = total_visits + 1, last_visit_at = now()
        WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id::uuid;
    END IF;

    RETURN JSONB_BUILD_OBJECT('id', _o.id, 'paid', true, 'awarded_points', _o.earned_points);
END;
$$;


ALTER FUNCTION "public"."mark_order_paid"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_guest_into_user"("_new_user_id" "uuid", "_email" "text", "_phone" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _guest RECORD; _moved INT := 0;
BEGIN
  IF _new_user_id IS NULL THEN RETURN 0; END IF;
  FOR _guest IN
    SELECT user_id FROM public.profiles
    WHERE is_guest = true
      AND user_id <> _new_user_id
      AND ((_email IS NOT NULL AND email = _email)
        OR (_phone IS NOT NULL AND phone = _phone))
  LOOP
    UPDATE public.orders               SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.bookings             SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.loyalty_transactions SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.reward_redemptions   SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;

    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    SELECT cafe_id, _new_user_id, loyalty_points, total_visits, last_visit_at
      FROM public.loyalty_memberships WHERE customer_user_id = _guest.user_id
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE
      SET loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
          total_visits   = public.loyalty_memberships.total_visits   + EXCLUDED.total_visits,
          last_visit_at  = GREATEST(COALESCE(public.loyalty_memberships.last_visit_at, EXCLUDED.last_visit_at), EXCLUDED.last_visit_at);
    DELETE FROM public.loyalty_memberships WHERE customer_user_id = _guest.user_id;

    DELETE FROM public.profiles WHERE user_id = _guest.user_id;
    _moved := _moved + 1;
  END LOOP;
  RETURN _moved;
END;
$$;


ALTER FUNCTION "public"."merge_guest_into_user"("_new_user_id" "uuid", "_email" "text", "_phone" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."modify_order"("order_id" "uuid", "new_items" "jsonb", "modification_reason" "text" DEFAULT NULL::"text", "modified_by_user_id" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _cafe_id UUID;
  _customer_user_id UUID;
  _customer_name TEXT;
  _customer_phone TEXT;
  _table_no TEXT;
  _notes TEXT;
  _new_order_id UUID;
BEGIN
  -- Check if order can be modified
  IF NOT public.can_modify_order(order_id) THEN
    RAISE EXCEPTION 'Order cannot be modified. It may have already been accepted or the modification window has expired.';
  END IF;
  
  -- Get order details
  SELECT cafe_id, customer_user_id, customer_name, customer_phone, table_no, notes
  INTO _cafe_id, _customer_user_id, _customer_name, _customer_phone, _table_no, _notes
  FROM public.orders WHERE id = order_id;
  
  -- Create new order with same details
  INSERT INTO public.orders (
    cafe_id,
    customer_user_id,
    customer_name,
    customer_phone,
    status,
    payment_status,
    source,
    table_no,
    subtotal,
    tax_amount,
    total_amount,
    notes,
    original_order_id,
    modification_reason,
    modified_by
  )
  SELECT 
    cafe_id,
    customer_user_id,
    customer_name,
    customer_phone,
    'placed', -- Reset to placed
    'pending', -- Reset payment status
    source,
    table_no,
    0, -- Will be calculated from items
    0, -- Will be calculated from items
    0, -- Will be calculated from items
    notes,
    order_id, -- Reference to original order
    modification_reason,
    modified_by_user_id
  FROM public.orders WHERE id = order_id
  RETURNING id INTO _new_order_id;
  
  -- Mark original order as cancelled due to modification
  UPDATE public.orders 
  SET status = 'cancelled',
      notes = COALESCE(notes || ' ', '') || 'Cancelled due to modification. Replaced by order ' || _new_order_id
  WHERE id = order_id;
  
  -- TODO: Insert new order items from new_items JSONB
  -- This would require parsing the JSONB and inserting into order_items
  
  RETURN _new_order_id;
END;
$$;


ALTER FUNCTION "public"."modify_order"("order_id" "uuid", "new_items" "jsonb", "modification_reason" "text", "modified_by_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_owner_new_booking"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _owner UUID;
BEGIN
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'new_booking',
    'New booking from ' || NEW.customer_name,
    NEW.booking_date::TEXT || ' at ' || NEW.booking_time || ' · ' || NEW.persons::TEXT || ' people',
    NEW.id);
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (NEW.cafe_id, 'New booking from ' || NEW.customer_name, 'booking');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_owner_new_booking"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_owner_new_order"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _owner UUID; _is_first BOOLEAN;
BEGIN
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'new_order',
    'New order from ' || NEW.customer_name,
    'Total: ' || NEW.total_amount::TEXT, NEW.id);
  IF NEW.customer_user_id IS NOT NULL THEN
    SELECT COUNT(*) = 1 INTO _is_first FROM public.orders
    WHERE cafe_id = NEW.cafe_id AND customer_user_id = NEW.customer_user_id;
    IF _is_first THEN
      INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
      VALUES (_owner, NEW.cafe_id, 'new_customer', 'New customer joined',
        NEW.customer_name || ' placed their first order', NEW.customer_user_id);
    END IF;
  END IF;
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (NEW.cafe_id, 'New order from ' || NEW.customer_name, 'order');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_owner_new_order"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_owner_reward_redeemed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _owner UUID;
BEGIN
  IF NEW.type <> 'redeemed' THEN RETURN NEW; END IF;
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'reward_redeemed', 'Reward redeemed',
    ABS(NEW.points)::TEXT || ' points redeemed', NEW.id);
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_owner_reward_redeemed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."open_cash_drawer"("_cafe_id" "uuid", "_opening_amount" numeric, "_staff_user_id" "uuid" DEFAULT NULL::"uuid", "_notes" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _transaction_id UUID;
BEGIN
  INSERT INTO public.cash_drawer_transactions (
    cafe_id,
    staff_user_id,
    transaction_type,
    amount,
    previous_balance,
    new_balance,
    description,
    notes,
    created_by
  ) VALUES (
    _cafe_id,
    _staff_user_id,
    'open',
    _opening_amount,
    0,
    _opening_amount,
    'Cash drawer opened',
    _notes,
    auth.uid()
  ) RETURNING id INTO _transaction_id;
  
  RETURN _transaction_id;
END;
$$;


ALTER FUNCTION "public"."open_cash_drawer"("_cafe_id" "uuid", "_opening_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."owns_order"("_user_id" "uuid", "_order_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = _order_id
      AND (o.customer_user_id = _user_id OR public.is_cafe_owner(_user_id, o.cafe_id))
  );
$$;


ALTER FUNCTION "public"."owns_order"("_user_id" "uuid", "_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pause_order_timer"("order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  started_at TIMESTAMPTZ;
  current_total INTEGER;
BEGIN
  SELECT timer_started_at, timer_total_seconds INTO started_at, current_total
  FROM orders 
  WHERE id = order_id;
  
  IF started_at IS NOT NULL THEN
    -- Calculate elapsed seconds since start
    UPDATE orders 
    SET timer_paused_at = NOW(),
        timer_total_seconds = COALESCE(current_total, 0) + EXTRACT(EPOCH FROM (NOW() - started_at))
    WHERE id = order_id;
  END IF;
END;
$$;


ALTER FUNCTION "public"."pause_order_timer"("order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text" DEFAULT 'cash'::"text", "p_table_no" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id uuid;
  v_order_id uuid;
  v_allowed boolean;
  v_item jsonb;
  v_db_price numeric;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT public.check_order_rate_limit(v_user_id, p_cafe_id) INTO v_allowed;
  IF NOT v_allowed THEN RAISE EXCEPTION 'Rate limit exceeded'; END IF;

  -- Validate: reject negative quantities or obviously wrong prices
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item->>'quantity')::numeric <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity: must be positive';
    END IF;
  END LOOP;

  INSERT INTO public.orders (cafe_id, customer_user_id, status, payment_method, table_no, notes, payment_status)
  VALUES (p_cafe_id, v_user_id, 'placed', p_payment_method, p_table_no, p_notes, 'pending')
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (order_id, menu_item_id, quantity, special_instructions, price_at_time)
  SELECT
    v_order_id,
    (v_item->>'menu_item_id')::uuid,
    (v_item->>'quantity')::int,
    NULLIF(trim(v_item->>'notes'), ''),
    -- Fetch price from DB to prevent client-side price manipulation
    COALESCE(
      (SELECT price FROM public.menu_items WHERE id = (v_item->>'menu_item_id')::uuid AND cafe_id = p_cafe_id),
      0
    )
  FROM jsonb_array_elements(p_items) AS v_item;

  RETURN v_order_id;
END;
$$;


ALTER FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text", "p_table_no" "text", "p_notes" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text", "p_table_no" "text", "p_notes" "text") IS 'Updated with rate limiting and security checks';



CREATE OR REPLACE FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN public.place_order_and_update_loyalty(
        _cafe_id, _customer_user_id, _customer_name, _customer_phone,
        _notes, _source, _table_no, _items, NULL
    );
END;
$$;


ALTER FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "public"."order_source", "_table_no" "text", "_items" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _order_id uuid; _subtotal numeric := 0; _tax_rate numeric := 0;
  _tax_amount numeric := 0; _total numeric := 0; _accept_online boolean;
  _ppc numeric := 0; _earned integer := 0; _line jsonb; _item record; _qty integer;
  _recent_order_count integer;
BEGIN
  -- RATE LIMITING: Check if user has placed too many orders recently
  -- Limit: 5 orders per minute per user per cafe
  SELECT COUNT(*) INTO _recent_order_count
  FROM public.orders
  WHERE customer_user_id = _customer_user_id
    AND cafe_id = _cafe_id
    AND created_at > (now() - interval '1 minute')
    AND status NOT IN ('cancelled');
    
  IF _recent_order_count >= 5 THEN
    RAISE EXCEPTION 'Rate limit exceeded. Please wait a moment before placing another order.';
  END IF;
  
  -- Original authorization check
  IF auth.uid() IS NULL OR auth.uid() <> _customer_user_id THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF jsonb_array_length(_items) = 0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;

  SELECT tax_rate, accept_online_orders, points_per_currency
    INTO _tax_rate, _accept_online, _ppc FROM public.cafes WHERE id = _cafe_id;
  IF _tax_rate IS NULL THEN RAISE EXCEPTION 'Cafe not found'; END IF;
  IF _accept_online = false AND _source <> 'table' THEN RAISE EXCEPTION 'This cafe is not accepting online orders right now'; END IF;

  CREATE TEMP TABLE _resolved_items (menu_item_id uuid, name text, price numeric, quantity integer) ON COMMIT DROP;

  FOR _line IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _qty := COALESCE((_line->>'quantity')::int, 0);
    IF _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    SELECT id, name, price, available, cafe_id INTO _item FROM public.menu_items WHERE id = (_line->>'menu_item_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'An item is no longer on the menu'; END IF;
    IF _item.cafe_id <> _cafe_id THEN RAISE EXCEPTION 'Item does not belong to this cafe'; END IF;
    IF _item.available = false THEN RAISE EXCEPTION '"%" is currently unavailable', _item.name; END IF;
    INSERT INTO _resolved_items VALUES (_item.id, _item.name, _item.price, _qty);
    _subtotal := _subtotal + (_item.price * _qty);
  END LOOP;

  _tax_amount := round((_subtotal * (_tax_rate / 100.0))::numeric, 2);
  _total := _subtotal + _tax_amount;
  _earned := floor(_subtotal * COALESCE(_ppc, 0))::int;

  INSERT INTO public.orders (cafe_id, customer_user_id, customer_name, customer_phone,
    notes, source, table_no, subtotal, tax_amount, total_amount, earned_points, status, payment_status)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes,
    COALESCE(_source,'app'), _table_no, _subtotal, _tax_amount, _total, _earned, 'placed', 'pending')
  RETURNING id INTO _order_id;

  INSERT INTO public.order_items (order_id, menu_item_id, name, price, quantity)
  SELECT _order_id, menu_item_id, name, price, quantity FROM _resolved_items;

  RETURN jsonb_build_object('id', _order_id, 'subtotal', _subtotal, 'tax_amount', _tax_amount,
    'total_amount', _total, 'earned_points', _earned);
END;
$$;


ALTER FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "public"."order_source", "_table_no" "text", "_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb", "_login_session_id" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    _order_id UUID; _subtotal NUMERIC := 0; _tax_rate NUMERIC := 0;
    _tax_amount NUMERIC := 0; _total NUMERIC := 0; _accept_online BOOLEAN;
    _ppc NUMERIC := 0; _earned INTEGER := 0; _line JSONB; _item RECORD; _qty INTEGER;
    _recent_order_count INTEGER;
    _src public.order_source;
BEGIN
    -- Cast text source to enum type
    _src := COALESCE(_source::public.order_source, 'app'::public.order_source);

    -- Rate limit: 5 orders/min/user/cafe
    SELECT COUNT(*) INTO _recent_order_count
    FROM public.orders
    WHERE customer_user_id = _customer_user_id AND cafe_id = _cafe_id
      AND created_at > (now() - INTERVAL '1 minute')
      AND status NOT IN ('cancelled');
    IF _recent_order_count >= 5 THEN
        RAISE EXCEPTION 'Rate limit exceeded. Please wait a moment before placing another order.';
    END IF;

    IF auth.uid() IS NULL OR auth.uid() != _customer_user_id THEN RAISE EXCEPTION 'Not authorised'; END IF;
    IF JSONB_ARRAY_LENGTH(_items) = 0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;

    SELECT tax_rate, accept_online_orders, points_per_currency
    INTO _tax_rate, _accept_online, _ppc
    FROM public.cafes WHERE id = _cafe_id;
    IF _tax_rate IS NULL THEN RAISE EXCEPTION 'Cafe not found'; END IF;
    IF _accept_online = false AND _src != 'table' THEN RAISE EXCEPTION 'This cafe is not accepting online orders right now'; END IF;

    CREATE TEMP TABLE _resolved_items (menu_item_id UUID, name TEXT, price NUMERIC, quantity INTEGER) ON COMMIT DROP;

    FOR _line IN SELECT * FROM JSONB_ARRAY_ELEMENTS(_items) LOOP
        _qty := COALESCE((_line->>'quantity')::int, 0);
        IF _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
        SELECT id, name, price, available, cafe_id INTO _item
        FROM public.menu_items WHERE id = (_line->>'menu_item_id')::UUID;
        IF NOT FOUND THEN RAISE EXCEPTION 'An item is no longer on the menu'; END IF;
        IF _item.cafe_id != _cafe_id THEN RAISE EXCEPTION 'Item does not belong to this cafe'; END IF;
        IF _item.available = false THEN RAISE EXCEPTION '"%" is currently unavailable', _item.name; END IF;
        INSERT INTO _resolved_items VALUES (_item.id, _item.name, _item.price, _qty);
        _subtotal := _subtotal + (_item.price * _qty);
    END LOOP;

    _tax_amount := ROUND((_subtotal * (_tax_rate / 100.0))::NUMERIC, 2);
    _total := _subtotal + _tax_amount;
    _earned := FLOOR(_subtotal * COALESCE(_ppc, 0))::INT;

    INSERT INTO public.orders (cafe_id, customer_user_id, customer_name, customer_phone,
        notes, source, table_no, subtotal, tax_amount, total_amount, earned_points,
        status, payment_status, login_session_id)
    VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes,
        _src, _table_no, _subtotal, _tax_amount, _total, _earned,
        'placed', 'pending', _login_session_id)
    RETURNING id INTO _order_id;

    INSERT INTO public.order_items (order_id, menu_item_id, name, price, quantity)
    SELECT _order_id, menu_item_id, name, price, quantity FROM _resolved_items;

    RETURN JSONB_BUILD_OBJECT('id', _order_id, 'subtotal', _subtotal, 'tax_amount', _tax_amount,
        'total_amount', _total, 'earned_points', _earned);
END;
$$;


ALTER FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb", "_login_session_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."promote_waitlist_booking"("_booking_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _cafe_id UUID;
  _booking_date DATE;
  _booking_time TEXT;
  _next_waitlist_position INTEGER;
BEGIN
  -- Get booking details
  SELECT cafe_id, booking_date, booking_time
  INTO _cafe_id, _booking_date, _booking_time
  FROM public.bookings
  WHERE id = _booking_id
    AND waitlist_status = 'active'
    AND status = 'pending';
  
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  
  -- Promote the booking
  UPDATE public.bookings
  SET 
    status = 'confirmed',
    waitlist_status = 'promoted',
    waitlist_promoted_at = NOW(),
    estimated_wait_time_minutes = NULL
  WHERE id = _booking_id;
  
  -- Update waitlist positions for remaining bookings
  UPDATE public.bookings b
  SET waitlist_position = b2.new_position
  FROM (
    SELECT id, ROW_NUMBER() OVER (ORDER BY waitlist_added_at) as new_position
    FROM public.bookings
    WHERE cafe_id = _cafe_id
      AND booking_date = _booking_date
      AND booking_time = _booking_time
      AND waitlist_status = 'active'
      AND status = 'pending'
  ) b2
  WHERE b.id = b2.id;
  
  -- Update estimated wait times for remaining bookings
  UPDATE public.bookings
  SET estimated_wait_time_minutes = waitlist_position * 15
  WHERE cafe_id = _cafe_id
    AND booking_date = _booking_date
    AND booking_time = _booking_time
    AND waitlist_status = 'active'
    AND status = 'pending';
  
  RETURN TRUE;
END;
$$;


ALTER FUNCTION "public"."promote_waitlist_booking"("_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o record;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;

  UPDATE public.orders SET
    payment_status = 'paid', paid_at = now(),
    payment_method = COALESCE(_method, payment_method),
    razorpay_order_id = COALESCE(_rzp_order_id, razorpay_order_id),
    razorpay_payment_id = COALESCE(_rzp_payment_id, razorpay_payment_id),
    razorpay_signature = COALESCE(_rzp_signature, razorpay_signature),
    status = CASE WHEN status = 'placed' THEN 'accepted'::order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;

  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE
      SET loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
          total_visits   = public.loyalty_memberships.total_visits + 1,
          last_visit_at  = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 'earned', 'Order #' || substr(_o.id::text, 1, 8), _o.id);
  END IF;

  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;


ALTER FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text", "_paid_amount_paise" bigint DEFAULT NULL::bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o record;
DECLARE _expected_paise bigint;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found: %', _order_id; END IF;
  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;

  -- Validate amount if provided (must be within ₹1 = 100 paise tolerance)
  IF _paid_amount_paise IS NOT NULL THEN
    _expected_paise := ROUND(_o.total_amount * 100)::bigint;
    IF ABS(_paid_amount_paise - _expected_paise) > 100 THEN
      RAISE EXCEPTION 'Payment amount mismatch: paid % paise, expected % paise for order %',
        _paid_amount_paise, _expected_paise, _order_id;
    END IF;
  END IF;

  UPDATE public.orders SET
    payment_status = 'paid', paid_at = now(),
    payment_method = COALESCE(_method, payment_method),
    razorpay_order_id = COALESCE(_rzp_order_id, razorpay_order_id),
    razorpay_payment_id = COALESCE(_rzp_payment_id, razorpay_payment_id),
    razorpay_signature = COALESCE(_rzp_signature, razorpay_signature),
    status = CASE WHEN status = 'placed' THEN 'accepted'::order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;

  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE
      SET loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
          total_visits   = public.loyalty_memberships.total_visits + 1,
          last_visit_at  = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 'earned', 'Order #' || substr(_o.id::text, 1, 8), _o.id);
  END IF;

  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;


ALTER FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text", "_paid_amount_paise" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_payment_refund"("_order_id" "uuid", "_refund_id" "text", "_amount" numeric) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o record;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  UPDATE public.orders SET
    payment_status = 'refunded',
    refund_id = _refund_id,
    refunded_amount = COALESCE(_amount, total_amount),
    refunded_at = now(),
    status = 'cancelled'
  WHERE id = _order_id;

  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships
       SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
     WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'manual', 'Refund', _o.id);
  END IF;
  RETURN jsonb_build_object('id', _o.id, 'refunded', true);
END $$;


ALTER FUNCTION "public"."record_payment_refund"("_order_id" "uuid", "_refund_id" "text", "_amount" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_staff_performance_snapshot"("staff_id" "uuid", "cafe_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  metrics JSONB;
BEGIN
  -- Calculate various performance metrics
  SELECT jsonb_build_object(
    'orders_processed', COUNT(DISTINCT o.id),
    'orders_per_hour', ROUND(COUNT(DISTINCT o.id) / NULLIF(EXTRACT(HOUR FROM NOW() - MIN(o.created_at)), 0), 2),
    'average_preparation_time', ROUND(AVG(EXTRACT(EPOCH FROM (o.updated_at - o.created_at))), 2),
    'cancellation_rate', ROUND(COUNT(CASE WHEN o.status = 'cancelled' THEN 1 END) * 100.0 / NULLIF(COUNT(o.id), 0), 2),
    'total_revenue', COALESCE(SUM(o.total_amount_cents), 0),
    'customer_satisfaction', COALESCE(AVG(f.rating), 0)
  ) INTO metrics
  FROM orders o
  LEFT JOIN customer_feedback f ON f.order_id = o.id AND f.cafe_id = record_staff_performance_snapshot.cafe_id
  WHERE o.cafe_id = record_staff_performance_snapshot.cafe_id
    AND o.status IN ('completed', 'delivered', 'cancelled')
    AND o.created_at >= CURRENT_DATE
    AND EXISTS (
      SELECT 1 FROM order_items oi
      WHERE oi.order_id = o.id
        AND oi.prepared_by = record_staff_performance_snapshot.staff_id
    );
  
  -- Insert or update snapshot
  INSERT INTO staff_performance_snapshots (staff_id, cafe_id, snapshot_date, metrics)
  VALUES (staff_id, cafe_id, CURRENT_DATE, metrics)
  ON CONFLICT (staff_id, cafe_id, snapshot_date) 
  DO UPDATE SET metrics = EXCLUDED.metrics;
  
  RETURN metrics;
END;
$$;


ALTER FUNCTION "public"."record_staff_performance_snapshot"("staff_id" "uuid", "cafe_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."redeem_reward"("_reward_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _user uuid := auth.uid(); _reward record; _points integer; _code text; _redemption_id uuid;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT id, cafe_id, title, required_points, active INTO _reward FROM public.loyalty_rewards WHERE id = _reward_id;
  IF NOT FOUND OR _reward.active = false THEN RAISE EXCEPTION 'Reward not available'; END IF;
  SELECT loyalty_points INTO _points FROM public.loyalty_memberships
    WHERE cafe_id = _reward.cafe_id AND customer_user_id = _user FOR UPDATE;
  IF _points IS NULL OR _points < _reward.required_points THEN RAISE EXCEPTION 'Not enough points'; END IF;
  UPDATE public.loyalty_memberships SET loyalty_points = loyalty_points - _reward.required_points
    WHERE cafe_id = _reward.cafe_id AND customer_user_id = _user;
  _code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  INSERT INTO public.reward_redemptions (cafe_id, customer_user_id, reward_id, reward_title, points_spent, code, status)
  VALUES (_reward.cafe_id, _user, _reward.id, _reward.title, _reward.required_points, _code, 'pending')
  RETURNING id INTO _redemption_id;
  INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  VALUES (_reward.cafe_id, _user, -_reward.required_points, 'redeemed', _reward.title);
  RETURN jsonb_build_object('id', _redemption_id, 'code', _code, 'points_spent', _reward.required_points);
END;
$$;


ALTER FUNCTION "public"."redeem_reward"("_reward_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refresh_cafe_analytics"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_cafe_daily_stats;
END;
$$;


ALTER FUNCTION "public"."refresh_cafe_analytics"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refresh_cafe_daily_metrics"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY public.cafe_daily_metrics;
END;
$$;


ALTER FUNCTION "public"."refresh_cafe_daily_metrics"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refund_order"("_order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o record;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT public.is_cafe_owner(auth.uid(), _o.cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF _o.payment_status <> 'paid' THEN
    UPDATE public.orders SET status = 'cancelled', payment_status = 'failed' WHERE id = _order_id;
    RETURN;
  END IF;
  UPDATE public.orders SET payment_status = 'refunded', status = 'cancelled' WHERE id = _order_id;
  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships
       SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
     WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'manual', 'Refund', _o.id);
  END IF;
END;
$$;


ALTER FUNCTION "public"."refund_order"("_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resolve_operational_alert"("_alert_id" "uuid", "_resolved_by" "uuid" DEFAULT NULL::"uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE public.operational_alerts
  SET 
    resolved = TRUE,
    resolved_at = NOW(),
    resolved_by = COALESCE(_resolved_by, auth.uid()),
    updated_at = NOW()
  WHERE id = _alert_id;
  
  RETURN FOUND;
END;
$$;


ALTER FUNCTION "public"."resolve_operational_alert"("_alert_id" "uuid", "_resolved_by" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resume_order_timer"("order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  UPDATE orders 
  SET timer_started_at = NOW(),
      timer_paused_at = NULL
  WHERE id = order_id;
END;
$$;


ALTER FUNCTION "public"."resume_order_timer"("order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."role_on_shift_count"("_cafe_id" "uuid", "_role" "public"."app_role") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT COUNT(*)::int
  FROM public.cafe_staff cs
  WHERE cs.cafe_id = _cafe_id AND cs.role = _role AND cs.status = 'active'
    AND public.is_on_shift(cs.user_id, _cafe_id);
$$;


ALTER FUNCTION "public"."role_on_shift_count"("_cafe_id" "uuid", "_role" "public"."app_role") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."send_booking_reminder"("_booking_id" "uuid", "_reminder_type" "text" DEFAULT 'upcoming'::"text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _customer_user_id UUID;
  _cafe_id UUID;
  _booking_date DATE;
  _booking_time TEXT;
  _customer_name TEXT;
  _message TEXT;
BEGIN
  -- Get booking details
  SELECT customer_user_id, cafe_id, booking_date, booking_time, customer_name
  INTO _customer_user_id, _cafe_id, _booking_date, _booking_time, _customer_name
  FROM public.bookings
  WHERE id = _booking_id;
  
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  
  -- Create reminder message based on type
  CASE _reminder_type
    WHEN 'upcoming' THEN
      _message := format('Reminder: Your booking at %s is scheduled for %s at %s.', 
        (SELECT name FROM public.cafes WHERE id = _cafe_id),
        _booking_date,
        _booking_time
      );
    WHEN 'waitlist_promoted' THEN
      _message := format('Good news! Your waitlist booking has been confirmed for %s at %s.', 
        _booking_date,
        _booking_time
      );
    WHEN 'tomorrow' THEN
      _message := format('Reminder: Your booking is tomorrow (%s) at %s.', 
        _booking_date,
        _booking_time
      );
    ELSE
      _message := format('Reminder about your booking on %s at %s.', 
        _booking_date,
        _booking_time
      );
  END CASE;
  
  -- Create in-app notification (instead of SMS)
  INSERT INTO public.notifications (
    user_id,
    cafe_id,
    title,
    body,
    kind,
    metadata
  ) VALUES (
    _customer_user_id,
    _cafe_id,
    'Booking Reminder',
    _message,
    'booking_reminder',
    jsonb_build_object(
      'booking_id', _booking_id,
      'booking_date', _booking_date,
      'booking_time', _booking_time,
      'reminder_type', _reminder_type
    )
  );
  
  RETURN TRUE;
END;
$$;


ALTER FUNCTION "public"."send_booking_reminder"("_booking_id" "uuid", "_reminder_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_order_eta"("_order_id" "uuid", "_minutes" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _minutes IS NULL OR _minutes < 0 OR _minutes > 240 THEN RAISE EXCEPTION 'Invalid ETA'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT public.can_user_act_on(_u, _o.cafe_id, 'set_eta') THEN
    RAISE EXCEPTION 'Not authorised to set ETA';
  END IF;
  UPDATE public.orders
     SET wait_eta_minutes = _minutes,
         eta_updated_at = now(),
         eta_set_by = _u
   WHERE id = _order_id;
  RETURN jsonb_build_object('id', _order_id, 'eta_minutes', _minutes);
END $$;


ALTER FUNCTION "public"."set_order_eta"("_order_id" "uuid", "_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_payment_method"("_order_id" "uuid", "_method" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  UPDATE public.orders
  SET payment_method = _method,
      updated_at = now()
  WHERE id = _order_id
    AND customer_user_id = auth.uid()
    AND payment_status != 'paid';
END;
$$;


ALTER FUNCTION "public"."set_payment_method"("_order_id" "uuid", "_method" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_staff_break"("_on_break" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE public.cafe_staff
  SET on_break = _on_break, updated_at = now()
  WHERE user_id = auth.uid() AND status = 'active';
END;
$$;


ALTER FUNCTION "public"."set_staff_break"("_on_break" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."simulate_payment"("_order_id" "uuid", "_outcome" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _o record; _cafe record; _u uuid := auth.uid();
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _outcome NOT IN ('success','failure') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  SELECT razorpay_mode, allow_payment_simulation INTO _cafe FROM public.cafes WHERE id = _o.cafe_id;
  IF _cafe.razorpay_mode <> 'test' OR _cafe.allow_payment_simulation = false THEN
    RAISE EXCEPTION 'Simulation only allowed in test mode';
  END IF;
  -- Caller must be owner, runner, or the customer who placed the order
  IF NOT (
    public.is_cafe_owner(_u, _o.cafe_id)
    OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')
    OR _o.customer_user_id = _u
  ) THEN RAISE EXCEPTION 'Not authorised'; END IF;

  IF _outcome = 'failure' THEN
    INSERT INTO public.payment_attempts (order_id, cafe_id, event, status, method, amount, raw)
    VALUES (_o.id, _o.cafe_id, 'simulation.failed', 'failed', 'upi', _o.total_amount, jsonb_build_object('simulated', true));
    RETURN jsonb_build_object('id', _o.id, 'status', 'failed');
  END IF;

  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;

  UPDATE public.orders SET
    payment_status = 'paid', paid_at = now(),
    payment_method = COALESCE(payment_method, 'upi'),
    razorpay_payment_id = COALESCE(razorpay_payment_id, 'sim_' || substr(_o.id::text, 1, 12)),
    status = CASE WHEN status = 'placed' THEN 'accepted'::order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;

  INSERT INTO public.payment_attempts (order_id, cafe_id, event, status, method, amount, raw)
  VALUES (_o.id, _o.cafe_id, 'simulation.captured', 'captured', 'upi', _o.total_amount, jsonb_build_object('simulated', true));

  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id) DO UPDATE
      SET loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
          total_visits = public.loyalty_memberships.total_visits + 1,
          last_visit_at = now();
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, _o.earned_points, 'earned', 'Order #' || substr(_o.id::text, 1, 8), _o.id);
  END IF;

  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;


ALTER FUNCTION "public"."simulate_payment"("_order_id" "uuid", "_outcome" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."split_bill"("order_id" "uuid", "split_type" "text", "split_details" "jsonb", "user_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
  original_order RECORD;
  new_order_id UUID;
  split_amount_cents INTEGER;
BEGIN
  -- Get original order details
  SELECT * INTO original_order
  FROM orders 
  WHERE id = order_id;
  
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  
  -- Create new order as a split (using existing split_order function)
  SELECT split_order(order_id, user_id, 'Bill split') INTO new_order_id;
  
  -- Record split bill details
  INSERT INTO split_bills (
    original_order_id,
    split_order_id,
    split_type,
    split_details,
    created_by
  ) VALUES (
    order_id,
    new_order_id,
    split_type,
    split_details,
    user_id
  );
  
  RETURN new_order_id;
END;
$$;


ALTER FUNCTION "public"."split_bill"("order_id" "uuid", "split_type" "text", "split_details" "jsonb", "user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."split_order"("order_id" "uuid", "split_instructions" "jsonb") RETURNS "uuid"[]
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _cafe_id UUID;
  _customer_user_id UUID;
  _customer_name TEXT;
  _customer_phone TEXT;
  _table_no TEXT;
  _notes TEXT;
  _split_count INTEGER;
  _new_order_ids UUID[];
  _split_idx INTEGER;
  _instruction JSONB;
BEGIN
  -- Get order details
  SELECT cafe_id, customer_user_id, customer_name, customer_phone, table_no, notes
  INTO _cafe_id, _customer_user_id, _customer_name, _customer_phone, _table_no, _notes
  FROM public.orders WHERE id = order_id;
  
  -- Get split count from instructions
  _split_count := jsonb_array_length(split_instructions);
  
  -- Create new orders for each split
  FOR _split_idx IN 0..(_split_count - 1) LOOP
    _instruction := split_instructions->_split_idx;
    
    INSERT INTO public.orders (
      cafe_id,
      customer_user_id,
      customer_name,
      customer_phone,
      status,
      payment_status,
      source,
      table_no,
      subtotal,
      tax_amount,
      total_amount,
      notes,
      split_parent_id,
      split_sequence,
      split_total_count
    )
    VALUES (
      _cafe_id,
      _customer_user_id,
      _customer_name,
      _customer_phone,
      'placed',
      'pending',
      'app',
      _table_no,
      0, -- Will be calculated
      0, -- Will be calculated
      0, -- Will be calculated
      _notes || ' (Split part ' || (_split_idx + 1) || ' of ' || _split_count || ')',
      order_id,
      _split_idx + 1,
      _split_count
    )
    RETURNING id INTO _new_order_ids[_split_idx + 1];
    
    -- TODO: Copy relevant order items based on split_instructions
  END LOOP;
  
  -- Mark original order as cancelled (replaced by splits)
  UPDATE public.orders 
  SET status = 'cancelled',
      notes = COALESCE(notes || ' ', '') || 'Split into ' || _split_count || ' orders.'
  WHERE id = order_id;
  
  RETURN _new_order_ids;
END;
$$;


ALTER FUNCTION "public"."split_order"("order_id" "uuid", "split_instructions" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."start_break"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE _u uuid := auth.uid(); _shift record; _bid uuid;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _shift FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Clock in first'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_breaks WHERE shift_id = _shift.id AND ended_at IS NULL) THEN
    RAISE EXCEPTION 'A break is already in progress';
  END IF;
  INSERT INTO public.staff_breaks (shift_id, user_id, cafe_id)
    VALUES (_shift.id, _u, _shift.cafe_id) RETURNING id INTO _bid;
  RETURN jsonb_build_object('id', _bid);
END $$;


ALTER FUNCTION "public"."start_break"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."start_order_timer"("order_id" "uuid", "expected_minutes" integer DEFAULT NULL::integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  UPDATE orders 
  SET timer_started_at = NOW(),
      timer_expected_seconds = expected_minutes * 60,
      timer_paused_at = NULL,
      timer_alert_sent = FALSE
  WHERE id = order_id;
END;
$$;


ALTER FUNCTION "public"."start_order_timer"("order_id" "uuid", "expected_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."touch_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;


ALTER FUNCTION "public"."touch_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_order_status"("_order_id" "uuid", "_status" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    _o RECORD;
    _u UUID := auth.uid();
BEGIN
    SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

    -- Allow: owner, any staff role
    IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')
            OR public.has_cafe_staff_role(_u, _o.cafe_id, 'cook') OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')) THEN
        RAISE EXCEPTION 'Not authorised';
    END IF;

    -- Validate status transitions
    IF _status NOT IN ('accepted','preparing','ready','served','completed','cancelled') THEN
        RAISE EXCEPTION 'Invalid status: %', _status;
    END IF;

    -- Can't cancel if already served/completed
    IF _status = 'cancelled' AND _o.status IN ('served','completed') THEN
        RAISE EXCEPTION 'Cannot cancel an already completed order';
    END IF;

    UPDATE public.orders SET
        status = _status::public.order_status,
        accepted_at  = CASE WHEN _status = 'accepted' AND accepted_at IS NULL THEN now() ELSE accepted_at END,
        accepted_by  = CASE WHEN _status = 'accepted' AND accepted_by IS NULL THEN _u ELSE accepted_by END,
        ready_at     = CASE WHEN _status = 'ready' AND ready_at IS NULL THEN now() ELSE ready_at END,
        ready_by      = CASE WHEN _status = 'ready' AND ready_by IS NULL THEN _u ELSE ready_by END,
        served_at    = CASE WHEN _status IN ('served','completed') AND served_at IS NULL THEN now() ELSE served_at END,
        served_by    = CASE WHEN _status IN ('served','completed') AND served_by IS NULL THEN _u ELSE served_by END
    WHERE id = _order_id;

    RETURN JSONB_BUILD_OBJECT('id', _o.id, 'status', _status);
END;
$$;


ALTER FUNCTION "public"."update_order_status"("_order_id" "uuid", "_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_table_status"("_table_id" "uuid", "_status" "public"."table_status", "_order_id" "uuid" DEFAULT NULL::"uuid", "_booking_id" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _updated_id UUID;
BEGIN
  UPDATE public.tables
  SET 
    status = _status,
    current_order_id = _order_id,
    current_booking_id = _booking_id,
    updated_at = NOW()
  WHERE id = _table_id
  RETURNING id INTO _updated_id;
  
  RETURN _updated_id;
END;
$$;


ALTER FUNCTION "public"."update_table_status"("_table_id" "uuid", "_status" "public"."table_status", "_order_id" "uuid", "_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."activity_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "message" "text" NOT NULL,
    "kind" "text" DEFAULT 'info'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."activity_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "customer_user_id" "uuid",
    "customer_name" "text" NOT NULL,
    "customer_phone" "text",
    "booking_date" "date" NOT NULL,
    "booking_time" "text" NOT NULL,
    "persons" integer DEFAULT 1 NOT NULL,
    "status" "public"."booking_status" DEFAULT 'pending'::"public"."booking_status" NOT NULL,
    "notes" "text",
    "checked_in_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "table_no" "text",
    "confirmed_at" timestamp with time zone,
    "confirmed_by" "uuid",
    "waitlist_position" integer,
    "waitlist_added_at" timestamp with time zone,
    "waitlist_promoted_at" timestamp with time zone,
    "estimated_wait_time_minutes" integer,
    "waitlist_notes" "text",
    "no_show_count" integer DEFAULT 0,
    "total_visits" integer DEFAULT 0,
    "average_spend" numeric(10,2),
    "preferred_time" "text",
    "special_requests" "text",
    "waitlist_status" "public"."waitlist_status",
    CONSTRAINT "positive_persons" CHECK (("persons" > 0)),
    CONSTRAINT "valid_booking_status" CHECK (("status" = ANY (ARRAY['pending'::"public"."booking_status", 'confirmed'::"public"."booking_status", 'checked_in'::"public"."booking_status", 'cancelled'::"public"."booking_status", 'no_show'::"public"."booking_status", 'completed'::"public"."booking_status"])))
);

ALTER TABLE ONLY "public"."bookings" REPLICA IDENTITY FULL;


ALTER TABLE "public"."bookings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."bookings"."waitlist_position" IS 'Position in waitlist (1 = next)';



COMMENT ON COLUMN "public"."bookings"."waitlist_added_at" IS 'When customer joined waitlist';



COMMENT ON COLUMN "public"."bookings"."waitlist_promoted_at" IS 'When waitlist booking was promoted to confirmed';



COMMENT ON COLUMN "public"."bookings"."estimated_wait_time_minutes" IS 'Estimated wait time in minutes';



COMMENT ON COLUMN "public"."bookings"."no_show_count" IS 'Number of times this customer has been a no-show';



COMMENT ON COLUMN "public"."bookings"."total_visits" IS 'Total number of visits by this customer';



COMMENT ON COLUMN "public"."bookings"."average_spend" IS 'Average spend per visit';



COMMENT ON COLUMN "public"."bookings"."preferred_time" IS 'Customer''s preferred booking time';



COMMENT ON COLUMN "public"."bookings"."special_requests" IS 'Special requests or notes for the booking';



COMMENT ON COLUMN "public"."bookings"."waitlist_status" IS 'Status of waitlist booking: active, promoted, cancelled, expired';



CREATE TABLE IF NOT EXISTS "public"."orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "customer_user_id" "uuid",
    "customer_name" "text" NOT NULL,
    "customer_phone" "text",
    "status" "public"."order_status" DEFAULT 'placed'::"public"."order_status" NOT NULL,
    "payment_status" "public"."payment_status" DEFAULT 'pending'::"public"."payment_status" NOT NULL,
    "source" "public"."order_source" DEFAULT 'app'::"public"."order_source" NOT NULL,
    "table_no" "text",
    "subtotal" numeric(10,2) DEFAULT 0 NOT NULL,
    "tax_amount" numeric(10,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(10,2) DEFAULT 0 NOT NULL,
    "earned_points" integer DEFAULT 0 NOT NULL,
    "paid_at" timestamp with time zone,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "assigned_staff_id" "uuid",
    "accepted_by" "uuid",
    "prepared_by" "uuid",
    "served_by" "uuid",
    "completed_by" "uuid",
    "accepted_at" timestamp with time zone,
    "preparing_at" timestamp with time zone,
    "ready_at" timestamp with time zone,
    "served_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "wait_eta_minutes" integer,
    "eta_updated_at" timestamp with time zone,
    "eta_set_by" "uuid",
    "payment_method" "text",
    "razorpay_order_id" "text",
    "razorpay_payment_id" "text",
    "razorpay_signature" "text",
    "refund_id" "text",
    "refunded_amount" numeric DEFAULT 0,
    "refunded_at" timestamp with time zone,
    "discount_amount" numeric(10,2) DEFAULT 0 NOT NULL,
    "invoice_number" "text",
    "cancellation_requested" boolean DEFAULT false NOT NULL,
    "paid_collected_by" "uuid",
    "refunded_by" "uuid",
    "refund_requested" boolean DEFAULT false,
    "refund_workflow_status" "public"."refund_status" DEFAULT 'none'::"public"."refund_status",
    "refund_rejection_reason" "text",
    "priority" "public"."order_priority" DEFAULT 'normal'::"public"."order_priority",
    "original_order_id" "uuid",
    "modification_reason" "text",
    "modified_by" "uuid",
    "modified_at" timestamp with time zone,
    "split_parent_id" "uuid",
    "split_sequence" integer DEFAULT 1,
    "split_total_count" integer DEFAULT 1,
    "timer_started_at" timestamp with time zone,
    "timer_paused_at" timestamp with time zone,
    "timer_total_seconds" integer DEFAULT 0,
    "timer_expected_seconds" integer,
    "timer_alert_sent" boolean DEFAULT false,
    "login_session_id" "text",
    "ready_by" "uuid",
    CONSTRAINT "valid_order_status" CHECK (("status" = ANY (ARRAY['placed'::"public"."order_status", 'accepted'::"public"."order_status", 'preparing'::"public"."order_status", 'ready'::"public"."order_status", 'served'::"public"."order_status", 'completed'::"public"."order_status", 'cancelled'::"public"."order_status"]))),
    CONSTRAINT "valid_payment_status" CHECK (("payment_status" = ANY (ARRAY['pending'::"public"."payment_status", 'paid'::"public"."payment_status", 'refunded'::"public"."payment_status", 'failed'::"public"."payment_status"])))
);

ALTER TABLE ONLY "public"."orders" REPLICA IDENTITY FULL;


ALTER TABLE "public"."orders" OWNER TO "postgres";


COMMENT ON COLUMN "public"."orders"."priority" IS 'Order priority: low, normal, high, vip';



COMMENT ON COLUMN "public"."orders"."original_order_id" IS 'Reference to original order if this is a modification';



COMMENT ON COLUMN "public"."orders"."modification_reason" IS 'Reason for modification';



COMMENT ON COLUMN "public"."orders"."split_parent_id" IS 'Parent order ID if this order is part of a split';



COMMENT ON COLUMN "public"."orders"."split_sequence" IS 'Sequence number in split (1-based)';



COMMENT ON COLUMN "public"."orders"."split_total_count" IS 'Total number of orders in the split';



CREATE MATERIALIZED VIEW "public"."cafe_daily_metrics" AS
 SELECT "date"("o"."created_at") AS "metric_date",
    "o"."cafe_id",
    "count"(DISTINCT "o"."id") AS "total_orders",
    "count"(DISTINCT "o"."customer_user_id") AS "unique_customers",
    "sum"("o"."total_amount") AS "total_revenue",
    "avg"("o"."total_amount") AS "avg_order_value",
    "count"(DISTINCT
        CASE
            WHEN ("o"."status" = 'cancelled'::"public"."order_status") THEN "o"."id"
            ELSE NULL::"uuid"
        END) AS "cancelled_orders",
    "count"(DISTINCT "b"."id") AS "total_bookings",
    "count"(DISTINCT
        CASE
            WHEN ("b"."status" = 'no_show'::"public"."booking_status") THEN "b"."id"
            ELSE NULL::"uuid"
        END) AS "no_show_bookings",
    "count"(DISTINCT
        CASE
            WHEN ("b"."status" = 'completed'::"public"."booking_status") THEN "b"."id"
            ELSE NULL::"uuid"
        END) AS "completed_bookings",
    "sum"(
        CASE
            WHEN ("o"."payment_status" = 'paid'::"public"."payment_status") THEN "o"."total_amount"
            ELSE (0)::numeric
        END) AS "total_payments",
    "count"(DISTINCT
        CASE
            WHEN ("o"."payment_status" = 'paid'::"public"."payment_status") THEN "o"."id"
            ELSE NULL::"uuid"
        END) AS "successful_payments",
    "count"(DISTINCT
        CASE
            WHEN ("o"."refunded_at" IS NOT NULL) THEN "o"."id"
            ELSE NULL::"uuid"
        END) AS "total_refunds",
    "sum"(COALESCE("o"."refunded_amount", (0)::numeric)) AS "total_refund_amount"
   FROM ("public"."orders" "o"
     LEFT JOIN "public"."bookings" "b" ON ((("date"("b"."created_at") = "date"("o"."created_at")) AND ("b"."cafe_id" = "o"."cafe_id"))))
  GROUP BY ("date"("o"."created_at")), "o"."cafe_id"
  ORDER BY ("date"("o"."created_at")) DESC
  WITH NO DATA;


ALTER MATERIALIZED VIEW "public"."cafe_daily_metrics" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cafe_staff" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."app_role" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "full_name" "text",
    "email" "text",
    "on_break" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."cafe_staff" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cafe_staff_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "role" "public"."app_role" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "max_uses" integer,
    "used_count" integer DEFAULT 0 NOT NULL,
    "expires_at" timestamp with time zone,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "token" "text" NOT NULL,
    "invited_email" "text"
);


ALTER TABLE "public"."cafe_staff_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cash_collections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "order_id" "uuid" NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "collected_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."cash_collections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cash_drawer_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "staff_user_id" "uuid",
    "transaction_type" character varying(20) NOT NULL,
    "amount" numeric(10,2) NOT NULL,
    "previous_balance" numeric(10,2) DEFAULT 0 NOT NULL,
    "new_balance" numeric(10,2) DEFAULT 0 NOT NULL,
    "description" "text",
    "reference_order_id" "uuid",
    "reference_booking_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "created_by" "uuid",
    CONSTRAINT "cash_drawer_transactions_transaction_type_check" CHECK ((("transaction_type")::"text" = ANY ((ARRAY['open'::character varying, 'close'::character varying, 'cash_in'::character varying, 'cash_out'::character varying, 'sale'::character varying, 'refund'::character varying, 'adjustment'::character varying])::"text"[])))
);


ALTER TABLE "public"."cash_drawer_transactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_favorites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "customer_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "menu_item_id" "uuid" NOT NULL,
    "added_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notes" "text"
);


ALTER TABLE "public"."customer_favorites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_feedback" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "customer_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "order_id" "uuid",
    "booking_id" "uuid",
    "rating" integer NOT NULL,
    "category" "text" NOT NULL,
    "comments" "text",
    "anonymous" boolean DEFAULT false,
    "responded" boolean DEFAULT false,
    "response" "text",
    "responded_by" "uuid",
    "responded_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "customer_feedback_category_check" CHECK (("category" = ANY (ARRAY['food_quality'::"text", 'service'::"text", 'ambience'::"text", 'speed'::"text", 'value'::"text", 'overall'::"text"]))),
    CONSTRAINT "customer_feedback_rating_check" CHECK ((("rating" >= 1) AND ("rating" <= 5)))
);


ALTER TABLE "public"."customer_feedback" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customer_visits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "customer_id" "text" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "login_session_id" "text" NOT NULL,
    "counted_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."customer_visits" OWNER TO "postgres";


COMMENT ON TABLE "public"."customer_visits" IS 'Tracks per-session visits. customer_id is TEXT (auth.users.id) to avoid UUID mismatch.';



CREATE TABLE IF NOT EXISTS "public"."kds_devices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "device_token" "text" NOT NULL,
    "label" "text",
    "paired_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."kds_devices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kds_pairing_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "identifier" "text" NOT NULL,
    "cafe_id" "uuid",
    "attempted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "success" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."kds_pairing_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."loyalty_memberships" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "customer_user_id" "uuid" NOT NULL,
    "loyalty_points" integer DEFAULT 0 NOT NULL,
    "total_visits" integer DEFAULT 0 NOT NULL,
    "last_visit_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE ONLY "public"."loyalty_memberships" REPLICA IDENTITY FULL;


ALTER TABLE "public"."loyalty_memberships" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."loyalty_rewards" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "required_points" integer DEFAULT 100 NOT NULL,
    "kind" "public"."reward_kind" DEFAULT 'points'::"public"."reward_kind" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."loyalty_rewards" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."loyalty_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "customer_user_id" "uuid" NOT NULL,
    "points" integer NOT NULL,
    "type" "public"."loyalty_txn_type" DEFAULT 'earned'::"public"."loyalty_txn_type" NOT NULL,
    "note" "text",
    "related_order_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."loyalty_transactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."menu_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "price" numeric(10,2) DEFAULT 0 NOT NULL,
    "image_url" "text",
    "emoji" "text",
    "tags" "text"[] DEFAULT '{}'::"text"[],
    "available" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."menu_items" OWNER TO "postgres";


CREATE MATERIALIZED VIEW "public"."mv_cafe_daily_stats" AS
 SELECT "cafe_id",
    ("created_at")::"date" AS "stat_date",
    "count"(*) AS "total_orders",
    "count"(*) FILTER (WHERE ("payment_status" = 'paid'::"public"."payment_status")) AS "paid_orders",
    "count"(*) FILTER (WHERE ("status" = 'cancelled'::"public"."order_status")) AS "cancelled_orders",
    COALESCE("sum"("total_amount") FILTER (WHERE ("payment_status" = 'paid'::"public"."payment_status")), (0)::numeric) AS "revenue",
    COALESCE("avg"("total_amount") FILTER (WHERE ("payment_status" = 'paid'::"public"."payment_status")), (0)::numeric) AS "avg_ticket",
    "count"(DISTINCT "customer_user_id") AS "unique_customers"
   FROM "public"."orders"
  GROUP BY "cafe_id", (("created_at")::"date")
  WITH NO DATA;


ALTER MATERIALIZED VIEW "public"."mv_cafe_daily_stats" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_user_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "kind" "public"."notification_kind" DEFAULT 'info'::"public"."notification_kind" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text",
    "related_id" "uuid",
    "read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE ONLY "public"."notifications" REPLICA IDENTITY FULL;


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."operational_alerts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "alert_type" character varying(50) NOT NULL,
    "severity" character varying(20) NOT NULL,
    "title" character varying(200) NOT NULL,
    "description" "text",
    "resolved" boolean DEFAULT false,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "operational_alerts_alert_type_check" CHECK ((("alert_type")::"text" = ANY ((ARRAY['low_stock'::character varying, 'equipment_issue'::character varying, 'staff_shortage'::character varying, 'high_wait_time'::character varying, 'payment_issue'::character varying, 'system_alert'::character varying])::"text"[]))),
    CONSTRAINT "operational_alerts_severity_check" CHECK ((("severity")::"text" = ANY ((ARRAY['info'::character varying, 'warning'::character varying, 'critical'::character varying])::"text"[])))
);


ALTER TABLE "public"."operational_alerts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "menu_item_id" "uuid",
    "name" "text" NOT NULL,
    "quantity" integer DEFAULT 1 NOT NULL,
    "price" numeric(10,2) DEFAULT 0 NOT NULL,
    CONSTRAINT "positive_quantity" CHECK (("quantity" > 0))
);


ALTER TABLE "public"."order_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "event" "text" NOT NULL,
    "razorpay_order_id" "text",
    "razorpay_payment_id" "text",
    "amount" numeric,
    "method" "text",
    "status" "text",
    "raw" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."payment_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."app_role" DEFAULT 'customer'::"public"."app_role" NOT NULL,
    "full_name" "text",
    "email" "text",
    "phone" "text",
    "birthday" "date",
    "cafe_id" "uuid",
    "favorite_cafes" "uuid"[] DEFAULT '{}'::"uuid"[],
    "recent_cafes" "jsonb" DEFAULT '[]'::"jsonb",
    "is_guest" boolean DEFAULT false NOT NULL,
    "claimed_at" timestamp with time zone,
    "notes" "text",
    "tags" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "referral_code" "text",
    "referred_by" "uuid",
    "referral_count" integer DEFAULT 0,
    "total_referral_rewards" integer DEFAULT 0
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."referrals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "referrer_id" "uuid" NOT NULL,
    "referred_id" "uuid" NOT NULL,
    "cafe_id" "uuid",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reward_points" integer DEFAULT 0,
    "reward_awarded_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "referrals_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'completed'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."referrals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reward_redemptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "customer_user_id" "uuid" NOT NULL,
    "reward_id" "uuid" NOT NULL,
    "reward_title" "text" NOT NULL,
    "points_spent" integer NOT NULL,
    "code" "text" NOT NULL,
    "status" "public"."redemption_status" DEFAULT 'pending'::"public"."redemption_status" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "redeemed_at" timestamp with time zone
);

ALTER TABLE ONLY "public"."reward_redemptions" REPLICA IDENTITY FULL;


ALTER TABLE "public"."reward_redemptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."security_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_type" "text" NOT NULL,
    "user_id" "uuid",
    "cafe_id" "uuid",
    "details" "jsonb",
    "ip_address" "inet",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."security_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."split_bills" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "original_order_id" "uuid" NOT NULL,
    "split_order_id" "uuid" NOT NULL,
    "split_type" "text" NOT NULL,
    "split_details" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "split_bills_split_type_check" CHECK (("split_type" = ANY (ARRAY['equal'::"text", 'percentage'::"text", 'custom'::"text"])))
);


ALTER TABLE "public"."split_bills" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_breaks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "shift_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ended_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."staff_breaks" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."staff_performance_metrics" AS
 SELECT "sa"."user_id",
    "sa"."cafe_id",
    "sa"."role",
    "p"."full_name",
    "count"(DISTINCT "o"."id") AS "orders_handled",
    "sum"("o"."total_amount") AS "total_revenue_handled",
    "avg"((EXTRACT(epoch FROM ("o"."updated_at" - "o"."created_at")) / (60)::numeric)) AS "avg_order_time_minutes",
    "count"(DISTINCT "b"."id") AS "bookings_handled",
    "min"("o"."created_at") AS "first_activity",
    "max"("o"."created_at") AS "last_activity"
   FROM ((("public"."cafe_staff" "sa"
     LEFT JOIN "public"."orders" "o" ON ((("o"."cafe_id" = "sa"."cafe_id") AND ("o"."status" = ANY (ARRAY['completed'::"public"."order_status", 'served'::"public"."order_status", 'delivered'::"public"."order_status"])) AND ("o"."created_at" >= (CURRENT_DATE - '30 days'::interval)))))
     LEFT JOIN "public"."bookings" "b" ON ((("b"."cafe_id" = "sa"."cafe_id") AND ("b"."status" = ANY (ARRAY['completed'::"public"."booking_status", 'checked_in'::"public"."booking_status"])) AND ("b"."created_at" >= (CURRENT_DATE - '30 days'::interval)))))
     LEFT JOIN "public"."profiles" "p" ON (("sa"."user_id" = "p"."id")))
  GROUP BY "sa"."user_id", "sa"."cafe_id", "sa"."role", "p"."full_name";


ALTER VIEW "public"."staff_performance_metrics" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_performance_snapshots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "snapshot_date" "date" NOT NULL,
    "metrics" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."staff_performance_snapshots" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_shifts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "clock_in_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "clock_out_at" timestamp with time zone,
    "total_break_seconds" integer DEFAULT 0 NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."staff_shifts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tables" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cafe_id" "uuid" NOT NULL,
    "table_number" character varying(20) NOT NULL,
    "table_name" character varying(100),
    "capacity" integer DEFAULT 2 NOT NULL,
    "status" "public"."table_status" DEFAULT 'available'::"public"."table_status",
    "current_order_id" "uuid",
    "current_booking_id" "uuid",
    "location_description" "text",
    "qr_code_url" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "qr_code_generated_at" timestamp with time zone
);


ALTER TABLE "public"."tables" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_roles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."app_role" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_roles" OWNER TO "postgres";


ALTER TABLE ONLY "public"."activity_logs"
    ADD CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cafe_staff"
    ADD CONSTRAINT "cafe_staff_cafe_id_user_id_key" UNIQUE ("cafe_id", "user_id");



ALTER TABLE ONLY "public"."cafe_staff_codes"
    ADD CONSTRAINT "cafe_staff_codes_code_key" UNIQUE ("code");



ALTER TABLE ONLY "public"."cafe_staff_codes"
    ADD CONSTRAINT "cafe_staff_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cafe_staff"
    ADD CONSTRAINT "cafe_staff_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cafes"
    ADD CONSTRAINT "cafes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cafes"
    ADD CONSTRAINT "cafes_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."cash_collections"
    ADD CONSTRAINT "cash_collections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_favorites"
    ADD CONSTRAINT "customer_favorites_customer_id_cafe_id_menu_item_id_key" UNIQUE ("customer_id", "cafe_id", "menu_item_id");



ALTER TABLE ONLY "public"."customer_favorites"
    ADD CONSTRAINT "customer_favorites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_visits"
    ADD CONSTRAINT "customer_visits_customer_id_cafe_id_login_session_id_key" UNIQUE ("customer_id", "cafe_id", "login_session_id");



ALTER TABLE ONLY "public"."customer_visits"
    ADD CONSTRAINT "customer_visits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kds_devices"
    ADD CONSTRAINT "kds_devices_device_token_key" UNIQUE ("device_token");



ALTER TABLE ONLY "public"."kds_devices"
    ADD CONSTRAINT "kds_devices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kds_pairing_attempts"
    ADD CONSTRAINT "kds_pairing_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."loyalty_memberships"
    ADD CONSTRAINT "loyalty_memberships_cafe_customer_unique" UNIQUE ("cafe_id", "customer_user_id");



ALTER TABLE ONLY "public"."loyalty_memberships"
    ADD CONSTRAINT "loyalty_memberships_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."loyalty_rewards"
    ADD CONSTRAINT "loyalty_rewards_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."loyalty_transactions"
    ADD CONSTRAINT "loyalty_transactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."menu_items"
    ADD CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."operational_alerts"
    ADD CONSTRAINT "operational_alerts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_attempts"
    ADD CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_referral_code_key" UNIQUE ("referral_code");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referred_id_key" UNIQUE ("referred_id");



ALTER TABLE ONLY "public"."reward_redemptions"
    ADD CONSTRAINT "reward_redemptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."security_audit_log"
    ADD CONSTRAINT "security_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."split_bills"
    ADD CONSTRAINT "split_bills_original_order_id_split_order_id_key" UNIQUE ("original_order_id", "split_order_id");



ALTER TABLE ONLY "public"."split_bills"
    ADD CONSTRAINT "split_bills_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_breaks"
    ADD CONSTRAINT "staff_breaks_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_performance_snapshots"
    ADD CONSTRAINT "staff_performance_snapshots_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_performance_snapshots"
    ADD CONSTRAINT "staff_performance_snapshots_staff_id_cafe_id_snapshot_date_key" UNIQUE ("staff_id", "cafe_id", "snapshot_date");



ALTER TABLE ONLY "public"."staff_shifts"
    ADD CONSTRAINT "staff_shifts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tables"
    ADD CONSTRAINT "tables_cafe_id_table_number_key" UNIQUE ("cafe_id", "table_number");



ALTER TABLE ONLY "public"."tables"
    ADD CONSTRAINT "tables_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_user_id_role_key" UNIQUE ("user_id", "role");



CREATE UNIQUE INDEX "cafe_staff_codes_token_key" ON "public"."cafe_staff_codes" USING "btree" ("token");



CREATE INDEX "idx_activity_cafe" ON "public"."activity_logs" USING "btree" ("cafe_id", "created_at" DESC);



CREATE INDEX "idx_bookings_analytics_date" ON "public"."bookings" USING "btree" ("cafe_id", "booking_date");



CREATE INDEX "idx_bookings_cafe_created" ON "public"."bookings" USING "btree" ("cafe_id", "created_at" DESC);



CREATE INDEX "idx_bookings_cafe_date" ON "public"."bookings" USING "btree" ("cafe_id", "booking_date");



CREATE INDEX "idx_bookings_cafe_date_time" ON "public"."bookings" USING "btree" ("cafe_id", "booking_date", "booking_time");



CREATE INDEX "idx_bookings_customer" ON "public"."bookings" USING "btree" ("customer_user_id");



CREATE INDEX "idx_bookings_customer_history" ON "public"."bookings" USING "btree" ("customer_user_id", "cafe_id", "booking_date");



CREATE INDEX "idx_bookings_waitlist_position" ON "public"."bookings" USING "btree" ("waitlist_position") WHERE ("waitlist_position" IS NOT NULL);



CREATE INDEX "idx_bookings_waitlist_status" ON "public"."bookings" USING "btree" ("waitlist_status") WHERE ("waitlist_status" IS NOT NULL);



CREATE INDEX "idx_cafe_daily_metrics_cafe" ON "public"."cafe_daily_metrics" USING "btree" ("cafe_id");



CREATE UNIQUE INDEX "idx_cafe_daily_metrics_date_cafe" ON "public"."cafe_daily_metrics" USING "btree" ("metric_date", "cafe_id");



CREATE INDEX "idx_cafe_staff_cafe_user" ON "public"."cafe_staff" USING "btree" ("cafe_id", "user_id");



CREATE INDEX "idx_cafe_staff_codes_cafe_role" ON "public"."cafe_staff_codes" USING "btree" ("cafe_id", "role", "active");



CREATE INDEX "idx_cafe_staff_user_status" ON "public"."cafe_staff" USING "btree" ("user_id", "status");



CREATE INDEX "idx_cafes_city" ON "public"."cafes" USING "btree" ("city");



CREATE INDEX "idx_cafes_kds_enabled" ON "public"."cafes" USING "btree" ("kds_enabled");



CREATE INDEX "idx_cafes_owner" ON "public"."cafes" USING "btree" ("owner_user_id");



CREATE INDEX "idx_cafes_staff_runner_enabled" ON "public"."cafes" USING "btree" ("staff_runner_enabled");



CREATE INDEX "idx_cash_drawer_cafe_id" ON "public"."cash_drawer_transactions" USING "btree" ("cafe_id");



CREATE INDEX "idx_cash_drawer_created_at" ON "public"."cash_drawer_transactions" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_customer_favorites_customer_cafe" ON "public"."customer_favorites" USING "btree" ("customer_id", "cafe_id");



CREATE INDEX "idx_customer_favorites_menu_item" ON "public"."customer_favorites" USING "btree" ("menu_item_id");



CREATE INDEX "idx_customer_feedback_cafe_created" ON "public"."customer_feedback" USING "btree" ("cafe_id", "created_at" DESC);



CREATE INDEX "idx_customer_feedback_cafe_rating" ON "public"."customer_feedback" USING "btree" ("cafe_id", "rating");



CREATE INDEX "idx_customer_feedback_customer" ON "public"."customer_feedback" USING "btree" ("customer_id");



CREATE INDEX "idx_customer_feedback_rating" ON "public"."customer_feedback" USING "btree" ("rating");



CREATE INDEX "idx_customer_visits_lookup" ON "public"."customer_visits" USING "btree" ("customer_id", "cafe_id", "login_session_id");



CREATE INDEX "idx_kds_pairing_attempts_id_time" ON "public"."kds_pairing_attempts" USING "btree" ("identifier", "attempted_at" DESC);



CREATE INDEX "idx_loyalty_memberships_cafe" ON "public"."loyalty_memberships" USING "btree" ("cafe_id");



CREATE INDEX "idx_loyalty_memberships_customer" ON "public"."loyalty_memberships" USING "btree" ("customer_user_id");



CREATE INDEX "idx_menu_items_cafe" ON "public"."menu_items" USING "btree" ("cafe_id");



CREATE UNIQUE INDEX "idx_mv_cafe_daily_stats_cafe_date" ON "public"."mv_cafe_daily_stats" USING "btree" ("cafe_id", "stat_date");



CREATE INDEX "idx_notifications_owner" ON "public"."notifications" USING "btree" ("owner_user_id", "read", "created_at" DESC);



CREATE INDEX "idx_operational_alerts_cafe_id" ON "public"."operational_alerts" USING "btree" ("cafe_id");



CREATE INDEX "idx_operational_alerts_created_at" ON "public"."operational_alerts" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_operational_alerts_resolved" ON "public"."operational_alerts" USING "btree" ("resolved");



CREATE INDEX "idx_order_items_order_id" ON "public"."order_items" USING "btree" ("order_id");



CREATE INDEX "idx_orders_cafe_created" ON "public"."orders" USING "btree" ("cafe_id", "created_at" DESC);



CREATE INDEX "idx_orders_cafe_status_created" ON "public"."orders" USING "btree" ("cafe_id", "status", "created_at" DESC);



COMMENT ON INDEX "public"."idx_orders_cafe_status_created" IS 'Optimizes queries filtering orders by cafe and status with recent first';



CREATE INDEX "idx_orders_customer" ON "public"."orders" USING "btree" ("customer_user_id", "created_at" DESC);



CREATE INDEX "idx_orders_customer_user_created" ON "public"."orders" USING "btree" ("customer_user_id", "created_at" DESC);



CREATE INDEX "idx_orders_original_order" ON "public"."orders" USING "btree" ("original_order_id") WHERE ("original_order_id" IS NOT NULL);



CREATE INDEX "idx_orders_payment" ON "public"."orders" USING "btree" ("cafe_id", "payment_status");



CREATE INDEX "idx_orders_payment_method" ON "public"."orders" USING "btree" ("cafe_id", "payment_method");



CREATE INDEX "idx_orders_payment_status" ON "public"."orders" USING "btree" ("cafe_id", "payment_status", "created_at" DESC);



CREATE INDEX "idx_orders_razorpay" ON "public"."orders" USING "btree" ("razorpay_order_id") WHERE ("razorpay_order_id" IS NOT NULL);



CREATE INDEX "idx_orders_split_parent" ON "public"."orders" USING "btree" ("split_parent_id") WHERE ("split_parent_id" IS NOT NULL);



CREATE INDEX "idx_orders_staff_assignment" ON "public"."orders" USING "btree" ("cafe_id", "assigned_staff_id", "status");



CREATE INDEX "idx_orders_status" ON "public"."orders" USING "btree" ("cafe_id", "status");



CREATE INDEX "idx_orders_status_created_at" ON "public"."orders" USING "btree" ("status", "created_at");



CREATE INDEX "idx_orders_user_cafe_created" ON "public"."orders" USING "btree" ("customer_user_id", "cafe_id", "created_at" DESC);



COMMENT ON INDEX "public"."idx_orders_user_cafe_created" IS 'Optimizes rate limiting checks and user order history queries';



CREATE INDEX "idx_payment_attempts_cafe" ON "public"."payment_attempts" USING "btree" ("cafe_id", "created_at" DESC);



CREATE INDEX "idx_payment_attempts_order" ON "public"."payment_attempts" USING "btree" ("order_id");



CREATE INDEX "idx_payment_attempts_razorpay" ON "public"."payment_attempts" USING "btree" ("razorpay_payment_id") WHERE ("razorpay_payment_id" IS NOT NULL);



CREATE INDEX "idx_referrals_referred" ON "public"."referrals" USING "btree" ("referred_id");



CREATE INDEX "idx_referrals_referrer" ON "public"."referrals" USING "btree" ("referrer_id");



CREATE INDEX "idx_referrals_status" ON "public"."referrals" USING "btree" ("status");



CREATE INDEX "idx_reward_redemptions_cafe" ON "public"."reward_redemptions" USING "btree" ("cafe_id", "status", "created_at" DESC);



CREATE INDEX "idx_reward_redemptions_customer" ON "public"."reward_redemptions" USING "btree" ("customer_user_id", "created_at" DESC);



CREATE INDEX "idx_security_audit_log_created" ON "public"."security_audit_log" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_security_audit_log_user" ON "public"."security_audit_log" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "idx_split_bills_original_order" ON "public"."split_bills" USING "btree" ("original_order_id");



CREATE INDEX "idx_split_bills_split_order" ON "public"."split_bills" USING "btree" ("split_order_id");



CREATE INDEX "idx_staff_breaks_shift" ON "public"."staff_breaks" USING "btree" ("shift_id");



CREATE INDEX "idx_staff_performance_snapshots_date" ON "public"."staff_performance_snapshots" USING "btree" ("snapshot_date");



CREATE INDEX "idx_staff_performance_snapshots_staff_cafe" ON "public"."staff_performance_snapshots" USING "btree" ("staff_id", "cafe_id");



CREATE INDEX "idx_staff_shifts_cafe_user" ON "public"."staff_shifts" USING "btree" ("cafe_id", "user_id", "clock_in_at" DESC);



CREATE INDEX "idx_tables_cafe_id" ON "public"."tables" USING "btree" ("cafe_id");



CREATE INDEX "idx_tables_current_order" ON "public"."tables" USING "btree" ("current_order_id") WHERE ("current_order_id" IS NOT NULL);



CREATE INDEX "idx_tables_qr_code_url" ON "public"."tables" USING "btree" ("qr_code_url") WHERE ("qr_code_url" IS NOT NULL);



CREATE INDEX "idx_tables_status" ON "public"."tables" USING "btree" ("status");



CREATE INDEX "kds_devices_cafe_idx" ON "public"."kds_devices" USING "btree" ("cafe_id");



CREATE INDEX "kds_devices_token_idx" ON "public"."kds_devices" USING "btree" ("device_token");



CREATE INDEX "orders_razorpay_order_idx" ON "public"."orders" USING "btree" ("razorpay_order_id");



CREATE INDEX "orders_razorpay_payment_idx" ON "public"."orders" USING "btree" ("razorpay_payment_id");



CREATE INDEX "payment_attempts_cafe_idx" ON "public"."payment_attempts" USING "btree" ("cafe_id");



CREATE INDEX "payment_attempts_order_idx" ON "public"."payment_attempts" USING "btree" ("order_id");



CREATE UNIQUE INDEX "uq_staff_breaks_open" ON "public"."staff_breaks" USING "btree" ("shift_id") WHERE ("ended_at" IS NULL);



CREATE UNIQUE INDEX "uq_staff_shifts_open" ON "public"."staff_shifts" USING "btree" ("user_id") WHERE ("clock_out_at" IS NULL);



CREATE OR REPLACE TRIGGER "trg_bookings_touch" BEFORE UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "trg_cafe_staff_touch" BEFORE UPDATE ON "public"."cafe_staff" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "trg_generate_invoice_number" BEFORE INSERT ON "public"."orders" FOR EACH ROW WHEN (("new"."invoice_number" IS NULL)) EXECUTE FUNCTION "public"."generate_invoice_number"();



CREATE OR REPLACE TRIGGER "trg_notify_new_booking" AFTER INSERT ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."notify_owner_new_booking"();



CREATE OR REPLACE TRIGGER "trg_notify_new_order" AFTER INSERT ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."notify_owner_new_order"();



CREATE OR REPLACE TRIGGER "trg_notify_reward_redeemed" AFTER INSERT ON "public"."loyalty_transactions" FOR EACH ROW EXECUTE FUNCTION "public"."notify_owner_reward_redeemed"();



CREATE OR REPLACE TRIGGER "trg_orders_touch" BEFORE UPDATE ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "trg_staff_codes_touch" BEFORE UPDATE ON "public"."cafe_staff_codes" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "update_customer_feedback_updated_at" BEFORE UPDATE ON "public"."customer_feedback" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_operational_alerts_updated_at" BEFORE UPDATE ON "public"."operational_alerts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_tables_updated_at" BEFORE UPDATE ON "public"."tables" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



ALTER TABLE ONLY "public"."activity_logs"
    ADD CONSTRAINT "activity_logs_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cafes"
    ADD CONSTRAINT "cafes_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cash_collections"
    ADD CONSTRAINT "cash_collections_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id");



ALTER TABLE ONLY "public"."cash_collections"
    ADD CONSTRAINT "cash_collections_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id");



ALTER TABLE ONLY "public"."cash_collections"
    ADD CONSTRAINT "cash_collections_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_reference_booking_id_fkey" FOREIGN KEY ("reference_booking_id") REFERENCES "public"."bookings"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_reference_order_id_fkey" FOREIGN KEY ("reference_order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."customer_favorites"
    ADD CONSTRAINT "customer_favorites_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_favorites"
    ADD CONSTRAINT "customer_favorites_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_favorites"
    ADD CONSTRAINT "customer_favorites_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."customer_feedback"
    ADD CONSTRAINT "customer_feedback_responded_by_fkey" FOREIGN KEY ("responded_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."customer_visits"
    ADD CONSTRAINT "customer_visits_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kds_devices"
    ADD CONSTRAINT "kds_devices_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kds_pairing_attempts"
    ADD CONSTRAINT "kds_pairing_attempts_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."loyalty_memberships"
    ADD CONSTRAINT "loyalty_memberships_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."loyalty_memberships"
    ADD CONSTRAINT "loyalty_memberships_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."loyalty_rewards"
    ADD CONSTRAINT "loyalty_rewards_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."loyalty_transactions"
    ADD CONSTRAINT "loyalty_transactions_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."loyalty_transactions"
    ADD CONSTRAINT "loyalty_transactions_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."menu_items"
    ADD CONSTRAINT "menu_items_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."operational_alerts"
    ADD CONSTRAINT "operational_alerts_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."operational_alerts"
    ADD CONSTRAINT "operational_alerts_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_modified_by_fkey" FOREIGN KEY ("modified_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_original_order_id_fkey" FOREIGN KEY ("original_order_id") REFERENCES "public"."orders"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_paid_collected_by_fkey" FOREIGN KEY ("paid_collected_by") REFERENCES "public"."profiles"("user_id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_ready_by_fkey" FOREIGN KEY ("ready_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_refunded_by_fkey" FOREIGN KEY ("refunded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_split_parent_id_fkey" FOREIGN KEY ("split_parent_id") REFERENCES "public"."orders"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_referred_by_fkey" FOREIGN KEY ("referred_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referred_id_fkey" FOREIGN KEY ("referred_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referrer_id_fkey" FOREIGN KEY ("referrer_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reward_redemptions"
    ADD CONSTRAINT "reward_redemptions_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reward_redemptions"
    ADD CONSTRAINT "reward_redemptions_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reward_redemptions"
    ADD CONSTRAINT "reward_redemptions_reward_id_fkey" FOREIGN KEY ("reward_id") REFERENCES "public"."loyalty_rewards"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."security_audit_log"
    ADD CONSTRAINT "security_audit_log_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id");



ALTER TABLE ONLY "public"."security_audit_log"
    ADD CONSTRAINT "security_audit_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."split_bills"
    ADD CONSTRAINT "split_bills_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."split_bills"
    ADD CONSTRAINT "split_bills_original_order_id_fkey" FOREIGN KEY ("original_order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."split_bills"
    ADD CONSTRAINT "split_bills_split_order_id_fkey" FOREIGN KEY ("split_order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_breaks"
    ADD CONSTRAINT "staff_breaks_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "public"."staff_shifts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_performance_snapshots"
    ADD CONSTRAINT "staff_performance_snapshots_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_performance_snapshots"
    ADD CONSTRAINT "staff_performance_snapshots_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tables"
    ADD CONSTRAINT "tables_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tables"
    ADD CONSTRAINT "tables_current_booking_id_fkey" FOREIGN KEY ("current_booking_id") REFERENCES "public"."bookings"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tables"
    ADD CONSTRAINT "tables_current_order_id_fkey" FOREIGN KEY ("current_order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



CREATE POLICY "Authorized staff can manage cash drawer" ON "public"."cash_drawer_transactions" USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "cash_drawer_transactions"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"()) AND ("cafe_staff"."role" = ANY (ARRAY['owner'::"public"."app_role", 'manager'::"public"."app_role", 'cashier'::"public"."app_role"]))))));



CREATE POLICY "Customers can delete own favorites" ON "public"."customer_favorites" FOR DELETE USING (("auth"."uid"() = "customer_id"));



CREATE POLICY "Customers can insert own favorites" ON "public"."customer_favorites" FOR INSERT WITH CHECK (("auth"."uid"() = "customer_id"));



CREATE POLICY "Customers can insert own feedback" ON "public"."customer_feedback" FOR INSERT WITH CHECK (("auth"."uid"() = "customer_id"));



CREATE POLICY "Customers can join waitlist" ON "public"."bookings" FOR INSERT WITH CHECK ((("auth"."uid"() = "customer_user_id") AND ("status" = 'pending'::"public"."booking_status") AND ("waitlist_position" IS NOT NULL)));



CREATE POLICY "Customers can modify their own orders" ON "public"."orders" FOR UPDATE USING ((("auth"."uid"() = "customer_user_id") AND ("status" = 'placed'::"public"."order_status") AND "public"."can_modify_order"("id")));



CREATE POLICY "Customers can update own feedback" ON "public"."customer_feedback" FOR UPDATE USING (("auth"."uid"() = "customer_id")) WITH CHECK (("auth"."uid"() = "customer_id"));



CREATE POLICY "Customers can view own favorites" ON "public"."customer_favorites" FOR SELECT USING (("auth"."uid"() = "customer_id"));



CREATE POLICY "Customers can view own feedback" ON "public"."customer_feedback" FOR SELECT USING ((("auth"."uid"() = "customer_id") OR (EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "customer_feedback"."cafe_id"))))));



CREATE POLICY "Customers can view own visits" ON "public"."customer_visits" FOR SELECT USING ((("auth"."uid"())::"text" = "customer_id"));



CREATE POLICY "Owner/staff can view visits for their cafe" ON "public"."customer_visits" FOR SELECT USING (((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."user_id" = "auth"."uid"()) AND ("cafe_staff"."cafe_id" = "customer_visits"."cafe_id")))) OR (EXISTS ( SELECT 1
   FROM "public"."cafes"
  WHERE (("cafes"."id" = "customer_visits"."cafe_id") AND ("cafes"."owner_user_id" = "auth"."uid"()))))));



CREATE POLICY "Owners and managers can manage operational alerts" ON "public"."operational_alerts" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "operational_alerts"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"()) AND ("cafe_staff"."role" = ANY (ARRAY['owner'::"public"."app_role", 'manager'::"public"."app_role"]))))));



CREATE POLICY "Owners and managers can manage tables" ON "public"."tables" USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "tables"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"()) AND ("cafe_staff"."role" = ANY (ARRAY['owner'::"public"."app_role", 'manager'::"public"."app_role"]))))));



CREATE POLICY "Owners can see all collections" ON "public"."cash_collections" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "Staff can create split bills" ON "public"."split_bills" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" IN ( SELECT "orders"."cafe_id"
           FROM "public"."orders"
          WHERE ("orders"."id" = "split_bills"."original_order_id")))))));



CREATE POLICY "Staff can manage waitlist" ON "public"."bookings" USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "bookings"."cafe_id") AND ("sa"."role" = ANY (ARRAY['owner'::"public"."app_role", 'manager'::"public"."app_role", 'cashier'::"public"."app_role"]))))));



CREATE POLICY "Staff can respond to feedback" ON "public"."customer_feedback" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "customer_feedback"."cafe_id")))));



CREATE POLICY "Staff can see their own collections" ON "public"."cash_collections" FOR SELECT USING (("staff_id" = "auth"."uid"()));



CREATE POLICY "Staff can update operational alerts" ON "public"."operational_alerts" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "operational_alerts"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"())))));



CREATE POLICY "Staff can update referrals for their cafe" ON "public"."referrals" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "referrals"."cafe_id")))));



CREATE POLICY "Staff can view cash drawer transactions" ON "public"."cash_drawer_transactions" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "cash_drawer_transactions"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"())))));



CREATE POLICY "Staff can view favorites for their cafe" ON "public"."customer_favorites" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "customer_favorites"."cafe_id")))));



CREATE POLICY "Staff can view feedback for their cafe" ON "public"."customer_feedback" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "customer_feedback"."cafe_id")))));



CREATE POLICY "Staff can view operational alerts" ON "public"."operational_alerts" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "operational_alerts"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"())))));



CREATE POLICY "Staff can view tables" ON "public"."tables" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."cafe_staff"
  WHERE (("cafe_staff"."cafe_id" = "tables"."cafe_id") AND ("cafe_staff"."user_id" = "auth"."uid"())))));



CREATE POLICY "Staff can view their own performance" ON "public"."staff_performance_snapshots" FOR SELECT USING ((("staff_id" = "auth"."uid"()) OR (EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "staff_performance_snapshots"."cafe_id") AND ("sa"."role" = ANY (ARRAY['owner'::"public"."app_role", 'manager'::"public"."app_role"])))))));



CREATE POLICY "Users can insert own referrals" ON "public"."referrals" FOR INSERT WITH CHECK (("auth"."uid"() = "referrer_id"));



CREATE POLICY "Users can view own referrals" ON "public"."referrals" FOR SELECT USING ((("auth"."uid"() = "referrer_id") OR ("auth"."uid"() = "referred_id") OR (EXISTS ( SELECT 1
   FROM "public"."cafe_staff" "sa"
  WHERE (("sa"."user_id" = "auth"."uid"()) AND ("sa"."cafe_id" = "referrals"."cafe_id"))))));



CREATE POLICY "Users can view split bills for their orders" ON "public"."split_bills" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "split_bills"."original_order_id") AND (("o"."customer_user_id" = "auth"."uid"()) OR ("o"."cafe_id" IN ( SELECT "cafe_staff"."cafe_id"
           FROM "public"."cafe_staff"
          WHERE ("cafe_staff"."user_id" = "auth"."uid"()))))))));



ALTER TABLE "public"."activity_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "activity_owner_read" ON "public"."activity_logs" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



ALTER TABLE "public"."bookings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "bookings_insert" ON "public"."bookings" FOR INSERT WITH CHECK (("auth"."uid"() = "customer_user_id"));



CREATE POLICY "bookings_read" ON "public"."bookings" FOR SELECT USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "bookings_staff_read" ON "public"."bookings" FOR SELECT USING ("public"."is_active_cafe_staff"("auth"."uid"(), "cafe_id"));



CREATE POLICY "bookings_update" ON "public"."bookings" FOR UPDATE USING (("public"."is_cafe_owner"("auth"."uid"(), "cafe_id") OR ("auth"."uid"() = "customer_user_id")));



CREATE POLICY "breaks_owner_read" ON "public"."staff_breaks" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "breaks_self_insert" ON "public"."staff_breaks" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "breaks_self_read" ON "public"."staff_breaks" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "breaks_self_update" ON "public"."staff_breaks" FOR UPDATE USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."cafe_staff" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cafe_staff_codes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cafe_staff_owner_delete" ON "public"."cafe_staff" FOR DELETE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "cafe_staff_owner_insert" ON "public"."cafe_staff" FOR INSERT WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "cafe_staff_owner_read" ON "public"."cafe_staff" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "cafe_staff_owner_update" ON "public"."cafe_staff" FOR UPDATE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id")) WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "cafe_staff_self_read" ON "public"."cafe_staff" FOR SELECT USING ((("auth"."uid"() = "user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "cafe_staff_self_update" ON "public"."cafe_staff" FOR UPDATE USING ((("auth"."uid"() = "user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



ALTER TABLE "public"."cafes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cafes_owner_insert" ON "public"."cafes" FOR INSERT WITH CHECK (("auth"."uid"() = "owner_user_id"));



CREATE POLICY "cafes_owner_update" ON "public"."cafes" FOR UPDATE USING (("auth"."uid"() = "owner_user_id"));



CREATE POLICY "cafes_public_read" ON "public"."cafes" FOR SELECT USING (true);



COMMENT ON POLICY "cafes_public_read" ON "public"."cafes" IS 'WARNING: This policy allows public SELECT on all columns including sensitive payment credentials. 
   Consider using cafes_public view or get_public_cafe_info() function for public access.';



ALTER TABLE "public"."cash_collections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cash_drawer_transactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_favorites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_feedback" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_visits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."kds_devices" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "kds_devices_owner_all" ON "public"."kds_devices" USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id")) WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "loyalty_mem_insert" ON "public"."loyalty_memberships" FOR INSERT WITH CHECK (("auth"."uid"() = "customer_user_id"));



CREATE POLICY "loyalty_mem_read" ON "public"."loyalty_memberships" FOR SELECT USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "loyalty_mem_update" ON "public"."loyalty_memberships" FOR UPDATE USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



ALTER TABLE "public"."loyalty_memberships" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."loyalty_rewards" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."loyalty_transactions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "loyalty_txn_owner_insert" ON "public"."loyalty_transactions" FOR INSERT WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "loyalty_txn_read" ON "public"."loyalty_transactions" FOR SELECT USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



ALTER TABLE "public"."menu_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "menu_owner_delete" ON "public"."menu_items" FOR DELETE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "menu_owner_insert" ON "public"."menu_items" FOR INSERT WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "menu_owner_update" ON "public"."menu_items" FOR UPDATE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "menu_public_read" ON "public"."menu_items" FOR SELECT USING (true);



CREATE POLICY "menu_staff_read" ON "public"."menu_items" FOR SELECT USING ("public"."is_active_cafe_staff"("auth"."uid"(), "cafe_id"));



CREATE POLICY "notif_read" ON "public"."notifications" FOR SELECT USING (("auth"."uid"() = "owner_user_id"));



CREATE POLICY "notif_update" ON "public"."notifications" FOR UPDATE USING (("auth"."uid"() = "owner_user_id"));



ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "notifications_staff_read" ON "public"."notifications" FOR SELECT USING ("public"."is_active_cafe_staff"("auth"."uid"(), "cafe_id"));



ALTER TABLE "public"."operational_alerts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."order_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "order_items_insert" ON "public"."order_items" FOR INSERT WITH CHECK ("public"."owns_order"("auth"."uid"(), "order_id"));



CREATE POLICY "order_items_read" ON "public"."order_items" FOR SELECT USING ("public"."owns_order"("auth"."uid"(), "order_id"));



CREATE POLICY "order_items_staff_read" ON "public"."order_items" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "order_items"."order_id") AND "public"."is_active_cafe_staff"("auth"."uid"(), "o"."cafe_id")))));



ALTER TABLE "public"."orders" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "orders_insert_self" ON "public"."orders" FOR INSERT WITH CHECK (("auth"."uid"() = "customer_user_id"));



CREATE POLICY "orders_read" ON "public"."orders" FOR SELECT USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "orders_staff_owner_update" ON "public"."orders" FOR UPDATE USING (("public"."is_cafe_owner"("auth"."uid"(), "cafe_id") OR "public"."is_active_cafe_staff"("auth"."uid"(), "cafe_id")));



CREATE POLICY "orders_staff_read" ON "public"."orders" FOR SELECT USING (("public"."is_active_cafe_staff"("auth"."uid"(), "cafe_id") OR ("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "pay_attempts_owner_read" ON "public"."payment_attempts" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



ALTER TABLE "public"."payment_attempts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_attempts_owner_read" ON "public"."payment_attempts" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "profiles_owner_read" ON "public"."profiles" FOR SELECT USING (("public"."has_role"("auth"."uid"(), 'owner'::"public"."app_role") AND ((EXISTS ( SELECT 1
   FROM "public"."orders"
  WHERE (("orders"."customer_user_id" = "profiles"."user_id") AND ("orders"."cafe_id" IN ( SELECT "cafes"."id"
           FROM "public"."cafes"
          WHERE ("cafes"."owner_user_id" = "auth"."uid"())))))) OR (EXISTS ( SELECT 1
   FROM "public"."bookings"
  WHERE (("bookings"."customer_user_id" = "profiles"."user_id") AND ("bookings"."cafe_id" IN ( SELECT "cafes"."id"
           FROM "public"."cafes"
          WHERE ("cafes"."owner_user_id" = "auth"."uid"())))))))));



CREATE POLICY "profiles_owner_update" ON "public"."profiles" FOR UPDATE USING ("public"."has_role"("auth"."uid"(), 'owner'::"public"."app_role"));



CREATE POLICY "profiles_self_insert" ON "public"."profiles" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "profiles_self_read" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "profiles_self_update" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "profiles_trigger_insert" ON "public"."profiles" FOR INSERT WITH CHECK (true);



CREATE POLICY "redemptions_owner_update" ON "public"."reward_redemptions" FOR UPDATE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "redemptions_read" ON "public"."reward_redemptions" FOR SELECT USING ((("auth"."uid"() = "customer_user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



ALTER TABLE "public"."referrals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reward_redemptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "rewards_owner_delete" ON "public"."loyalty_rewards" FOR DELETE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "rewards_owner_insert" ON "public"."loyalty_rewards" FOR INSERT WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "rewards_owner_update" ON "public"."loyalty_rewards" FOR UPDATE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "rewards_public_read" ON "public"."loyalty_rewards" FOR SELECT USING (true);



CREATE POLICY "shifts_owner_read" ON "public"."staff_shifts" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "shifts_self_insert" ON "public"."staff_shifts" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "shifts_self_read" ON "public"."staff_shifts" FOR SELECT USING ((("auth"."uid"() = "user_id") OR "public"."is_cafe_owner"("auth"."uid"(), "cafe_id")));



CREATE POLICY "shifts_self_update" ON "public"."staff_shifts" FOR UPDATE USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."split_bills" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_breaks" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_codes_owner_delete" ON "public"."cafe_staff_codes" FOR DELETE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "staff_codes_owner_insert" ON "public"."cafe_staff_codes" FOR INSERT WITH CHECK (("public"."is_cafe_owner"("auth"."uid"(), "cafe_id") AND ("created_by" = "auth"."uid"()) AND ("role" = 'runner'::"public"."app_role")));



CREATE POLICY "staff_codes_owner_read" ON "public"."cafe_staff_codes" FOR SELECT USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



CREATE POLICY "staff_codes_owner_update" ON "public"."cafe_staff_codes" FOR UPDATE USING ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id")) WITH CHECK ("public"."is_cafe_owner"("auth"."uid"(), "cafe_id"));



ALTER TABLE "public"."staff_performance_snapshots" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_shifts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tables" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_roles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "user_roles_self_read" ON "public"."user_roles" FOR SELECT USING ((("auth"."uid"() = "user_id") OR "public"."has_role"("auth"."uid"(), 'owner'::"public"."app_role")));



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



GRANT ALL ON FUNCTION "public"."add_to_waitlist"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text", "_special_requests" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."add_to_waitlist"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text", "_special_requests" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."add_to_waitlist"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text", "_special_requests" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."adjust_loyalty_points"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_points" integer, "_note" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."adjust_loyalty_points"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_points" integer, "_note" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."adjust_loyalty_points"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_points" integer, "_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."advance_order_workflow"("_order_id" "uuid", "_next_status" "public"."order_status") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."advance_order_workflow"("_order_id" "uuid", "_next_status" "public"."order_status") TO "authenticated";
GRANT ALL ON FUNCTION "public"."advance_order_workflow"("_order_id" "uuid", "_next_status" "public"."order_status") TO "service_role";



GRANT ALL ON FUNCTION "public"."approve_redemption"("_redemption_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."approve_redemption"("_redemption_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."approve_redemption"("_redemption_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."approve_redemption_by_code"("_cafe_id" "uuid", "_code" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."approve_redemption_by_code"("_cafe_id" "uuid", "_code" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."approve_redemption_by_code"("_cafe_id" "uuid", "_code" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."can_modify_order"("order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."can_modify_order"("order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_modify_order"("order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."can_user_act_on"("_user_id" "uuid", "_cafe_id" "uuid", "_action" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."can_user_act_on"("_user_id" "uuid", "_cafe_id" "uuid", "_action" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_user_act_on"("_user_id" "uuid", "_cafe_id" "uuid", "_action" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_work_order_status"("_user_id" "uuid", "_cafe_id" "uuid", "_status" "public"."order_status") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_work_order_status"("_user_id" "uuid", "_cafe_id" "uuid", "_status" "public"."order_status") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_work_order_status"("_user_id" "uuid", "_cafe_id" "uuid", "_status" "public"."order_status") TO "service_role";



GRANT ALL ON FUNCTION "public"."cancel_order_by_customer"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."cancel_order_by_customer"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_order_by_customer"("_order_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cancel_order_by_staff"("_order_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_order_by_staff"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_order_by_staff"("_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."check_order_rate_limit"("p_user_id" "uuid", "p_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."check_rate_limit"("_user_id" "uuid", "_cafe_id" "uuid", "_time_window" interval, "_max_attempts" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."check_rate_limit"("_user_id" "uuid", "_cafe_id" "uuid", "_time_window" interval, "_max_attempts" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."check_rate_limit"("_user_id" "uuid", "_cafe_id" "uuid", "_time_window" interval, "_max_attempts" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."check_slot_availability"("_cafe_id" "uuid", "_date" "date", "_time" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."check_slot_availability"("_cafe_id" "uuid", "_date" "date", "_time" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."check_slot_availability"("_cafe_id" "uuid", "_date" "date", "_time" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_old_analytics_data"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_old_analytics_data"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_old_analytics_data"() TO "service_role";



GRANT ALL ON FUNCTION "public"."clock_in"() TO "anon";
GRANT ALL ON FUNCTION "public"."clock_in"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."clock_in"() TO "service_role";



GRANT ALL ON FUNCTION "public"."clock_out"("_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."clock_out"("_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."clock_out"("_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."close_cash_drawer"("_cafe_id" "uuid", "_closing_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."close_cash_drawer"("_cafe_id" "uuid", "_closing_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."close_cash_drawer"("_cafe_id" "uuid", "_closing_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."complete_referral"("referral_id" "uuid", "cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."complete_referral"("referral_id" "uuid", "cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_referral"("referral_id" "uuid", "cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_booking_atomic"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_booking_date" "date", "_booking_time" "text", "_persons" integer, "_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_booking_atomic"("p_cafe_id" "uuid", "p_customer_user_id" "uuid", "p_customer_name" "text", "p_customer_phone" "text", "p_booking_date" "date", "p_booking_time" time without time zone, "p_persons" integer, "p_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."create_operational_alert"("_cafe_id" "uuid", "_alert_type" character varying, "_severity" character varying, "_title" character varying, "_description" "text", "_metadata" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."create_operational_alert"("_cafe_id" "uuid", "_alert_type" character varying, "_severity" character varying, "_title" character varying, "_description" "text", "_metadata" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_operational_alert"("_cafe_id" "uuid", "_alert_type" character varying, "_severity" character varying, "_title" character varying, "_description" "text", "_metadata" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."debug_owner_analytics"("_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."debug_owner_analytics"("_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."debug_owner_analytics"("_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."deny_order_cancellation"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."deny_order_cancellation"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."deny_order_cancellation"("_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."deny_refund_request"("_order_id" "uuid", "_reason" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."deny_refund_request"("_order_id" "uuid", "_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."deny_refund_request"("_order_id" "uuid", "_reason" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."discover_cafes"() TO "anon";
GRANT ALL ON FUNCTION "public"."discover_cafes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."discover_cafes"() TO "service_role";



GRANT ALL ON FUNCTION "public"."end_break"() TO "anon";
GRANT ALL ON FUNCTION "public"."end_break"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."end_break"() TO "service_role";



GRANT ALL ON FUNCTION "public"."export_analytics_data"("p_cafe_id" "uuid", "p_export_type" "text", "p_start_date" "date", "p_end_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."export_analytics_data"("p_cafe_id" "uuid", "p_export_type" "text", "p_start_date" "date", "p_end_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."export_analytics_data"("p_cafe_id" "uuid", "p_export_type" "text", "p_start_date" "date", "p_end_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."finalize_order_refund"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."finalize_order_refund"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."finalize_order_refund"("_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_invoice_number"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_invoice_number"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_invoice_number"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_referral_code"("user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."generate_referral_code"("user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_referral_code"("user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_table_qr_code"("table_id" "uuid", "cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."generate_table_qr_code"("table_id" "uuid", "cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_table_qr_code"("table_id" "uuid", "cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_available_tables"("_cafe_id" "uuid", "_persons" integer, "_booking_date" "date", "_booking_time" time without time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."get_available_tables"("_cafe_id" "uuid", "_persons" integer, "_booking_date" "date", "_booking_time" time without time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_available_tables"("_cafe_id" "uuid", "_persons" integer, "_booking_date" "date", "_booking_time" time without time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_booking_analytics_dashboard"("_cafe_id" "uuid", "_days_back" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_booking_analytics_dashboard"("_cafe_id" "uuid", "_days_back" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_booking_analytics_dashboard"("_cafe_id" "uuid", "_days_back" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_cafe_feedback_analytics"("p_cafe_id" "uuid", "p_days" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_cafe_feedback_analytics"("p_cafe_id" "uuid", "p_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_cafe_feedback_analytics"("p_cafe_id" "uuid", "p_days" integer) TO "service_role";



GRANT ALL ON TABLE "public"."cafes" TO "anon";
GRANT ALL ON TABLE "public"."cafes" TO "authenticated";
GRANT ALL ON TABLE "public"."cafes" TO "service_role";



GRANT ALL ON TABLE "public"."cafes_public" TO "anon";
GRANT ALL ON TABLE "public"."cafes_public" TO "authenticated";
GRANT ALL ON TABLE "public"."cafes_public" TO "service_role";



GRANT ALL ON FUNCTION "public"."get_cafe_public"("p_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_cafe_public"("p_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_cafe_public"("p_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_cash_drawer_summary"("_cafe_id" "uuid", "_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_cash_drawer_summary"("_cafe_id" "uuid", "_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_cash_drawer_summary"("_cafe_id" "uuid", "_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_customer_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_customer_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_customer_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_customer_favorites"("p_customer_id" "uuid", "p_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_customer_favorites"("p_customer_id" "uuid", "p_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_customer_favorites"("p_customer_id" "uuid", "p_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_financial_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_financial_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_financial_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_live_ops_board"("_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_live_ops_board"("_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_live_ops_board"("_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_my_staff_stats"("_days" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_staff_stats"("_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_staff_stats"("_days" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_operational_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_operational_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_operational_analytics"("p_cafe_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_order_timer_status"("order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_order_timer_status"("order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_order_timer_status"("order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_owner_analytics"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_owner_analytics"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_owner_analytics"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_payments_dashboard"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_payments_dashboard"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_payments_dashboard"("_cafe_id" "uuid", "_start" "date", "_end" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_public_cafe_info"("cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_public_cafe_info"("cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_public_cafe_info"("cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_realtime_metrics"("p_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_realtime_metrics"("p_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_realtime_metrics"("p_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_staff_leaderboard"("cafe_id" "uuid", "period_days" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_staff_leaderboard"("cafe_id" "uuid", "period_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_staff_leaderboard"("cafe_id" "uuid", "period_days" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_staff_performance"("_cafe_id" "uuid", "_days" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_staff_performance"("_cafe_id" "uuid", "_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_staff_performance"("_cafe_id" "uuid", "_days" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_staff_shifts"("_cafe_id" "uuid", "_days" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_staff_shifts"("_cafe_id" "uuid", "_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_staff_shifts"("_cafe_id" "uuid", "_days" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_waitlist_analytics"("_cafe_id" "uuid", "_start_date" "date", "_end_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_waitlist_analytics"("_cafe_id" "uuid", "_start_date" "date", "_end_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_waitlist_analytics"("_cafe_id" "uuid", "_start_date" "date", "_end_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_user_claimed"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_user_claimed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_user_claimed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_cafe_staff_role"("_user_id" "uuid", "_cafe_id" "uuid", "_role" "public"."app_role") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_cafe_staff_role"("_user_id" "uuid", "_cafe_id" "uuid", "_role" "public"."app_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_cafe_staff_role"("_user_id" "uuid", "_cafe_id" "uuid", "_role" "public"."app_role") TO "service_role";



GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "anon";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "service_role";



GRANT ALL ON FUNCTION "public"."initiate_refund_request"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."initiate_refund_request"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."initiate_refund_request"("_order_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_active_cafe_staff"("_user_id" "uuid", "_cafe_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_active_cafe_staff"("_user_id" "uuid", "_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_active_cafe_staff"("_user_id" "uuid", "_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_cafe_owner"("_user_id" "uuid", "_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_cafe_owner"("_user_id" "uuid", "_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_cafe_owner"("_user_id" "uuid", "_cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_on_shift"("_user_id" "uuid", "_cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_on_shift"("_user_id" "uuid", "_cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_on_shift"("_user_id" "uuid", "_cafe_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."join_staff_with_code"("_code" "text", "_full_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_staff_with_code"("_code" "text", "_full_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_staff_with_code"("_code" "text", "_full_name" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_act_on_order"("_token" "text", "_order_id" "uuid", "_action" "text", "_eta_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."kds_act_on_order"("_token" "text", "_order_id" "uuid", "_action" "text", "_eta_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_act_on_order"("_token" "text", "_order_id" "uuid", "_action" "text", "_eta_minutes" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_get_orders"("_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."kds_get_orders"("_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_get_orders"("_token" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_pair_device"("_cafe_id" "uuid", "_code" "text", "_pin" "text", "_label" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."kds_pair_device"("_cafe_id" "uuid", "_code" "text", "_pin" "text", "_label" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_pair_device"("_cafe_id" "uuid", "_code" "text", "_pin" "text", "_label" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_pair_device_v2"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."kds_pair_device_v2"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_pair_device_v2"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_pair_device_v3"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text", "_identifier" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."kds_pair_device_v3"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text", "_identifier" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_pair_device_v3"("_code" "text", "_pin" "text", "_slug" "text", "_label" "text", "_identifier" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."kds_set_credentials"("_cafe_id" "uuid", "_new_code" "text", "_new_pin" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."kds_set_credentials"("_cafe_id" "uuid", "_new_code" "text", "_new_pin" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kds_set_credentials"("_cafe_id" "uuid", "_new_code" "text", "_new_pin" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."log_security_event"("p_event_type" "text", "p_details" "jsonb", "p_ip_address" "inet", "p_user_agent" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."log_security_event"("p_event_type" "text", "p_details" "jsonb", "p_ip_address" "inet", "p_user_agent" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."log_security_event"("p_event_type" "text", "p_details" "jsonb", "p_ip_address" "inet", "p_user_agent" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."manager_reassign_order"("_order_id" "uuid", "_new_assignee" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."manager_reassign_order"("_order_id" "uuid", "_new_assignee" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."manager_reassign_order"("_order_id" "uuid", "_new_assignee" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."mark_order_paid"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."mark_order_paid"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_order_paid"("_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."merge_guest_into_user"("_new_user_id" "uuid", "_email" "text", "_phone" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."merge_guest_into_user"("_new_user_id" "uuid", "_email" "text", "_phone" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."merge_guest_into_user"("_new_user_id" "uuid", "_email" "text", "_phone" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."modify_order"("order_id" "uuid", "new_items" "jsonb", "modification_reason" "text", "modified_by_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."modify_order"("order_id" "uuid", "new_items" "jsonb", "modification_reason" "text", "modified_by_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."modify_order"("order_id" "uuid", "new_items" "jsonb", "modification_reason" "text", "modified_by_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_owner_new_booking"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_owner_new_booking"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_owner_new_booking"() TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_owner_new_order"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_owner_new_order"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_owner_new_order"() TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_owner_reward_redeemed"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_owner_reward_redeemed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_owner_reward_redeemed"() TO "service_role";



GRANT ALL ON FUNCTION "public"."open_cash_drawer"("_cafe_id" "uuid", "_opening_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."open_cash_drawer"("_cafe_id" "uuid", "_opening_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."open_cash_drawer"("_cafe_id" "uuid", "_opening_amount" numeric, "_staff_user_id" "uuid", "_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."owns_order"("_user_id" "uuid", "_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."owns_order"("_user_id" "uuid", "_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."owns_order"("_user_id" "uuid", "_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."pause_order_timer"("order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."pause_order_timer"("order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pause_order_timer"("order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text", "p_table_no" "text", "p_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text", "p_table_no" "text", "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."place_order"("p_cafe_id" "uuid", "p_items" "jsonb", "p_payment_method" "text", "p_table_no" "text", "p_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "public"."order_source", "_table_no" "text", "_items" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "public"."order_source", "_table_no" "text", "_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "public"."order_source", "_table_no" "text", "_items" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb", "_login_session_id" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb", "_login_session_id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."place_order_and_update_loyalty"("_cafe_id" "uuid", "_customer_user_id" "uuid", "_customer_name" "text", "_customer_phone" "text", "_notes" "text", "_source" "text", "_table_no" "text", "_items" "jsonb", "_login_session_id" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."promote_waitlist_booking"("_booking_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."promote_waitlist_booking"("_booking_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."promote_waitlist_booking"("_booking_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text", "_paid_amount_paise" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text", "_paid_amount_paise" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_payment_capture"("_order_id" "uuid", "_method" "text", "_rzp_order_id" "text", "_rzp_payment_id" "text", "_rzp_signature" "text", "_paid_amount_paise" bigint) TO "service_role";



GRANT ALL ON FUNCTION "public"."record_payment_refund"("_order_id" "uuid", "_refund_id" "text", "_amount" numeric) TO "anon";
GRANT ALL ON FUNCTION "public"."record_payment_refund"("_order_id" "uuid", "_refund_id" "text", "_amount" numeric) TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_payment_refund"("_order_id" "uuid", "_refund_id" "text", "_amount" numeric) TO "service_role";



GRANT ALL ON FUNCTION "public"."record_staff_performance_snapshot"("staff_id" "uuid", "cafe_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."record_staff_performance_snapshot"("staff_id" "uuid", "cafe_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_staff_performance_snapshot"("staff_id" "uuid", "cafe_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."redeem_reward"("_reward_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."redeem_reward"("_reward_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."redeem_reward"("_reward_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."refresh_cafe_analytics"() TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_cafe_analytics"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."refresh_cafe_analytics"() TO "service_role";



GRANT ALL ON FUNCTION "public"."refresh_cafe_daily_metrics"() TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_cafe_daily_metrics"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."refresh_cafe_daily_metrics"() TO "service_role";



GRANT ALL ON FUNCTION "public"."refund_order"("_order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."refund_order"("_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."refund_order"("_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."resolve_operational_alert"("_alert_id" "uuid", "_resolved_by" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."resolve_operational_alert"("_alert_id" "uuid", "_resolved_by" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."resolve_operational_alert"("_alert_id" "uuid", "_resolved_by" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."resume_order_timer"("order_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."resume_order_timer"("order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."resume_order_timer"("order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."role_on_shift_count"("_cafe_id" "uuid", "_role" "public"."app_role") TO "anon";
GRANT ALL ON FUNCTION "public"."role_on_shift_count"("_cafe_id" "uuid", "_role" "public"."app_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."role_on_shift_count"("_cafe_id" "uuid", "_role" "public"."app_role") TO "service_role";



GRANT ALL ON FUNCTION "public"."send_booking_reminder"("_booking_id" "uuid", "_reminder_type" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."send_booking_reminder"("_booking_id" "uuid", "_reminder_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."send_booking_reminder"("_booking_id" "uuid", "_reminder_type" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_order_eta"("_order_id" "uuid", "_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."set_order_eta"("_order_id" "uuid", "_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_order_eta"("_order_id" "uuid", "_minutes" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."set_payment_method"("_order_id" "uuid", "_method" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."set_payment_method"("_order_id" "uuid", "_method" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_payment_method"("_order_id" "uuid", "_method" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_staff_break"("_on_break" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."set_staff_break"("_on_break" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_staff_break"("_on_break" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."simulate_payment"("_order_id" "uuid", "_outcome" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."simulate_payment"("_order_id" "uuid", "_outcome" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."simulate_payment"("_order_id" "uuid", "_outcome" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."split_bill"("order_id" "uuid", "split_type" "text", "split_details" "jsonb", "user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."split_bill"("order_id" "uuid", "split_type" "text", "split_details" "jsonb", "user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."split_bill"("order_id" "uuid", "split_type" "text", "split_details" "jsonb", "user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."split_order"("order_id" "uuid", "split_instructions" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."split_order"("order_id" "uuid", "split_instructions" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."split_order"("order_id" "uuid", "split_instructions" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."start_break"() TO "anon";
GRANT ALL ON FUNCTION "public"."start_break"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."start_break"() TO "service_role";



GRANT ALL ON FUNCTION "public"."start_order_timer"("order_id" "uuid", "expected_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."start_order_timer"("order_id" "uuid", "expected_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."start_order_timer"("order_id" "uuid", "expected_minutes" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_order_status"("_order_id" "uuid", "_status" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."update_order_status"("_order_id" "uuid", "_status" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_order_status"("_order_id" "uuid", "_status" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_table_status"("_table_id" "uuid", "_status" "public"."table_status", "_order_id" "uuid", "_booking_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."update_table_status"("_table_id" "uuid", "_status" "public"."table_status", "_order_id" "uuid", "_booking_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_table_status"("_table_id" "uuid", "_status" "public"."table_status", "_order_id" "uuid", "_booking_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";



GRANT ALL ON TABLE "public"."activity_logs" TO "anon";
GRANT ALL ON TABLE "public"."activity_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."activity_logs" TO "service_role";



GRANT ALL ON TABLE "public"."bookings" TO "anon";
GRANT ALL ON TABLE "public"."bookings" TO "authenticated";
GRANT ALL ON TABLE "public"."bookings" TO "service_role";



GRANT ALL ON TABLE "public"."orders" TO "anon";
GRANT ALL ON TABLE "public"."orders" TO "authenticated";
GRANT ALL ON TABLE "public"."orders" TO "service_role";



GRANT ALL ON TABLE "public"."cafe_daily_metrics" TO "anon";
GRANT ALL ON TABLE "public"."cafe_daily_metrics" TO "authenticated";
GRANT ALL ON TABLE "public"."cafe_daily_metrics" TO "service_role";



GRANT ALL ON TABLE "public"."cafe_staff" TO "anon";
GRANT ALL ON TABLE "public"."cafe_staff" TO "authenticated";
GRANT ALL ON TABLE "public"."cafe_staff" TO "service_role";



GRANT ALL ON TABLE "public"."cafe_staff_codes" TO "anon";
GRANT ALL ON TABLE "public"."cafe_staff_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."cafe_staff_codes" TO "service_role";



GRANT ALL ON TABLE "public"."cash_collections" TO "anon";
GRANT ALL ON TABLE "public"."cash_collections" TO "authenticated";
GRANT ALL ON TABLE "public"."cash_collections" TO "service_role";



GRANT ALL ON TABLE "public"."cash_drawer_transactions" TO "anon";
GRANT ALL ON TABLE "public"."cash_drawer_transactions" TO "authenticated";
GRANT ALL ON TABLE "public"."cash_drawer_transactions" TO "service_role";



GRANT ALL ON TABLE "public"."customer_favorites" TO "anon";
GRANT ALL ON TABLE "public"."customer_favorites" TO "authenticated";
GRANT ALL ON TABLE "public"."customer_favorites" TO "service_role";



GRANT ALL ON TABLE "public"."customer_feedback" TO "anon";
GRANT ALL ON TABLE "public"."customer_feedback" TO "authenticated";
GRANT ALL ON TABLE "public"."customer_feedback" TO "service_role";



GRANT ALL ON TABLE "public"."customer_visits" TO "anon";
GRANT ALL ON TABLE "public"."customer_visits" TO "authenticated";
GRANT ALL ON TABLE "public"."customer_visits" TO "service_role";



GRANT ALL ON TABLE "public"."kds_devices" TO "anon";
GRANT ALL ON TABLE "public"."kds_devices" TO "authenticated";
GRANT ALL ON TABLE "public"."kds_devices" TO "service_role";



GRANT ALL ON TABLE "public"."kds_pairing_attempts" TO "anon";
GRANT ALL ON TABLE "public"."kds_pairing_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."kds_pairing_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."loyalty_memberships" TO "anon";
GRANT ALL ON TABLE "public"."loyalty_memberships" TO "authenticated";
GRANT ALL ON TABLE "public"."loyalty_memberships" TO "service_role";



GRANT ALL ON TABLE "public"."loyalty_rewards" TO "anon";
GRANT ALL ON TABLE "public"."loyalty_rewards" TO "authenticated";
GRANT ALL ON TABLE "public"."loyalty_rewards" TO "service_role";



GRANT ALL ON TABLE "public"."loyalty_transactions" TO "anon";
GRANT ALL ON TABLE "public"."loyalty_transactions" TO "authenticated";
GRANT ALL ON TABLE "public"."loyalty_transactions" TO "service_role";



GRANT ALL ON TABLE "public"."menu_items" TO "anon";
GRANT ALL ON TABLE "public"."menu_items" TO "authenticated";
GRANT ALL ON TABLE "public"."menu_items" TO "service_role";



GRANT ALL ON TABLE "public"."mv_cafe_daily_stats" TO "anon";
GRANT ALL ON TABLE "public"."mv_cafe_daily_stats" TO "authenticated";
GRANT ALL ON TABLE "public"."mv_cafe_daily_stats" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."operational_alerts" TO "anon";
GRANT ALL ON TABLE "public"."operational_alerts" TO "authenticated";
GRANT ALL ON TABLE "public"."operational_alerts" TO "service_role";



GRANT ALL ON TABLE "public"."order_items" TO "anon";
GRANT ALL ON TABLE "public"."order_items" TO "authenticated";
GRANT ALL ON TABLE "public"."order_items" TO "service_role";



GRANT ALL ON TABLE "public"."payment_attempts" TO "anon";
GRANT ALL ON TABLE "public"."payment_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."referrals" TO "anon";
GRANT ALL ON TABLE "public"."referrals" TO "authenticated";
GRANT ALL ON TABLE "public"."referrals" TO "service_role";



GRANT ALL ON TABLE "public"."reward_redemptions" TO "anon";
GRANT ALL ON TABLE "public"."reward_redemptions" TO "authenticated";
GRANT ALL ON TABLE "public"."reward_redemptions" TO "service_role";



GRANT ALL ON TABLE "public"."security_audit_log" TO "anon";
GRANT ALL ON TABLE "public"."security_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."security_audit_log" TO "service_role";



GRANT ALL ON TABLE "public"."split_bills" TO "anon";
GRANT ALL ON TABLE "public"."split_bills" TO "authenticated";
GRANT ALL ON TABLE "public"."split_bills" TO "service_role";



GRANT ALL ON TABLE "public"."staff_breaks" TO "anon";
GRANT ALL ON TABLE "public"."staff_breaks" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_breaks" TO "service_role";



GRANT ALL ON TABLE "public"."staff_performance_metrics" TO "anon";
GRANT ALL ON TABLE "public"."staff_performance_metrics" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_performance_metrics" TO "service_role";



GRANT ALL ON TABLE "public"."staff_performance_snapshots" TO "anon";
GRANT ALL ON TABLE "public"."staff_performance_snapshots" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_performance_snapshots" TO "service_role";



GRANT ALL ON TABLE "public"."staff_shifts" TO "anon";
GRANT ALL ON TABLE "public"."staff_shifts" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_shifts" TO "service_role";



GRANT ALL ON TABLE "public"."tables" TO "anon";
GRANT ALL ON TABLE "public"."tables" TO "authenticated";
GRANT ALL ON TABLE "public"."tables" TO "service_role";



GRANT ALL ON TABLE "public"."user_roles" TO "anon";
GRANT ALL ON TABLE "public"."user_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."user_roles" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







A new version of Supabase CLI is available: v2.100.0 (currently installed v2.98.2)
We recommend updating regularly for new features and bug fixes: https://supabase.com/docs/guides/cli/getting-started#updating-the-supabase-cli
