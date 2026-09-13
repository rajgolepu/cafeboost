-- ============================================================================
-- Backend v2 — Migration 19: make web push actually dispatch
-- ============================================================================
-- Push notifications have NEVER worked in v2 (found 2026-09-12 by auditing
-- production, not by reading code). THREE independent silent failures, each
-- of which alone is enough to kill every notification:
--
--   1. _push_edge_url() returned NULL whenever the `push_edge_url` Vault
--      secret was unset (it was), so all three triggers hit
--      `if _key is null or _url is null then return new` and skipped.
--
--   2. `net.http_post(body := jsonb_build_object(...)::text)` — pg_net 0.20
--      (both local and hosted) declares `body jsonb`, so the ::text cast makes
--      the call itself invalid:  42883 function net.http_post(...) does not
--      exist. Verified live against production.
--
--   3. `exception when others then return new` (correct — a notification must
--      never block an order insert) swallowed (2) completely. Nothing was
--      logged anywhere, so the failure was invisible for the life of the v2
--      schema while push_subscriptions kept collecting real device endpoints.
--
-- Fixes here:
--   * _push_edge_url(): Vault → database setting, so it no longer depends on
--     someone remembering a one-off Vault write (which a schema wipe erases).
--   * All three triggers: body passed as jsonb (no cast), and the failure path
--     RAISEs a WARNING so problems land in the Postgres logs instead of
--     vanishing.
--   * push_health(): a one-query answer to "is push wired up?" — the diagnostic
--     that did not exist and would have surfaced this immediately.
-- ============================================================================

-- ─── 1. Edge URL resolution that survives a schema wipe ────────────────────
create or replace function public._push_edge_url()
returns text
language plpgsql
stable
security definer
set search_path to 'public', 'vault'
as $$
declare _url text;
begin
  -- Explicit Vault override wins.
  begin
    select decrypted_secret into _url from vault.decrypted_secrets
    where name = 'push_edge_url' limit 1;
    if _url is not null and _url <> '' and _url like 'http%' then
      return rtrim(_url, '/');
    end if;
  exception when others then null;
  end;

  -- Database-level setting: `alter database postgres set app.settings.push_edge_url = '...'`.
  -- A GUC lives on the database, not the schema, so it survives
  -- `drop schema public cascade` — the wipe that silently killed push before.
  begin
    _url := current_setting('app.settings.push_edge_url', true);
    if _url is not null and _url <> '' and _url like 'http%' then
      return rtrim(_url, '/');
    end if;
  exception when others then null;
  end;

  -- Unset everywhere: no push. Callers must treat this as a hard skip, which
  -- push_health() now reports instead of leaving it invisible.
  return null;
end $$;

-- ─── 2. The three triggers — jsonb body (was ::text → 42883), loud on error ─

create or replace function public.push_notify_new_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    -- NO ::text cast — pg_net 0.20 declares `body jsonb`.
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', new.cafe_id,
      'title', 'New Order #' || upper(left(new.id::text, 6)),
      'body', new.customer_name || ' — ₹' || new.total_amount::int,
      'url', '/owner/orders', '_internal', true
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )
  );
  return new;
exception when others then
  -- Never block the order, but never hide the reason either.
  raise warning 'push_notify_new_order failed for order %: % (%)', new.id, sqlerrm, sqlstate;
  return new;
end $$;

create or replace function public.push_notify_new_booking()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', new.cafe_id,
      'title', 'New Booking',
      'body', new.customer_name || ' — ' || new.booking_date || ' ' || new.booking_time || ' (' || new.persons || ' pax)',
      'url', '/owner/bookings', '_internal', true
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )
  );
  return new;
exception when others then
  raise warning 'push_notify_new_booking failed for booking %: % (%)', new.id, sqlerrm, sqlstate;
  return new;
end $$;

create or replace function public.push_notify_order_ready()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare _key text; _url text;
begin
  if new.status <> 'ready' or old.status = 'ready' then return new; end if;
  if new.customer_user_id is null then return new; end if;

  _key := public._get_push_auth();
  _url := public._push_edge_url();
  if _key is null or _url is null then return new; end if;

  perform net.http_post(
    url := _url || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'user', 'user_id', new.customer_user_id,
      'title', 'Your order is ready! ☕',
      'body', 'Pick up your order at the counter.',
      'url', '/app/orders', '_internal', true
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )
  );
  return new;
exception when others then
  raise warning 'push_notify_order_ready failed for order %: % (%)', new.id, sqlerrm, sqlstate;
  return new;
end $$;

-- ─── 3. Diagnostics — the missing "is push working?" answer ────────────────
-- Returns the exact wiring state that was invisible while 9 devices got
-- nothing. Callable by service role only (in-body guard; the GRANT stays per
-- the P0 crash-safety law).
create or replace function public.push_health()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _url text;
  _key_present boolean;
  _subs int;
  _recent_ok int;
  _recent_fail int;
begin
  if not public.is_service_caller() then
    -- Platform admins may also check their own platform's push wiring.
    if auth.uid() is null or not exists (
      select 1 from public.user_roles
      where user_id = auth.uid() and role = 'super_admin'::public.app_role
    ) then
      raise exception 'Not authorized';
    end if;
  end if;

  _url := public._push_edge_url();
  _key_present := public._get_push_auth() is not null;
  select count(*)::int into _subs from public.push_subscriptions;

  begin
    select
      count(*) filter (where status_code between 200 and 299)::int,
      count(*) filter (where status_code is null or status_code >= 400)::int
    into _recent_ok, _recent_fail
    from net._http_response
    where created > now() - interval '24 hours'
      and content like '%send-push%';
  exception when others then
    _recent_ok := null; _recent_fail := null;
  end;

  return jsonb_build_object(
    'edge_url_set', _url is not null,
    'edge_url', _url,
    'internal_secret_set', _key_present,
    'subscriptions', _subs,
    'dispatches_ok_24h', _recent_ok,
    'dispatches_failed_24h', _recent_fail,
    'ready', _url is not null and _key_present and _subs > 0
  );
end $$;

-- Crash-safety: every public RPC stays executable by anon/authenticated and
-- rejects inside the body (see 20260905030000_function_acl_crash_safety.sql).
grant execute on function public.push_health() to anon, authenticated;
grant execute on function public._push_edge_url() to anon, authenticated;
grant execute on function public.push_notify_new_order() to anon, authenticated;
grant execute on function public.push_notify_new_booking() to anon, authenticated;
grant execute on function public.push_notify_order_ready() to anon, authenticated;

notify pgrst, 'reload schema';
