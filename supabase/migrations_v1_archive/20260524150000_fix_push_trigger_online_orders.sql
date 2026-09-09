-- Fix: Push notifications now fire for all new orders (online orders were missed)
-- Previously had WHEN (NEW.payment_method IS NOT NULL) which excluded UPI orders
-- (online UPI orders have payment_method = NULL until Razorpay webhook fires)

DROP TRIGGER IF EXISTS trg_push_new_order ON orders;

CREATE TRIGGER trg_push_new_order
  AFTER INSERT ON orders
  FOR EACH ROW
  EXECUTE FUNCTION public.push_notify_new_order();
