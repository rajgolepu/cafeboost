-- Round-6 fixes (launch loop):
-- 1. Prod's payment_status enum is missing 'partially_refunded' (migration
--    13 was recorded applied before its file was pushed — the value never
--    landed). IF NOT EXISTS makes this idempotent on both environments.
-- 2. Restore 'cashier' to record_payment_refund's direct-call authorization
--    (migration 18 documented the alignment; migration 16 dropped it).

alter type public.payment_status add value if not exists 'partially_refunded' after 'paid';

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

  -- The claim already reserved this amount; keep the reservation as the new
  -- total (idempotent on retry).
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

  -- Ledger claim: app refunds join the same per-refund ledger the webhook
  -- reconciliation checks, so echoed deliveries can never double-apply.
  insert into public.external_refund_ledger (refund_id, order_id, cafe_id, amount)
  values (_refund_id, _order_id, _o.cafe_id, _new_total)
  on conflict (refund_id) do nothing;

  return jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
end $$;
