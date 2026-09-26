-- P0: infinite recursion between the RLS policies of table_sessions and
-- table_session_members (found 2026-09-26, live: the owner Tables page 500s
-- with 'infinite recursion detected in policy' once a cafe has any session):
--   table_sessions_read  → exists(table_session_members ...) → members RLS
--   table_session_members_read → exists(table_sessions ...) → sessions RLS
--   → recursion.
-- Break the cycle: the member check runs through a SECURITY DEFINER helper
-- (definer bypasses RLS on the inner read), which the sessions policy calls.

create or replace function public.is_table_session_member(_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.table_session_members m
    where m.session_id = _session_id
      and m.user_id = (select auth.uid())
  );
$$;

grant execute on function public.is_table_session_member(uuid) to anon, authenticated;

drop policy if exists "table_sessions_read" on public.table_sessions;
create policy "table_sessions_read" on public.table_sessions
  for select using (
    public.is_cafe_owner((select auth.uid()), cafe_id)
    or public.is_active_cafe_staff((select auth.uid()), cafe_id)
    or public.is_table_session_member(id)
  );

notify pgrst, 'reload schema';
