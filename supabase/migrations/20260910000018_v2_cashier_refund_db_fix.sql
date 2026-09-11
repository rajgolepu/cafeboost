-- ============================================================================
-- Backend v2 — Migration 18: cashier role in refund RPCs
-- ============================================================================
-- claim_refund_amount and record_payment_refund only allowed owner and manager
-- to call them directly (non-service-role path). The DB's can_user_act_on
-- grants cashier the 'payment' action, and the edge function tenancy.ts was
-- already fixed to include cashier. This migration aligns the DB RPCs with
-- both the permission matrix and the edge function.
--
-- Without this fix: a cashier calling the refund edge function passes the
-- edge-function auth check (tenancy.ts) but then the RPC raises
-- 'Not authorized to refund this order' because the DB check is stricter.
-- ============================================================================

create or replace function public.claim_refund_amount(_order_id uuid, _amount numeric default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _o record;
  _claim numeric;
begin
  if _u is null and not public.is_service_caller() then
    raise exception 'Not signed in';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if not public.is_service_caller() then
    if not (
      public.is_cafe_owner(_u, _o.cafe_id)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'cashier'::public.app_role)
    ) then
      raise exception 'Not authorized to refund this order';
    end if;
  end if;

  if _o.payment_status = 'refunded' then
    raise exception 'Already refunded';
  end if;
  if _o.razorpay_payment_id is null then
    raise exception 'No Razorpay payment to refund';
  end if;

  _claim := coalesce(_amount, _o.total_amount - coalesce(_o.refunded_amount, 0));
  if _claim is null or _claim <= 0 then
    raise exception 'Nothing left to refund on this order';
  end if;
  if coalesce(_o.refunded_amount, 0) + _claim > _o.total_amount + 0.01 then
    raise exception 'Refund total would exceed order total';
  end if;

  update public.orders
  set refunded_amount = coalesce(refunded_amount, 0) + _claim, updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'claim_amount', _claim, 'payment_id', _o.razorpay_payment_id);
end $$;

create or replace function public.record_payment_refund(_order_id uuid, _refund_id text, _amount numeric)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _o record;
  _new_total numeric;
  _fully_refunded boolean;
begin
  if _u is null and not public.is_service_caller() then
    raise exception 'Not signed in';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if not public.is_service_caller() then
    if not (
      public.is_cafe_owner(_u, _o.cafe_id)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'cashier'::public.app_role)
    ) then
      raise exception 'Not authorized to refund this order';
    end if;
  end if;

  _new_total := least(_o.total_amount, coalesce(_o.refunded_amount, 0));
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  update public.orders set
    payment_status = case when _fully_refunded then 'refunded'::public.payment_status else payment_status end,
    refund_id = coalesce(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    refunded_by = coalesce(_u, refunded_by),
    status = case when _fully_refunded then 'cancelled'::public.order_status else status end,
    refund_workflow_status = case when _fully_refunded then 'refunded'::public.refund_status else refund_workflow_status end,
    refund_requested = false,
    updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
end $$;

-- Fix notify_owner_new_order: format total as ₹150 not 150.00
create or replace function public.notify_owner_new_order()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _owner uuid; _is_first boolean;
begin
  select owner_user_id into _owner from public.cafes where id = new.cafe_id;
  if _owner is null then return new; end if;
  insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  values (_owner, new.cafe_id, 'new_order', 'New order from ' || new.customer_name,
    -- Format as whole rupees (no .00) matching Indian convention
    '₹' || round(new.total_amount)::text ||
    case when new.table_no is not null then ' · Table ' || new.table_no else '' end,
    new.id);
  if new.customer_user_id is not null then
    select count(*) = 1 into _is_first from public.orders
    where cafe_id = new.cafe_id and customer_user_id = new.customer_user_id;
    if _is_first then
      insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
      values (_owner, new.cafe_id, 'new_customer', 'New customer joined',
        new.customer_name || ' placed their first order', new.customer_user_id);
    end if;
  end if;
  insert into public.activity_logs (cafe_id, message, kind)
  values (new.cafe_id, 'New order from ' || new.customer_name, 'order');
  return new;
end $$;

notify pgrst, 'reload schema';
