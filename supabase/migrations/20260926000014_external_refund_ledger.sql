-- Refund reconciliation ledger (2026-09-26 round-3 review): the webhook's
-- shared attempt-log upsert key (order_id, event, razorpay_payment_id)
-- swallowed rows for a second partial refund on the same payment, and the
-- first version of this RPC referenced a nonexistent enum value. The ledger
-- is its own table keyed by refund id, and the RPC claims its ledger row
-- BEFORE applying so replays can never double-count.

create table if not exists public.external_refund_ledger (
  refund_id text primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  cafe_id uuid not null references public.cafes(id) on delete cascade,
  amount numeric not null,
  applied_at timestamptz not null default now()
);

alter table public.external_refund_ledger enable row level security;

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
  _claimed text;
begin
  if not public.is_service_caller() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  -- Cash orders have no Razorpay payment to reconcile; unpaid orders have
  -- nothing received to refund.
  if _o.payment_method = 'cash' or _o.payment_status not in ('paid', 'partially_refunded'::public.payment_status) then
    return jsonb_build_object('id', _o.id, 'refunded', false, 'skipped', true,
      'payment_status', _o.payment_status);
  end if;

  -- Guard 1: app-refund echo — record_payment_refund already applied this
  -- exact refund (its claim reserved the amount).
  if _refund_id is not null and _o.refund_id = _refund_id then
    return jsonb_build_object('id', _o.id, 'refunded', true, 'skipped', true, 'reason', 'already applied');
  end if;

  -- Guard 2 (per-refund ledger claim): claim this refund id before
  -- applying. A replayed delivery claims nothing and skips — regardless of
  -- how many partial refunds the payment has.
  insert into public.external_refund_ledger (refund_id, order_id, cafe_id, amount)
  values (_refund_id, _order_id, _o.cafe_id, coalesce(_amount, 0))
  on conflict (refund_id) do nothing
  returning refund_id into _claimed;
  if _refund_id is not null and _claimed is null then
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

-- Crash-safety law: grant + in-body service guard (never REVOKE-only).
grant execute on function public.record_external_refund(uuid, text, numeric) to anon, authenticated;
