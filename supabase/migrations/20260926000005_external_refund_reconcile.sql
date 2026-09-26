-- Reconcile refunds issued OUTSIDE the app (Razorpay dashboard). The
-- payment webhook's refund.processed branch previously called
-- record_payment_refund, which preserves the claim-reserved refunded_amount
-- (correct for app-initiated refunds where claim_refund_amount already
-- bumped it) — for external refunds that meant the webhook was a no-op and
-- the order stayed 'paid' with money already returned (found 2026-09-26).
--
-- record_external_refund(_order_id, _refund_id, _amount): service-only.
-- Adds _amount to refunded_amount (idempotent per refund_id via the
-- payment_attempts log check), flips status on full refund.
create or replace function public.record_external_refund(_order_id uuid, _refund_id text, _amount numeric)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _o record;
  _new_total numeric;
  _fully_refunded boolean;
begin
  if not public.is_service_caller() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  -- Only meaningful for online-paid orders; cash orders have no Razorpay
  -- payment to reconcile.
  if _o.payment_method = 'cash' or _o.payment_status not in ('paid','partially_refunded'::public.payment_status) then
    return jsonb_build_object('id', _o.id, 'refunded', false, 'skipped', true,
      'payment_status', _o.payment_status);
  end if;

  -- Idempotency (two guards):
  --  1. orders.refund_id = _refund_id → this is the app-initiated refund's
  --     own webhook echo: record_payment_refund already applied it (the
  --     claim reserved the amount) — adding again would double-count.
  --  2. payment_attempts.razorpay_refund_id → an earlier delivery of this
  --     same external refund event was already reconciled.
  if _refund_id is not null and _o.refund_id = _refund_id then
    return jsonb_build_object('id', _o.id, 'refunded', true, 'skipped', true, 'reason', 'app refund echo');
  end if;
  if _refund_id is not null and exists (
    select 1 from public.payment_attempts
    where order_id = _order_id and razorpay_refund_id = _refund_id
  ) then
    return jsonb_build_object('id', _o.id, 'refunded', true, 'skipped', true, 'reason', 'already applied');
  end if;

  _new_total := least(
    _o.total_amount,
    coalesce(_o.refunded_amount, 0) + greatest(coalesce(_amount, 0), 0)
  );
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  update public.orders set
    payment_status = case when _fully_refunded then 'refunded'::public.payment_status
                          else 'partially_refunded'::public.payment_status end,
    refund_id = coalesce(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    status = case when _fully_refunded then 'cancelled'::public.order_status else status end,
    refund_workflow_status = case when _fully_refunded then 'refunded'::public.refund_status else refund_workflow_status end,
    updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
end $$;

-- payment_attempts must expose the refund id for the idempotency check;
-- verify the column exists (added by migration 18).
do $$ begin
  if not exists (select 1 from information_schema.columns
    where table_schema='public' and table_name='payment_attempts' and column_name='razorpay_refund_id') then
    alter table public.payment_attempts add column if not exists razorpay_refund_id text;
  end if;
end $$;

grant execute on function public.record_external_refund(uuid, text, numeric) to service_role;
revoke execute on function public.record_external_refund(uuid, text, numeric) from anon, authenticated;
