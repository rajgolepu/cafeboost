-- Fix missing grant for place_order_and_update_loyalty function
-- Customers cannot place orders because they lack execute permission on this function

-- Grant execute on the 9-argument version (with login_session_id)
GRANT EXECUTE ON FUNCTION public.place_order_and_update_loyalty(
    UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT
) TO authenticated;

-- Grant execute on the 8-argument version (backward compat)
GRANT EXECUTE ON FUNCTION public.place_order_and_update_loyalty(
    UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) TO authenticated;