-- ============================================================================
-- Backend v2 — Migration 06: orders, payments, money path
-- ============================================================================
-- orders / order_items / payment_attempts / customer_visits /
-- cafe_invoice_sequences / customer_feedback + workflow, money, and board RPCs.
--
-- SECURITY MODEL CHANGE (the big one):
--   v1 gave owner+staff FOR ALL policies on orders — active staff could
--   UPDATE payment_status='paid' / total_amount or DELETE orders via plain
--   PostgREST, bypassing every guarded money RPC. v2: SELECT-only policies
--   for humans; EVERY mutation goes through SECURITY DEFINER RPCs with
--   in-body tenancy checks. The frontend already writes orders only via RPCs
--   (verified by the frontend contract map) — no frontend change needed.
--
-- DROPPED v1 surface (all verified zero frontend callers):
--   * orders.split_parent_id / split_sequence / split_total_count /
--     original_order_id — dead split-bill columns (the split_bills table
--     itself is not rebuilt; its v1 policies were broken beyond use).
--   * orders timer columns (timer_started_at/paused_at/total_seconds/
--     expected_seconds/alert_sent) + start/pause/resume_order_timer +
--     get_order_timer_status + set_order_eta + manager_reassign_order +
--     simulate_payment-era leftovers — no caller in src/.
--   * valid_order_status / valid_payment_status CHECK constraints — they
--     duplicated the enums (the enum is the single mechanism now).
--   * orders.razorpay_signature stays (customer SELECT path reads *; low
--     value) but is never returned by any RPC.
--
-- MONEY LAW: orders.total_amount is INR (numeric rupees). Paise conversion
-- happens ONLY inside edge functions. record_payment_capture takes paise and
-- converts once (×100 tolerance check) — same as v1's final shape.
--
-- Refund state machine (single writer = RPCs):
--   none → requested (initiate_refund_request, customer)
--        → rejected (deny_refund_request, owner/manager)
--   paid → refunded (record_payment_refund service / finalize_order_refund
--          owner/manager after Razorpay success / full refund)
-- ============================================================================

create table public.orders (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_user_id uuid,
  customer_name text not null,
  customer_phone text,
  status public.order_status default 'placed' not null,
  payment_status public.payment_status default 'pending' not null,
  source public.order_source default 'app' not null,
  table_no text,
  subtotal numeric(10,2) default 0 not null,
  tax_amount numeric(10,2) default 0 not null,
  total_amount numeric(10,2) default 0 not null,
  earned_points integer default 0 not null,
  paid_at timestamptz,
  notes text,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  assigned_staff_id uuid,
  accepted_by uuid,
  prepared_by uuid,
  ready_by uuid,
  served_by uuid,
  completed_by uuid,
  accepted_at timestamptz,
  preparing_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  completed_at timestamptz,
  wait_eta_minutes integer,
  eta_updated_at timestamptz,
  eta_set_by uuid,
  payment_method text,
  razorpay_order_id text,
  razorpay_payment_id text,
  razorpay_signature text,
  discount_amount numeric(10,2) default 0 not null,
  invoice_number text,
  cancellation_requested boolean default false not null,
  paid_collected_by uuid,
  refund_id text,
  refunded_amount numeric default 0 not null,
  refunded_at timestamptz,
  refunded_by uuid,
  refund_requested boolean default false not null,
  refund_workflow_status public.refund_status default 'none' not null,
  refund_rejection_reason text,
  priority public.order_priority default 'normal' not null,
  modification_reason text,
  modified_by uuid,
  modified_at timestamptz,
  login_session_id text,
  constraint orders_pkey primary key (id),
  constraint orders_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint orders_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete set null
);

create index idx_orders_cafe_created on public.orders (cafe_id, created_at desc);
create index idx_orders_customer on public.orders (customer_user_id, created_at desc);
create index idx_orders_status on public.orders (cafe_id, status);
create index idx_orders_razorpay_order on public.orders (razorpay_order_id);

comment on column public.orders.login_session_id is
  'Used to link guest orders to a session before account claim, and to dedupe visits per sitting.';
comment on column public.orders.total_amount is
  'INR (numeric rupees). Razorpay paise conversion happens ONLY in edge functions.';

create table public.order_items (
  id uuid default gen_random_uuid() not null,
  order_id uuid not null,
  menu_item_id uuid,
  name text not null,
  quantity integer default 1 not null,
  price numeric(10,2) default 0 not null,
  constraint order_items_pkey primary key (id),
  constraint order_items_order_id_fkey
    foreign key (order_id) references public.orders(id) on delete cascade,
  constraint order_items_menu_item_id_fkey
    foreign key (menu_item_id) references public.menu_items(id) on delete set null,
  constraint positive_quantity check (quantity > 0)
);

comment on table public.order_items is
  'Domain: ordering. Line items with name/price snapshotted at order time (not joins).';

create table public.payment_attempts (
  id uuid default gen_random_uuid() not null,
  order_id uuid not null,
  cafe_id uuid not null,
  event text not null,
  status text not null,
  method text,
  amount numeric(10,2),
  razorpay_payment_id text,
  razorpay_order_id text,
  raw jsonb,
  created_at timestamptz default now() not null,
  constraint payment_attempts_pkey primary key (id),
  constraint payment_attempts_order_id_fkey
    foreign key (order_id) references public.orders(id) on delete cascade,
  constraint payment_attempts_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  -- Webhook/event dedupe: Razorpay retries must not double-log.
  constraint payment_attempts_event_key unique (order_id, event, razorpay_payment_id)
);

create index idx_payment_attempts_cafe on public.payment_attempts (cafe_id, created_at desc);

create table public.customer_visits (
  id uuid default gen_random_uuid() not null,
  customer_id uuid not null,
  cafe_id uuid not null,
  login_session_id text not null,
  counted_at timestamptz default now() not null,
  constraint customer_visits_pkey primary key (id),
  constraint customer_visits_customer_cafe_session_key
    unique (customer_id, cafe_id, login_session_id),
  constraint customer_visits_customer_id_fkey
    foreign key (customer_id) references auth.users(id) on delete cascade,
  constraint customer_visits_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

create table public.cafe_invoice_sequences (
  cafe_id uuid not null,
  fy text not null,
  last_seq bigint default 0 not null,
  constraint cafe_invoice_sequences_pkey primary key (cafe_id, fy),
  constraint cafe_invoice_sequences_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

comment on table public.cafe_invoice_sequences is
  'Atomic per-cafe invoice number sequence, keyed (cafe_id, financial year).';

-- NOTE: customer_feedback (with its new booking FK) is created in migration 07
-- — it references bookings, so it belongs to the bookings domain anyway.

-- ─── Order-creation rate limiter (internal) ───────────────────────────────

create or replace function public.check_order_rate_limit(p_user_id uuid, p_cafe_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_recent_count integer;
begin
  select count(*) into v_recent_count from public.orders
  where customer_user_id = p_user_id and cafe_id = p_cafe_id
    and status != 'cancelled'
    and created_at >= (now() - interval '1 minute');

  if v_recent_count >= 5 then
    raise exception 'Rate limit exceeded' using errcode = '42900';
  end if;
end $$;

-- ─── place_order (THE only order-creation path; server-side pricing) ─────

create or replace function public.place_order_and_update_loyalty(
  _cafe_id uuid, _customer_user_id uuid, _customer_name text, _customer_phone text,
  _notes text, _source text, _table_no text,
  _items jsonb, _login_session_id text default null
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
begin
  _src := coalesce(_source::public.order_source, 'app'::public.order_source);

  perform public.check_order_rate_limit(_customer_user_id, _cafe_id);

  if (select auth.uid()) is null or (select auth.uid()) != _customer_user_id then
    raise exception 'Not authorised' using errcode = 'insufficient_privilege';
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
    subtotal, tax_amount, total_amount, earned_points, status, payment_status, login_session_id)
  values (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes, _src, _table_no,
    _subtotal, _tax_amount, _total, _earned, 'placed', 'pending', _login_session_id)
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

-- ─── Order workflow RPCs ──────────────────────────────────────────────────

create or replace function public.advance_order_workflow(_order_id uuid, _next_status public.order_status)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _user uuid := auth.uid(); _o record; _action text;
begin
  if _user is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if _next_status = 'completed' and _o.payment_status != 'paid' then
    raise exception 'Order must be paid before completion';
  end if;
  _action := case _next_status
    when 'accepted' then 'accept' when 'preparing' then 'prepare'
    when 'ready' then 'ready' when 'served' then 'serve' when 'completed' then 'complete'
    else null end;
  if _action is null then raise exception 'Invalid transition target'; end if;
  if not public.can_user_act_on(_user, _o.cafe_id, _action) then
    raise exception 'Not authorised for this step';
  end if;
  if not (
    (_o.status = 'placed' and _next_status = 'accepted') or
    (_o.status = 'accepted' and _next_status = 'preparing') or
    (_o.status = 'preparing' and _next_status = 'ready') or
    (_o.status = 'ready' and _next_status = 'served') or
    (_o.status = 'served' and _next_status = 'completed') or
    (_o.status = 'ready' and _next_status = 'completed')
  ) then raise exception 'Invalid transition from % to %', _o.status, _next_status; end if;
  update public.orders set status = _next_status,
    assigned_staff_id = coalesce(assigned_staff_id, _user),
    accepted_by = case when _next_status = 'accepted' then _user else accepted_by end,
    prepared_by = case when _next_status = 'ready' then _user else prepared_by end,
    served_by = case when _next_status = 'served' then _user else served_by end,
    completed_by = case when _next_status = 'completed' then _user else completed_by end,
    accepted_at = case when _next_status = 'accepted' then now() else accepted_at end,
    preparing_at = case when _next_status = 'preparing' then now() else preparing_at end,
    ready_at = case when _next_status = 'ready' then now() else ready_at end,
    served_at = case when _next_status = 'served' then now() else served_at end,
    completed_at = case when _next_status = 'completed' then now() else completed_at end,
    updated_at = now()
  where id = _order_id;
  return jsonb_build_object('id', _order_id, 'status', _next_status);
end $$;

create or replace function public.cancel_order_by_customer(_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _o record;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if _o.customer_user_id is null or _o.customer_user_id != _u then
    raise exception 'Not authorised';
  end if;
  if _o.status not in ('placed', 'accepted') then
    raise exception 'Cannot cancel once in preparation';
  end if;
  update public.orders set cancellation_requested = true, updated_at = now() where id = _order_id;
  insert into public.notifications (cafe_id, kind, title, body, owner_user_id, related_id)
  select _o.cafe_id, 'order_update', 'Cancellation Requested',
    'Customer requested cancellation of Order #' || upper(left(_o.id::text, 6)), owner_user_id, _o.id
  from public.cafes where id = _o.cafe_id;
  return jsonb_build_object('id', _order_id, 'cancellation_requested', true);
end $$;

create or replace function public.cancel_order_by_staff(_order_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _user uuid := auth.uid(); _o record;
begin
  if _user is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_user, _o.cafe_id) or public.has_cafe_staff_role(_user, _o.cafe_id, 'runner')) then
    raise exception 'Not authorised';
  end if;
  update public.orders set status = 'cancelled', updated_at = now() where id = _order_id;
end $$;

create or replace function public.deny_order_cancellation(_order_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _o record;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_u, _o.cafe_id)
          or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')
          or public.has_cafe_staff_role(_u, _o.cafe_id, 'cashier')) then
    raise exception 'Not authorised';
  end if;
  update public.orders set cancellation_requested = false, updated_at = now() where id = _order_id;
end $$;

create or replace function public.set_payment_method(_order_id uuid, _method text)
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
begin
  -- Whitelist: only the methods the UI can genuinely choose. Prevents a
  -- hostile client from stamping arbitrary strings onto an order row.
  if _method not in ('cash', 'upi', 'card') then
    raise exception 'Unsupported payment method';
  end if;
  -- Customer sets intent only — never marks paid. Cash → UPI switching
  -- (customer changes their mind after choosing Pay at Counter) is exactly
  -- this call: method flips while payment_status stays 'pending'.
  update public.orders set payment_method = _method, updated_at = now()
  where id = _order_id and customer_user_id = auth.uid() and payment_status != 'paid';
end $$;

create or replace function public.mark_order_paid(_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _o record; _u uuid := auth.uid();
begin
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_u, _o.cafe_id) or public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')) then
    raise exception 'Not authorised';
  end if;
  if _o.payment_status = 'paid' then
    return jsonb_build_object('id', _o.id, 'already_paid', true);
  end if;

  update public.orders set
    payment_status = 'paid',
    paid_at = now(),
    paid_collected_by = _u,
    payment_method = coalesce(payment_method, 'cash'),
    status = case when status = 'placed' then 'accepted'::public.order_status else status end,
    accepted_at = coalesce(accepted_at, now()),
    accepted_by = coalesce(accepted_by, _u)
  where id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger.
  -- Do NOT insert loyalty rows here — that caused double-credit in v1.

  return jsonb_build_object('id', _o.id, 'paid', true, 'awarded_points', _o.earned_points);
end $$;

-- ─── Refund RPCs (claim → Razorpay → release/record; TOCTOU-safe) ─────────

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
  -- is_service_caller(): the canonical NULL-safe guard (v2 law). anon with
  -- no JWT claims must NOT slip past the sign-in check — this exact trap
  -- let anonymous callers claim refunds on any paid order in v1.
  if _u is null and not public.is_service_caller() then
    raise exception 'Not signed in';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if not public.is_service_caller() then
    if not (
      public.is_cafe_owner(_u, _o.cafe_id)
      or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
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

  -- Default claim: whatever remains. Reject zero/negative claims.
  _claim := coalesce(_amount, _o.total_amount - coalesce(_o.refunded_amount, 0));
  if _claim is null or _claim <= 0 then
    raise exception 'Nothing left to refund on this order';
  end if;
  -- Cumulative cap under the lock.
  if coalesce(_o.refunded_amount, 0) + _claim > _o.total_amount + 0.01 then
    raise exception 'Refund total would exceed order total';
  end if;

  -- Reserve immediately so concurrent claims see the new total.
  update public.orders
  set refunded_amount = coalesce(refunded_amount, 0) + _claim, updated_at = now()
  where id = _order_id;

  return jsonb_build_object('id', _o.id, 'claim_amount', _claim, 'payment_id', _o.razorpay_payment_id);
end $$;

create or replace function public.release_refund_claim(_order_id uuid, _amount numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _o record;
begin
  -- Guard BEFORE any table access. Service-role only (edge functions).
  if not public.is_service_caller()
     and coalesce(current_setting('role', true), 'none') <> 'none' then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if coalesce(_o.refunded_amount, 0) < _amount - 0.01 then
    raise exception 'Claim amount exceeds current reservation';
  end if;
  update public.orders
  set refunded_amount = coalesce(refunded_amount, 0) - _amount, updated_at = now()
  where id = _order_id;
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

  return jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
end $$;

-- ─── Money path: capture (service-only, NULL-safe) ────────────────────────

create or replace function public.record_payment_capture(
  _order_id uuid, _method text, _rzp_order_id text, _rzp_payment_id text,
  _rzp_signature text, _paid_amount_paise bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _o record; _expected_paise bigint;
begin
  -- SECURITY: only the edge functions (service secret key). NULL-safe via
  -- is_service_caller() — the v1 guard here rejected every legitimate
  -- service call once the project moved to new-style keys, so payments
  -- were silently never registered.
  if not public.is_service_caller() then
    raise exception 'Access denied' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if _o.payment_status = 'paid' then
    -- DOUBLE-PAYMENT GUARD: cash was already collected at the counter
    -- (mark_order_paid sets payment_method='cash' + paid_at) while the
    -- customer was completing an online payment. Surface it distinctly so
    -- the edge function can auto-refund the online payment — the customer
    -- must never be charged twice for one order.
    if _o.payment_method = 'cash' and _o.paid_at is not null then
      return jsonb_build_object('id', _o.id, 'already_paid', true, 'already_paid_cash', true);
    end if;
    -- Otherwise a genuine idempotent replay (webhook/verify race) — safe.
    return jsonb_build_object('id', _o.id, 'already_paid', true);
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

  -- Loyalty is handled by the credit_loyalty_on_paid trigger (single source
  -- of truth — inserting here caused double-credit in v1).

  return jsonb_build_object('id', _o.id, 'paid', true);
end $$;

-- ─── Customer-initiated refund request / owner decisions ──────────────────

create or replace function public.initiate_refund_request(_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _o record;
begin
  select * into _o from public.orders where id = _order_id for update;
  if not found then return jsonb_build_object('success', false, 'error', 'Order not found'); end if;
  if _o.customer_user_id != auth.uid() then
    return jsonb_build_object('success', false, 'error', 'Unauthorized');
  end if;
  if _o.status != 'cancelled' or _o.payment_status != 'paid' or _o.refunded_at is not null then
    return jsonb_build_object('success', false, 'error', 'Not eligible');
  end if;
  update public.orders set refund_requested = true, refund_workflow_status = 'requested', updated_at = now()
  where id = _order_id;
  insert into public.activity_logs (cafe_id, message, kind)
  values (_o.cafe_id, 'Refund requested for Order #' || upper(left(_order_id::text, 8)), 'financial');
  return jsonb_build_object('success', true);
end $$;

create or replace function public.deny_refund_request(_order_id uuid, _reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _o record;
begin
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_u, _o.cafe_id) or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) then
    raise exception 'Unauthorized';
  end if;
  update public.orders set refund_workflow_status = 'rejected', refund_rejection_reason = _reason,
    refund_requested = false, updated_at = now() where id = _order_id;
  insert into public.activity_logs (cafe_id, message, kind)
  values (_o.cafe_id, 'Refund REJECTED for #' || upper(left(_order_id::text, 8)), 'financial');
  return jsonb_build_object('success', true);
end $$;

create or replace function public.finalize_order_refund(_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _u uuid := auth.uid(); _o record;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  select * into _o from public.orders where id = _order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (public.is_cafe_owner(_u, _o.cafe_id) or public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) then
    raise exception 'Permission denied';
  end if;
  if _o.status != 'cancelled' or _o.payment_status != 'paid' or _o.refunded_at is not null then
    raise exception 'Not eligible for refund';
  end if;

  -- payment_status = 'refunded' fires the credit_loyalty_on_paid trigger,
  -- which owns loyalty reversal.
  update public.orders set
    payment_status = 'refunded',
    refunded_amount = _o.total_amount,
    refunded_at = now(),
    refunded_by = _u,
    refund_requested = false,
    refund_workflow_status = 'refunded',
    updated_at = now()
  where id = _order_id;

  insert into public.activity_logs (cafe_id, message, kind)
  values (_o.cafe_id, 'Refund processed for #' || upper(left(_o.id::text, 8)), 'financial');
  return jsonb_build_object('success', true);
end $$;

-- ─── Live ops board (owner/manager) ───────────────────────────────────────

create or replace function public.get_live_ops_board(_cafe_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _orders jsonb; _staff jsonb; _cfg record;
  _today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if _u is null then raise exception 'Not signed in'; end if;
  if not (public.is_cafe_owner(_u, _cafe_id) or public.has_cafe_staff_role(_u, _cafe_id, 'manager')) then
    raise exception 'Not authorised';
  end if;
  select stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes, eta_presets
    into _cfg from public.cafes where id = _cafe_id;
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at), '[]'::jsonb) into _orders from (
    select o.id, o.customer_name, o.table_no, o.source::text, o.status::text, o.payment_status::text,
      o.payment_method, o.total_amount, o.created_at, o.accepted_at, o.preparing_at, o.ready_at, o.served_at,
      o.wait_eta_minutes, o.eta_updated_at, o.assigned_staff_id, o.cancellation_requested,
      extract(epoch from (now() - o.created_at))::int as age_seconds,
      case when o.status = 'placed' and extract(epoch from (now() - o.created_at)) > _cfg.stuck_unaccepted_minutes*60 then 'unaccepted'
           when o.status in ('accepted','preparing') and extract(epoch from (now() - coalesce(o.accepted_at,o.created_at))) > _cfg.stuck_kitchen_minutes*60 then 'kitchen'
           when o.status = 'ready' and extract(epoch from (now() - o.ready_at)) > _cfg.stuck_ready_minutes*60 then 'ready'
           else null end as stuck_reason,
      coalesce(nullif(cs.full_name,''), p.full_name, p.email) as assignee_name,
      cs.role::text as assignee_role
    from public.orders o
    left join public.cafe_staff cs on cs.user_id = o.assigned_staff_id and cs.cafe_id = o.cafe_id
    left join public.profiles p on p.user_id = o.assigned_staff_id
    where o.cafe_id = _cafe_id
      and o.status in ('placed','accepted','preparing','ready','served')
  ) t;
  select coalesce(jsonb_agg(row_to_json(t) order by t.on_shift desc, t.name), '[]'::jsonb) into _staff from (
    select cs.user_id, cs.role::text as role,
      coalesce(nullif(cs.full_name,''), p.full_name, p.email, 'Staff') as name,
      public.is_on_shift(cs.user_id, _cafe_id) as on_shift,
      exists (select 1 from public.staff_breaks b join public.staff_shifts s on s.id = b.shift_id
              where b.user_id = cs.user_id and s.cafe_id = _cafe_id and b.ended_at is null and s.clock_out_at is null) as on_break,
      (select clock_in_at from public.staff_shifts s where s.user_id = cs.user_id and s.cafe_id = _cafe_id and s.clock_out_at is null limit 1) as clock_in_at,
      (select count(*) from public.orders o where o.cafe_id = _cafe_id
        and (o.accepted_by = cs.user_id or o.prepared_by = cs.user_id or o.served_by = cs.user_id or o.completed_by = cs.user_id)
        and o.created_at >= _today)::int as orders_today
    from public.cafe_staff cs left join public.profiles p on p.user_id = cs.user_id
    where cs.cafe_id = _cafe_id and cs.status = 'active'
  ) t;
  return jsonb_build_object('orders', _orders, 'staff', _staff, 'config', jsonb_build_object(
    'stuck_unaccepted_minutes', _cfg.stuck_unaccepted_minutes, 'stuck_kitchen_minutes', _cfg.stuck_kitchen_minutes,
    'stuck_ready_minutes', _cfg.stuck_ready_minutes, 'eta_presets', _cfg.eta_presets));
end $$;

-- ─── Order triggers ───────────────────────────────────────────────────────

-- Per-cafe FY invoice sequence: INV/26-27/000001.
create or replace function public.generate_invoice_number()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _seq bigint;
  _fy text := to_char(new.created_at - interval '3 months', 'YY')
           || '-' || to_char(new.created_at - interval '3 months' + interval '1 year', 'YY');
begin
  -- Atomic upsert per (cafe, financial year); concurrent inserts serialise
  -- on the composite primary key. Each new FY restarts the sequence at 1.
  insert into public.cafe_invoice_sequences (cafe_id, fy, last_seq)
  values (new.cafe_id, _fy, 1)
  on conflict (cafe_id, fy)
  do update set last_seq = public.cafe_invoice_sequences.last_seq + 1
  returning last_seq into _seq;

  new.invoice_number := 'INV/' || _fy || '/' || lpad(_seq::text, 6, '0');
  return new;
end $$;

-- Table-QR orders: table must exist and be serviceable.
create or replace function public.validate_table_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _t record;
begin
  if new.table_no is null then return new; end if;

  select id, status, cafe_id into _t
    from public.tables
   where cafe_id = new.cafe_id and table_number = new.table_no;
  if not found then
    raise exception 'Table "%" does not exist at this cafe', new.table_no
      using errcode = 'check_violation';
  end if;
  if _t.status in ('out_of_service', 'cleaning') then
    raise exception 'Table "%" is currently %', new.table_no,
      case _t.status when 'out_of_service' then 'out of service' else 'being cleaned' end
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- Loyalty credit — WRITTEN ONCE. (v1 rewrote this trigger 5 times across
-- migrations with two double-credit incidents; this final shape is the one
-- that survived the September audit and is the single source of truth.)
-- Fires on payment_status transitions; never insert loyalty rows elsewhere.
create or replace function public.credit_loyalty_on_paid()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _points integer := coalesce(new.earned_points, 0);
  _is_new_visit boolean := true;
begin
  if new.payment_status = 'paid'
     and (old.payment_status is distinct from new.payment_status)
     and new.customer_user_id is not null then

    if new.login_session_id is not null then
      _is_new_visit := not exists (
        select 1 from public.orders
        where cafe_id = new.cafe_id
          and customer_user_id = new.customer_user_id
          and login_session_id = new.login_session_id
          and payment_status = 'paid'
          and id != new.id
      );
    end if;

    -- Always update visits on the first paid order in a session
    insert into public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    values (new.cafe_id, new.customer_user_id, _points,
            case when _is_new_visit then 1 else 0 end, now())
    on conflict (cafe_id, customer_user_id)
    do update set
      loyalty_points = public.loyalty_memberships.loyalty_points + excluded.loyalty_points,
      total_visits = public.loyalty_memberships.total_visits +
                     case when _is_new_visit then 1 else 0 end,
      last_visit_at = now(),
      updated_at = now();

    -- Only add a transaction if points were actually earned
    if _points > 0 then
      insert into public.loyalty_transactions (cafe_id, customer_user_id, related_order_id, type, points, note)
      values (new.cafe_id, new.customer_user_id, new.id, 'earned'::public.loyalty_txn_type, _points, 'Order payment');
    end if;
  end if;

  if new.payment_status = 'refunded'
     and old.payment_status = 'paid'
     and new.customer_user_id is not null
     and _points > 0 then
    update public.loyalty_memberships
       set loyalty_points = greatest(0, loyalty_points - _points), updated_at = now()
     where cafe_id = new.cafe_id and customer_user_id = new.customer_user_id;
    insert into public.loyalty_transactions (cafe_id, customer_user_id, related_order_id, type, points, note)
    values (new.cafe_id, new.customer_user_id, new.id, 'redeemed'::public.loyalty_txn_type, -_points, 'Refund reversal');
  end if;

  return new;
end $$;

-- Owner notification + activity log.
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
    'Total: ' || new.total_amount::text, new.id);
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

-- Table occupancy: open/advance the table session on the first table order.
create or replace function public.occupy_table_on_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _sid uuid; _tid uuid;
begin
  if new.source = 'table' and new.table_no is not null then
    select id into _tid from public.tables
     where cafe_id = new.cafe_id and table_number = new.table_no;
    if _tid is null then return new; end if;  -- validated by BEFORE trigger anyway

    _sid := public._upsert_table_session_for_order(new.cafe_id, _tid, new.table_no, new.customer_user_id, new.id);

    update public.tables
       set status = case when status in ('available', 'reserved') then 'occupied' else status end,
           current_order_id = new.id,
           updated_at = now()
     where id = _tid;
  end if;
  return new;
end $$;

-- Auto-close the table session when its last live order finishes.
create or replace function public.close_table_session_on_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _tid uuid; _closed boolean;
begin
  if new.table_no is null then return new; end if;
  if new.status in ('completed', 'cancelled') and old.status is distinct from new.status then
    select id into _tid from public.tables
     where cafe_id = new.cafe_id and table_number = new.table_no;
    if _tid is not null then
      _closed := public._try_close_table_session(_tid, null, 'auto_all_orders_done');
      if _closed then
        update public.tables
           set status = 'available', current_order_id = null, updated_at = now()
         where id = _tid and status = 'occupied';
      end if;
    end if;
  end if;
  return new;
end $$;

-- Trigger wiring (one per concern — v1 had duplicates via drift).
create trigger trg_generate_invoice
before insert on public.orders
for each row execute function public.generate_invoice_number();

create trigger trg_orders_subscription_gate
before insert on public.orders
for each row execute function public.enforce_subscription_gate();

create trigger trg_validate_table_order
before insert on public.orders
for each row execute function public.validate_table_order();

create trigger trg_orders_set_updated_at
before update on public.orders
for each row execute function public.set_updated_at();

create trigger trg_credit_loyalty_on_paid
after update of payment_status on public.orders
for each row execute function public.credit_loyalty_on_paid();

create trigger trg_notify_new_order
after insert on public.orders
for each row execute function public.notify_owner_new_order();

create trigger trg_occupy_table_on_order
after insert on public.orders
for each row execute function public.occupy_table_on_order();

create trigger trg_close_table_session_on_order
after update on public.orders
for each row execute function public.close_table_session_on_order();

-- Push triggers are attached in migration 10 (with the push helpers).

-- ─── RLS ──────────────────────────────────────────────────────────────────
-- SELECT-ONLY for humans. All mutations flow through the RPCs above (the
-- staff-bypass hole in v1: staff held FOR ALL and could flip
-- payment_status='paid' via plain PostgREST — structurally closed now).

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.customer_visits enable row level security;
alter table public.cafe_invoice_sequences enable row level security;

create policy "Owner reads orders" on public.orders
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Active staff read orders" on public.orders
  for select using (public.is_active_cafe_staff((select auth.uid()), cafe_id));

create policy "Customer own orders" on public.orders
  for select using (customer_user_id = (select auth.uid()));

create policy "Via order access" on public.order_items
  for select using (
    exists (
      select 1 from public.orders o
      where o.id = order_items.order_id
        and (
          o.customer_user_id = (select auth.uid())
          or public.is_cafe_owner((select auth.uid()), o.cafe_id)
          or public.is_active_cafe_staff((select auth.uid()), o.cafe_id)
        )
    )
  );

create policy "Cafe owner reads attempts" on public.payment_attempts
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Owner reads visits" on public.customer_visits
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Customer own visits" on public.customer_visits
  for select using (customer_id = (select auth.uid()));

create policy "Cafe owners read own invoice sequence" on public.cafe_invoice_sequences
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

notify pgrst, 'reload schema';
