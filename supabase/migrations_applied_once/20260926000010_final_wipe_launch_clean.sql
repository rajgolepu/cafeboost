-- ============================================================================
-- FINAL pre-launch wipe (owner-ordered, 2026-09-26): after the full payment
-- E2E rounds, wipe every QA/test artifact so production launches clean.
-- Same mechanism as the 09-26 rebuild: drop public + auth users, recreate
-- the schema; the migration files for the whole history are re-applied via
-- repair-revert + push --include-all right after. One-shot — archived.
-- ============================================================================

drop schema public cascade;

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
