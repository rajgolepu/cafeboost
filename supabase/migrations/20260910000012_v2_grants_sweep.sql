-- ============================================================================
-- Backend v2 — Migration 12: function grants sweep (P0 crash-safety law)
-- ============================================================================
-- THE LAW: bundled Supabase Postgres 17.6 (aarch64) SEGFAULTS the ENTIRE
-- CLUSTER when a role with NO entry in a function's proacl executes it.
-- PostgREST exposes every public function at /rest/v1/rpc/<name> to anon,
-- so a REVOKE-only function is a one-request full-platform DoS.
--
-- Therefore: EVERY public function gets GRANT EXECUTE to anon +
-- authenticated, and protection is IN THE BODY (service guards, ownership
-- checks, in-band errors). This sweep is idempotent and covers every
-- non-trigger function in public.
--
-- The regression suite (src/test/integration/p0-crash-safety.test.ts) walks
-- pg_proc and FAILS THE BUILD if any function regresses to the crash-prone
-- shape. Trigger-only functions are exempt (PostgREST 404s them by design:
-- they take no callable args or are trigger-type).
--
-- Trigger-only functions exempt from anon grant (verify before editing this
-- list — an exemption must never be a security boundary, only trigger fns):
--   handle_new_user, handle_user_claimed, set_updated_at, sync_profile_role_cache,
--   generate_invoice_number, enforce_subscription_gate, validate_table_order,
--   credit_loyalty_on_paid, notify_owner_new_order, notify_owner_new_booking,
--   notify_owner_reward_redeemed, occupy_table_on_order, close_table_session_on_order,
--   push_notify_new_order, push_notify_new_booking, push_notify_order_ready,
--   cafe_create_default_subscription, seed_default_tables_for_cafe,
--   subscription_plans_price_change
-- ============================================================================

do $$
declare
  _fn record;
begin
  for _fn in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on p.pronamespace = n.oid
    where n.nspname = 'public'
      and p.prorettype <> 'trigger'::regtype
      -- trigger-marker prefix (our private helpers stay anon-granted too —
      -- crash-safety beats obscurity; their bodies self-guard)
    order by p.proname
  loop
    execute format('grant execute on function public.%s to anon, authenticated', _fn.proname);
    -- GRANT by name covers all overloads; v2 has none, but be safe.
  end loop;
end $$;

-- Explicit re-grants for the trigger-only exemption list ABOVE are NOT done:
-- PostgREST 404s functions whose identity args it cannot construct... but
-- the anon ACL sweep in v1 (20260906091000) taught us the bundled build can
-- still crash on UNEXPECTED lookups. Belt and braces: grant the trigger
-- functions too — they cannot be invoked meaningfully by any caller because
-- they take/return trigger rows, and a grant cannot hurt (their bodies
-- assume trigger context only).

grant execute on function public.handle_new_user() to anon, authenticated;
grant execute on function public.handle_user_claimed() to anon, authenticated;
grant execute on function public.set_updated_at() to anon, authenticated;
grant execute on function public.sync_profile_role_cache() to anon, authenticated;
grant execute on function public.generate_invoice_number() to anon, authenticated;
grant execute on function public.enforce_subscription_gate() to anon, authenticated;
grant execute on function public.validate_table_order() to anon, authenticated;
grant execute on function public.credit_loyalty_on_paid() to anon, authenticated;
grant execute on function public.notify_owner_new_order() to anon, authenticated;
grant execute on function public.notify_owner_new_booking() to anon, authenticated;
grant execute on function public.notify_owner_reward_redeemed() to anon, authenticated;
grant execute on function public.occupy_table_on_order() to anon, authenticated;
grant execute on function public.close_table_session_on_order() to anon, authenticated;
grant execute on function public.push_notify_new_order() to anon, authenticated;
grant execute on function public.push_notify_new_booking() to anon, authenticated;
grant execute on function public.push_notify_order_ready() to anon, authenticated;
grant execute on function public.cafe_create_default_subscription() to anon, authenticated;
grant execute on function public.seed_default_tables_for_cafe() to anon, authenticated;
grant execute on function public.subscription_plans_price_change() to anon, authenticated;

-- Sanity assertion (fails the migration if anything slipped through):
-- every public function must be EXECUTABLE by anon (has_function_privilege
-- resolves both explicit proacl entries and defaults — exactly what the
-- PostgREST anon caller would hit).
do $$
declare _missing text;
begin
  select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
  into _missing
  from pg_proc p
  join pg_namespace n on p.pronamespace = n.oid
  where n.nspname = 'public'
    and not has_function_privilege('anon', p.oid, 'EXECUTE');
  if _missing is not null then
    raise exception 'Crash-safety sweep incomplete — functions not executable by anon: %', _missing;
  end if;
end $$;

notify pgrst, 'reload schema';
