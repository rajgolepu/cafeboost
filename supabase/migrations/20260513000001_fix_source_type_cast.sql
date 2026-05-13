-- Fix type cast issue: _source parameter is TEXT but orders.source expects order_source enum
-- Update the function to properly cast the source parameter

CREATE OR REPLACE FUNCTION public.place_order_and_update_loyalty(
    _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
    _notes TEXT, _source TEXT, _table_no TEXT, _items JSONB, _login_session_id TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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

-- Update 8-arg version as well
CREATE OR REPLACE FUNCTION public.place_order_and_update_loyalty(
    _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
    _notes TEXT, _source TEXT, _table_no TEXT, _items JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    RETURN public.place_order_and_update_loyalty(
        _cafe_id, _customer_user_id, _customer_name, _customer_phone,
        _notes, _source, _table_no, _items, NULL
    );
END;
$$;