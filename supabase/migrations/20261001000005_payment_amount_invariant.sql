-- ═══════════════════════════════════════════════════════════════════════════
-- v2.45 — restore the payment amount invariant + Razorpay order binding
--         (2026-10-01)
--
-- record_payment_capture() stopped using _paid_amount_paise in 20260928000008
-- (the refunded-order P0 rewrite dropped the check as a side effect). From
-- then on, ANY captured amount marked the order paid: both edge functions
-- still pass the re-fetched Razorpay amount for validation (their comments
-- still say "the RPC validates the amount (±₹1)"), but nothing compared it.
--
-- Exploit (reproduced 2026-10-01 against the local stack): whoever holds the
-- cafe's Razorpay API key secret mints a ₹1 Razorpay order whose
-- notes.cafe_order_id points at an unpaid ₹500 CafeBoost order, pays it, and
-- the genuine Razorpay-delivered webhook marks the order paid. The webhook
-- re-fetch proves the payment exists — but its notes are merchant-set, so
-- they prove nothing about WHICH CafeBoost order the money was for.
--
-- This migration restores two checks, both fail-closed BEFORE the paid-write
-- (a RAISE here rolls back everything — no identifier overwrite, no partial
-- state):
--
--   1. Razorpay order identity binding — if the CafeBoost order already has
--      a razorpay_order_id, the supplied _rzp_order_id must MATCH it. This
--      is the same binding razorpay-verify has always enforced client-side
--      of the RPC; the webhook had no equivalent. A first capture on an
--      order with no Razorpay order id yet may establish it (the legitimate
--      flow: verify/webhook only ever pass the id minted by
--      razorpay-create-order for THIS order).
--
--   2. Amount invariant, EXACT paise —
--          _paid_amount_paise = round(orders.total_amount * 100)
--      The historical ±₹1 tolerance is NOT restored: it dates to the very
--      first check (migrations_archive/20260505000001) and existed as
--      defensive scaffolding while callers still passed NULL deliberately
--      ("Allow RPC to skip strict amount check" — the original
--      razorpay-verify did exactly that). Every conversion in the current
--      pipeline is exact: total_amount is numeric(10,2); tax is round(x, 2)
--      on numeric; the paise conversion is round(numeric × 100); the edges
--      pass Razorpay's integer paise amount re-fetched from the REST API;
--      Razorpay auto-capture pays exactly the Razorpay order amount. There
--      is no legitimate ±1 paise source left, so any difference is a bug or
--      an attack and must fail.
--
--   3. Audit honesty — the 'capture' payment_attempts row recorded
--      orders.total_amount (the INTENDED amount) as `amount`. It now
--      records the ACTUAL captured paise, with intended vs captured both
--      in `raw` so the invariant is auditable after the fact. No schema
--      change (amount numeric(10,2) + raw jsonb already exist).
--
-- Everything else (service-only guard, settled-state handling, same-payment
-- replay, duplicate_online_capture, cash-first auto-refund flag, order-closed
-- guard, placed→accepted handled by the callers) is preserved verbatim from
-- 20260928000008.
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
  --   'refunded'          — captured, ALL of it given back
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

  -- ── Razorpay order identity binding ─────────────────────────────────────
  -- Once this CafeBoost order has a Razorpay order id, only payments made
  -- AGAINST that id may settle it. This is the binding razorpay-verify
  -- enforces before it ever calls this RPC; the webhook path had no
  -- equivalent, so a real payment minted under the cafe's own keys with a
  -- poisoned notes.cafe_order_id could settle an unrelated order. A first
  -- capture on an order with no razorpay_order_id yet (legitimate flow
  -- before razorpay-create-order stored it — currently unreachable, kept
  -- for safety) may establish it; an established id is never replaced.
  if _o.razorpay_order_id is not null then
    if _rzp_order_id is null or _rzp_order_id <> _o.razorpay_order_id then
      raise exception 'Payment does not belong to this order'
        using errcode = 'check_violation';
    end if;
  end if;

  -- ── Amount invariant: EXACT paise ────────────────────────────────────────
  -- The captured amount must equal the authoritative order total, derived
  -- from the FOR UPDATE-locked row. No tolerance: total_amount is
  -- numeric(10,2), the paise conversion is exact, and the callers pass the
  -- amount Razorpay itself reports for the capture. NULL validates to
  -- nothing and must fail, not skip.
  _expected_paise := round(_o.total_amount * 100)::bigint;
  if _paid_amount_paise is null or _paid_amount_paise <> _expected_paise then
    raise exception 'Payment amount mismatch'
      using errcode = 'check_violation';
  end if;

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

  insert into public.payment_attempts (order_id, cafe_id, event, status, method, amount, razorpay_payment_id, razorpay_order_id, raw)
  values (_order_id, _o.cafe_id, 'capture', 'succeeded', coalesce(_method, 'online'),
          _paid_amount_paise / 100.0, _rzp_payment_id, _rzp_order_id,
          jsonb_build_object('intended_paise', _expected_paise, 'captured_paise', _paid_amount_paise));

  return jsonb_build_object('id', _o.id, 'payment_status', _o.payment_status, 'expected_paise', _expected_paise);
end $$;

comment on function public.record_payment_capture(uuid, text, text, text, text, bigint) is
  'Records a settled payment against an order. Enforces (1) Razorpay order identity — an established orders.razorpay_order_id must match the payment''s Razorpay order id and is never replaced — and (2) the exact-paise amount invariant: _paid_amount_paise must equal round(total_amount*100); NULL or a mismatch raises and the order stays unpaid. Idempotent for replayed captures (same payment id). Every state where money has already left the order (paid, partially_refunded, refunded) is settled: a second, DIFFERENT capture returns duplicate_online_capture so the caller refunds it.';

-- House law: crash-safety ACLs (grant stays, bodies guard — AGENTS.md).
grant execute on function public.record_payment_capture(uuid, text, text, text, text, bigint) to anon, authenticated;

notify pgrst, 'reload schema';
