-- ============================================================================
-- Backend v2 — Migration 03: server-side order idempotency
-- ============================================================================
-- Audit 2026-09-29: place_order_and_update_loyalty had NO idempotency key. The
-- only duplicate-order guard lived in the browser (src/services/orderService.ts,
-- an in-memory 4s window) and it explicitly DELETED its own guard on failure:
--
--   } catch (e) {
--     recentSubmits.delete(key);   // a lost-response retry is explicitly allowed
--     throw e;
--   }
--
-- So the exact failure mode a real user hits — the RPC commits but the
-- response is lost (mobile drop, killed tab) — produced a SECOND real order on
-- retry. check_order_rate_limit capped the blast radius at 5/minute, which
-- bounds it but does not prevent it.
--
-- Fix: an optional _idempotency_key. When present, a retry returns the
-- original order instead of creating a duplicate. Backed by a unique index so
-- the guarantee holds under concurrent submission, not just sequentially.
-- The key is optional so existing callers and edge paths keep working
-- unchanged; the browser will start sending it.
-- ============================================================================

alter table public.orders add column if not exists idempotency_key uuid;

-- Partial unique index: NULL keys (every pre-existing order, and any caller
-- that omits the argument) are unaffected — Postgres treats NULLs as distinct.
create unique index if not exists orders_idempotency_key_uniq
  on public.orders (customer_user_id, idempotency_key)
  where idempotency_key is not null;

-- Adding _idempotency_key changes the signature, so CREATE OR REPLACE would
-- silently CREATE A SECOND OVERLOAD instead of replacing the 9-arg version
-- (Postgres matches on the full argument list). Both then exist and every
-- caller fails with "place_order_and_update_loyalty(...) is not unique".
-- Drop the old signature explicitly first.
drop function if exists public.place_order_and_update_loyalty(
  uuid, uuid, text, text, text, text, text, jsonb, text
);

create or replace function public.place_order_and_update_loyalty(
  _cafe_id uuid, _customer_user_id uuid, _customer_name text, _customer_phone text,
  _notes text, _source text, _table_no text,
  _items jsonb, _login_session_id text default null,
  _idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _order_id uuid; _subtotal numeric := 0; _tax_rate numeric := 0;
  _tax_amount numeric := 0; _total numeric := 0; _accept_online boolean;
  _ppc numeric := 0; _earned integer := 0; _line jsonb; _item record; _qty integer;
  _src public.order_source;
  _existing record;
begin
  _src := coalesce(_source::public.order_source, 'app'::public.order_source);

  perform public.check_order_rate_limit(_customer_user_id, _cafe_id);

  if (select auth.uid()) is null or (select auth.uid()) != _customer_user_id then
    raise exception 'Not authorised' using errcode = 'insufficient_privilege';
  end if;

  -- Idempotent replay: this key already produced an order. Return it verbatim
  -- so the client's retry resolves to the order it already has. Checked BEFORE
  -- the rate limit is meaningful work and before any insert.
  if _idempotency_key is not null then
    select id, subtotal, tax_amount, total_amount, earned_points into _existing
    from public.orders
    where customer_user_id = _customer_user_id and idempotency_key = _idempotency_key;
    if found then
      return jsonb_build_object('id', _existing.id, 'subtotal', _existing.subtotal,
        'tax_amount', _existing.tax_amount, 'total_amount', _existing.total_amount,
        'earned_points', _existing.earned_points, 'idempotent_replay', true);
    end if;
  end if;

  if jsonb_array_length(_items) = 0 then raise exception 'Cart is empty'; end if;
  select tax_rate, accept_online_orders, points_per_currency
  into _tax_rate, _accept_online, _ppc from public.cafes where id = _cafe_id;
  if _tax_rate is null then raise exception 'Cafe not found'; end if;
  if _accept_online = false and _src != 'table' then raise exception 'Not accepting online orders'; end if;
  create temp table _resolved_items (menu_item_id uuid, name text, price numeric, quantity integer) on commit drop;
  for _line in select * from jsonb_array_elements(_items) loop
    _qty := coalesce((_line->>'quantity')::int, 0);
    if _qty < 1 or _qty > 99 then raise exception 'Invalid quantity'; end if;
    select id, name, price, available, cafe_id into _item from public.menu_items where id = (_line->>'menu_item_id')::uuid;
    if not found then raise exception 'Item not on menu'; end if;
    if _item.cafe_id != _cafe_id then raise exception 'Item belongs to different cafe'; end if;
    if _item.available = false then raise exception '"%" unavailable', _item.name; end if;
    insert into _resolved_items values (_item.id, _item.name, _item.price, _qty);
    _subtotal := _subtotal + (_item.price * _qty);
  end loop;
  _tax_amount := round((_subtotal * (_tax_rate / 100.0))::numeric, 2);
  _total := _subtotal + _tax_amount;
  _earned := floor(_subtotal * coalesce(_ppc, 0))::int;
  insert into public.orders (cafe_id, customer_user_id, customer_name, customer_phone, notes, source, table_no,
    subtotal, tax_amount, total_amount, earned_points, status, payment_status, login_session_id, idempotency_key)
  values (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes, _src, _table_no,
    _subtotal, _tax_amount, _total, _earned, 'placed', 'pending', _login_session_id, _idempotency_key)
  returning id into _order_id;
  insert into public.order_items (order_id, menu_item_id, name, price, quantity)
  select _order_id, menu_item_id, name, price, quantity from _resolved_items;
  -- One visit per (customer, cafe, sitting session); guest/staff orders skip.
  if _login_session_id is not null then
    insert into public.customer_visits (customer_id, cafe_id, login_session_id)
    values (_customer_user_id, _cafe_id, _login_session_id)
    on conflict (customer_id, cafe_id, login_session_id) do nothing;
  end if;
  return jsonb_build_object('id', _order_id, 'subtotal', _subtotal, 'tax_amount', _tax_amount,
    'total_amount', _total, 'earned_points', _earned);
end $$;

notify pgrst, 'reload schema';
