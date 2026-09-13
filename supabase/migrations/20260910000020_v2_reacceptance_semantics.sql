-- ============================================================================
-- Backend v2 — Migration 20: pending_reacceptance must mean RE-acceptance
-- ============================================================================
-- Found 2026-09-12 by walking the real signup flow on a phone: a brand-new
-- customer was shown the "We've updated our Terms & Privacy" sheet BEFORE
-- finishing signup, and that sheet is `fixed bottom-16 z-50`, so it physically
-- covered the "Start ordering" button — the customer could not complete
-- signup at all on a phone.
--
-- Why a new user matched: the WHERE clause had a second disjunct
--     or not exists (select 1 from mine m where m.policy_type = d.policy_type)
-- which flagged ANY policy the user has no consent row for, regardless of
-- requires_reacceptance. A new user has no rows, so both policies came back
-- "pending" the moment the session existed.
--
-- The function's actual contract (see the policy_documents comment in
-- migration 14) is: a NEWER version flagged requires_reacceptance=true must be
-- re-accepted by users who accepted an older one. Brand-new users are covered
-- by the signup consent checkbox, which calls record_consent — so dropping the
-- never-accepted clause does not create a gap, it stops the false nag.
-- ============================================================================

create or replace function public.pending_reacceptance()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _pending jsonb;
begin
  if _u is null then
    return jsonb_build_object('pending', jsonb_build_array());
  end if;

  with latest as (
    select d.policy_type, max(d.version) as version
    from public.policy_documents d
    group by d.policy_type
  ),
  material as (
    -- Only versions explicitly flagged as material updates.
    select l.policy_type, l.version
    from latest l
    join public.policy_documents d
      on d.policy_type = l.policy_type and d.version = l.version
    where d.requires_reacceptance
  )
  select coalesce(jsonb_agg(m.policy_type), '[]'::jsonb) into _pending
  from material m
  where exists (
      -- the user DID accept this policy, but at an older version
      select 1 from public.user_consents c
      where c.user_id = _u and c.policy_type = m.policy_type
    )
    and not exists (
      -- …and has not yet accepted the current version
      select 1 from public.user_consents c
      where c.user_id = _u and c.policy_type = m.policy_type
        and c.policy_version >= m.version
    );

  return jsonb_build_object('pending', coalesce(_pending, '[]'::jsonb));
end $$;

grant execute on function public.pending_reacceptance() to anon, authenticated;
notify pgrst, 'reload schema';
