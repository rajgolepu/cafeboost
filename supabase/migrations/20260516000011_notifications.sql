-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000010_notifications
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'info',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.activity_logs IS 'Logs cafe activities like new orders or bookings.';

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  kind public.notification_kind NOT NULL DEFAULT 'info',
  title TEXT NOT NULL, 
  body TEXT,
  related_id UUID,
  read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.notifications IS 'Stores notifications for cafe owners and staff.';

CREATE INDEX IF NOT EXISTS idx_activity_logs_cafe_id ON public.activity_logs(cafe_id);
CREATE INDEX IF NOT EXISTS idx_notifications_cafe_id ON public.notifications(cafe_id);
CREATE INDEX IF NOT EXISTS idx_notifications_owner_user_id ON public.notifications(owner_user_id);


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.notify_owner_new_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _owner UUID; _is_first BOOLEAN;
BEGIN
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'new_order', 'New order from ' || NEW.customer_name,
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
END $$;
COMMENT ON FUNCTION public.notify_owner_new_order() IS 'Notifies owner and logs activity when a new order is placed.';

CREATE OR REPLACE FUNCTION public.notify_owner_new_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _owner UUID;
BEGIN
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'new_booking', 'New booking from ' || NEW.customer_name,
    NEW.booking_date::TEXT || ' at ' || NEW.booking_time || ' · ' || NEW.persons::TEXT || ' people', NEW.id);
  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (NEW.cafe_id, 'New booking from ' || NEW.customer_name, 'booking');
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.notify_owner_new_booking() IS 'Notifies owner and logs activity when a new booking is made.';

CREATE OR REPLACE FUNCTION public.notify_owner_reward_redeemed()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _owner UUID;
BEGIN
  IF NEW.type <> 'redeemed' THEN RETURN NEW; END IF;
  SELECT owner_user_id INTO _owner FROM public.cafes WHERE id = NEW.cafe_id;
  IF _owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  VALUES (_owner, NEW.cafe_id, 'reward_redeemed', 'Reward redeemed',
    ABS(NEW.points)::TEXT || ' points redeemed', NEW.id);
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.notify_owner_reward_redeemed() IS 'Notifies owner when a customer redeems a loyalty reward.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS activity_owner_read ON public.activity_logs;
CREATE POLICY activity_owner_read ON public.activity_logs FOR SELECT USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY activity_owner_read ON public.activity_logs IS 'Allow cafe owners to read their activity logs.';

DROP POLICY IF EXISTS notif_read ON public.notifications;
CREATE POLICY notif_read ON public.notifications FOR SELECT USING ((select auth.uid()) = owner_user_id);
COMMENT ON POLICY notif_read ON public.notifications IS 'Allow cafe owners to read their notifications.';

DROP POLICY IF EXISTS notifications_staff_read ON public.notifications;
CREATE POLICY notifications_staff_read ON public.notifications FOR SELECT USING (public.is_active_cafe_staff((select auth.uid()), cafe_id));
COMMENT ON POLICY notifications_staff_read ON public.notifications IS 'Allow staff to read cafe notifications.';

DROP POLICY IF EXISTS notif_update ON public.notifications;
CREATE POLICY notif_update ON public.notifications FOR UPDATE USING ((select auth.uid()) = owner_user_id);
COMMENT ON POLICY notif_update ON public.notifications IS 'Allow cafe owners to update their notifications.';


-- ─────────────────────────────────────────────
-- Source: 04_triggers.sql
-- ─────────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_notify_new_order ON public.orders;
CREATE TRIGGER trg_notify_new_order AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.notify_owner_new_order();
COMMENT ON TRIGGER trg_notify_new_order ON public.orders IS 'Trigger to notify owner on new order.';

DROP TRIGGER IF EXISTS trg_notify_new_booking ON public.bookings;
CREATE TRIGGER trg_notify_new_booking AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.notify_owner_new_booking();
COMMENT ON TRIGGER trg_notify_new_booking ON public.bookings IS 'Trigger to notify owner on new booking.';

DROP TRIGGER IF EXISTS trg_notify_reward ON public.loyalty_transactions;
CREATE TRIGGER trg_notify_reward AFTER INSERT ON public.loyalty_transactions FOR EACH ROW EXECUTE FUNCTION public.notify_owner_reward_redeemed();
COMMENT ON TRIGGER trg_notify_reward ON public.loyalty_transactions IS 'Trigger to notify owner on reward redeemed.';


COMMIT;
