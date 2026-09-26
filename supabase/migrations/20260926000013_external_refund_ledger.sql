-- Refund reconciliation idempotency, done properly (2026-09-26 round-2 review):
-- the webhook's attempt-log upsert conflicts on (order_id, event,
-- razorpay_payment_id), so a SECOND partial refund on the same payment never
-- got its own attempt row and a replayed older refund could double-apply.
-- record_external_refund now maintains its own per-refund ledger row BEFORE
-- applying (insert-if-absent as the claim), removing it if the apply fails.

create unique index if not exists payment_attempts_refund_uidx
  on public.payment_attempts (razorpay_refund_id)
  where razorpay_refund_id is not null;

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
  _ledger_id uuid;
begin
  if not public.is_service_caller() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if _o.payment_method = 'cash' or _o.payment_status not in ('paid','partially_refunded'::public.payment_status) then
    return jsonb_build_object('id', _o.id, 'refunded', false, 'skipped', true,
      'payment_status', _o.payment_status);
  end if;

  -- Guard 1: app-refund echo — record_payment_refund already applied it
  -- (the claim reserved the amount); adding again would double-count.
  if _refund_id is not null and _o.refund_id = _refund_id then
    return jsonb_build_object('id', _o.id, 'refunded', true, 'skipped', true, 'reason', 'app refund echo');
  end if;

  -- Guard 2 (per-refund ledger claim): insert our ledger row first; a
  -- duplicate refund id (replayed delivery) inserts nothing and skips.
  -- The row is the apply marker — removed if the apply fails, so Razorpay
  -- retries are processed instead of being poisoned.
  insert into public.payment_attempts
    (order_id, cafe_id, event, razorpay_payment_id, razorpay_refund_id, amount, status, raw)
  values
    (_order_id, _o.cafe_id, 'refund.processed', _o.razorpay_payment_id, _refund_id,
     coalesce(_amount, 0), 'applied',
     jsonb_build_object('source', 'record_external_refund', 'refund_id', _refund_id, 'amount', _amount))
  on conflict (razorpay_refund_id) where razorpay_refund_id is not null do nothing
  returning id into _ledger_id;

  if _ledger_id is null then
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

-- The webhook no longer writes the refund attempt row itself (the RPC owns
-- the ledger); it still upserts payment_attempts for OTHER event kinds.
