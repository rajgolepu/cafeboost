-- ============================================================================
-- Migration 26: clean wipe for rebuild (owner-ordered full reset, 2026-09-26)
-- ============================================================================
-- The owner ordered a full database wipe and clean rebuild to reach a
-- production-launch state with zero dummy/test data (the pre-wipe state was
-- QA cafes, test orders, and test accounts from the QA + payment sprints).
--
-- This migration:
--   1. drops the entire public schema (every table, function, policy, view)
--   2. deletes every auth user (identities/sessions/refresh tokens cascade,
--      and public FKs are already gone after the schema drop)
--   3. recreates an EMPTY public schema with the Supabase default
--      privileges (drop schema cascade destroys ALTER DEFAULT PRIVILEGES —
--      re-grant them here or every future CREATE lands without grants)
--
-- Migrations 01-25 are re-applied immediately after this one
-- (`supabase migration repair --status reverted <versions>` + `db push`),
-- producing exactly the v2 schema with zero rows. No seed is applied —
-- the platform starts empty (no cafes, no customers, no owners).
--
-- Backup taken before the wipe: full pg_dump saved out-of-band (2026-09-26).
-- ============================================================================

drop schema public cascade;

-- Auth users (owners, customers, admins — all QA-era accounts).
-- Order matters only for clarity: users cascade to identities/sessions.
delete from auth.refresh_tokens;
delete from auth.sessions;
delete from auth.identities;
delete from auth.users;

create schema public;

grant usage on schema public to anon, authenticated, service_role;
grant all on schema public to postgres, service_role;

alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role;
