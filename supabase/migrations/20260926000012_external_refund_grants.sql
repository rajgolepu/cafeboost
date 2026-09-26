-- Crash-safety law conformance (repo law #1: NEVER REVOKE-only — a role with
-- NO proacl entry executing a function SEGFAULTS the bundled Postgres 17.6).
-- Migration 20260926000005 granted service_role and revoked anon/authenticated;
-- the revoke collapses proacl for those roles (dead code today, but a trap).
-- Follow the house convention instead: grant to anon+authenticated and rely
-- on the in-body is_service_caller() guard, which rejects them cleanly.
grant execute on function public.record_external_refund(uuid, text, numeric) to anon, authenticated;
