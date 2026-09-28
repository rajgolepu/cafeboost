-- ═══════════════════════════════════════════════════════════════════════════
-- v2.40 — P0: a fully-refunded order could be paid again
-- ═══════════════════════════════════════════════════════════════════════════
--
-- FOUND 2026-09-28 (production incident, confirmed live).
--
-- `record_payment_capture` treated an order as already-settled when
--   payment_status in ('paid', 'partially_refunded')
-- but NOT when it was 'refunded'. A fully-refunded order therefore fell
-- through the entire already-settled block, skipped the double-payment
-- auto-refund that lives inside it, and was written back to
-- payment_status = 'paid'.
--
-- The customer-facing path reached it because `razorpay-create-order`
-- only rejected `payment_status === 'paid'`, and for an order that
-- already had a razorpay_order_id it happily RETURNED THE STALE ONE
-- (index.ts: "If we already have a razorpay order id, reuse it"). So a
-- customer could be handed a live checkout for an order they had already
-- been refunded for, pay a second time, and the order would go back to
-- 'paid' — with the first refund invisible, no duplicate-capture refund,
-- and no audit row. The cafe keeps both amounts.
--
-- Reproduced live against the deployed edge function:
--   POST /functions/v1/razorpay-create-order  order_id=<fully refunded order>
--     → HTTP 200 {"razorpay_order_id":"order_P0REPRO0000000000", ...,
--                  "payment_status":"refunded"}
--   A 409 refusal was the only acceptable answer.
--
-- Fix, defence in depth (both layers independently stop it):
--   1. DB: treat 'refunded' as settled, so a late capture can never walk
--      a refunded order back to 'paid'.
--   2. Edge: refuse to open a checkout for a settled OR closed order, and
--      never hand back a stale razorpay_order_id for a settled order.
--      (Deployed separately — see the same-date change in
--       supabase/functions/razorpay-create-order/index.ts.)
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.record_payment_capture(
  _order_id uuid,
  _method text,
  _rzp_order_id text,
  _rzp_payment_id text,
  _rzp_signature text,
  _paid_amount_paise bigint default null::bigint
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _o record;
  _expected_paise bigint;
begin
  -- SECURITY: only the edge functions (service secret key). NULL-safe via
  -- is_service_caller().
  if not public.is_service_caller() then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  -- ── already-settled ─────────────────────────────────────────────────────
  -- Every state in which money has already LEFT this order must land here.
  --   'paid'              — captured, no refund
  --   'partially_refunded'— captured, part of it given back
  --   'refunded'          — captured, ALL of it given back  ← was MISSING
  -- Omitting 'refunded' meant a second capture silently resurrected the
  -- order to 'paid' and erased the refund from the order's face.
  if _o.payment_status in ('paid', 'partially_refunded', 'refunded') then

    -- Cash collected at the counter first → refund this online payment.
    if _o.payment_method = 'cash' and _o.paid_at is not null then
      return jsonb_build_object('id', _o.id, 'already_paid', true, 'already_paid_cash', true);
    end if;

    -- Replay of the SAME Razorpay payment (webhook/verify race, Razorpay
    -- retry, user refreshing) — genuinely idempotent, no money moved.
    if _rzp_payment_id is not null and _o.razorpay_payment_id is not null
       and _rzp_payment_id = _o.razorpay_payment_id then
      return jsonb_build_object('id', _o.id, 'already_paid', true);
    end if;

    -- A DIFFERENT payment id for an order that already took money: the
    -- customer was charged twice. Refund this one in full. The caller
    -- (razorpay-verify / razorpay-webhook) performs the refund.
    return jsonb_build_object(
      'id', _o.id,
      'already_paid', true,
      'duplicate_online_capture', true,
      'razorpay_payment_id', _rzp_payment_id,
      'refunded_amount', _o.total_amount
    );
  end if;

  -- An order that is cancelled or otherwise closed must never be able to
  -- take money again, whatever its payment_status says.
  if _o.status = 'cancelled' then
    return jsonb_build_object('id', _o.id, 'order_closed', true, 'error', 'Order is cancelled');
  end if;

  _expected_paise := round(coalesce(_o.total_amount, 0) * 100);

  -- Amount is taken from the ORDER, never from the client.
  update public.orders
     set payment_status = 'paid',
         payment_method = coalesce(_method, payment_method),
         paid_at = now(),
         razorpay_order_id = coalesce(_rzp_order_id, razorpay_order_id),
         razorpay_payment_id = coalesce(_rzp_payment_id, razorpay_payment_id),
         razorpay_signature = coalesce(_rzp_signature, razorpay_signature),
         updated_at = now()
   where id = _order_id
  returning * into _o;

  insert into public.payment_attempts (order_id, cafe_id, event, status, method, amount, razorpay_payment_id, razorpay_order_id)
  values (_order_id, _o.cafe_id, 'capture', 'succeeded', coalesce(_method, 'online'),
          _o.total_amount, _rzp_payment_id, _rzp_order_id);

  return jsonb_build_object('id', _o.id, 'payment_status', _o.payment_status, 'expected_paise', _expected_paise);
end $$;

comment on function public.record_payment_capture(uuid, text, text, text, text, bigint) is
  'Records a settled payment against an order. Idempotent for replayed captures. Every state where money has already left the order (paid, partially_refunded, refunded) is settled: a second, DIFFERENT capture returns duplicate_online_capture so the caller refunds it. ''refunded'' was missing from that set until v2.40, which let a fully-refunded order be paid again.';

-- ── Guard: any future function that treats only paid/partially_refunded as
-- settled reopens the P0. Fail loudly instead of shipping it.
do $$
declare
  _body text;
begin
  select prosrc into _body from pg_proc where proname = 'record_payment_capture';
  if _body is null then
    raise exception 'record_payment_capture not found';
  end if;
  if _body !~ '''refunded''' then
    raise exception
      'record_payment_capture does not treat ''refunded'' as settled — a fully-refunded order could be captured again.';
  end if;
  if _body !~ 'duplicate_online_capture' then
    raise exception
      'record_payment_capture lost its duplicate_online_capture signal — double captures would not be refunded.';
  end if;
end $$;
