-- ═══════════════════════════════════════════════════════════════════════════
-- v2.33 — a duplicate ONLINE capture must not be kept silently (2026-09-28)
--
-- record_payment_capture() only auto-refunded the DOUBLE-PAYMENT case when
-- the order had been settled in CASH first. A second ONLINE capture on an
-- already-paid order hit the generic branch and returned
-- `{already_paid: true}` with nothing else — the customer was charged twice
-- and the cafe kept both, with no refund, no alert, and no audit row.
-- Reachable by a double-tapped Pay button (the browser sends no
-- idempotency key, so Razorpay happily creates a second payment).
--
-- Second bug in the same guard: it only compared against 'paid', so a
-- capture arriving on a 'partially_refunded' order fell THROUGH and the
-- update below reset payment_status back to 'paid' — silently erasing the
-- fact that money had been returned.
--
-- Fix:
--   • any second capture with a DIFFERENT payment id is a duplicate charge
--     and is surfaced as duplicate_online_capture so the caller auto-refunds
--     it with an idempotency key
--   • a replay of the SAME payment id stays a harmless no-op
--   • partially_refunded is treated as already-settled and is never
--     downgraded back to paid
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

  -- ── already-settled: 'paid' OR 'partially_refunded' ──────────────────────
  -- Both mean money was captured. A partially-refunded order must NEVER be
  -- walked back to 'paid' by a later capture — that erases the refund.
  if _o.payment_status in ('paid', 'partially_refunded') then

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
    -- (razorpay-verify / razorpay-webhook) auto-refunds on this flag using a
    -- stable idempotency key so a retry cannot refund twice.
    return jsonb_build_object(
      'id', _o.id, 'already_paid', true,
      'duplicate_online_capture', true,
      'existing_payment_id', _o.razorpay_payment_id
    );
  end if;

  -- Amount sanity check (tolerance ₹1 = 100 paise). total_amount is INR.
  if _paid_amount_paise is not null then
    _expected_paise := round(_o.total_amount * 100)::bigint;
    if abs(_paid_amount_paise - _expected_paise) > 100 then
      raise exception 'Payment amount mismatch';
    end if;
  end if;

  update public.orders set
    payment_status = 'paid',
    paid_at = now(),
    payment_method = coalesce(_method, payment_method),
    razorpay_order_id = coalesce(_rzp_order_id, razorpay_order_id),
    razorpay_payment_id = coalesce(_rzp_payment_id, razorpay_payment_id),
    razorpay_signature = coalesce(_rzp_signature, razorpay_signature),
    status = case when status = 'placed' then 'accepted'::public.order_status else status end,
    accepted_at = case when status = 'placed' then coalesce(accepted_at, now()) else accepted_at end,
    updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'paid', true);
end $$;

comment on function public.record_payment_capture(uuid, text, text, text, text, bigint) is
  'Registers a captured payment. Returns already_paid_cash when cash was collected first, duplicate_online_capture when a DIFFERENT payment id arrives for an order that already took money (caller must auto-refund — idempotently), and a plain already_paid for a same-payment replay. partially_refunded counts as settled and is never reset to paid.';

-- The two edge functions must act on the new flag, exactly as they already
-- do for already_paid_cash. (Their bodies are unchanged apart from the
-- condition; the idempotency key is already in place from v2.32's callers.)
