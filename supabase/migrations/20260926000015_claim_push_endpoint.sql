-- Shared-browser push endpoint ownership (2026-09-26 round-3 review):
-- push_subscriptions RLS is own-only, so account B can never delete
-- account A's row for the same browser endpoint — leaving BOTH rows live
-- (A keeps receiving pushes meant for the device) or B permanently
-- blocked. claim_push_endpoint is the explicit-toggle path: the CURRENT
-- browser user claims the endpoint, previous owners' rows for it are
-- removed, and B's row is upserted. Security definer is required to cross
-- the RLS boundary; the endpoint URL is an unguessable browser-generated
-- push subscription URL, and the caller must be signed in.

create or replace function public.claim_push_endpoint(
  _endpoint text,
  _p256dh text,
  _auth_key text,
  _cafe_id uuid
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _u uuid := auth.uid();
begin
  if _u is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _endpoint is null or length(_endpoint) < 20 or _p256dh is null or _auth_key is null then
    raise exception 'Invalid push subscription' using errcode = 'invalid_parameter_value';
  end if;

  -- Remove ANY prior owner of this browser endpoint (including this user's
  -- own stale row), then register it under the current identity.
  delete from public.push_subscriptions where endpoint = _endpoint and user_id <> _u;
  insert into public.push_subscriptions (user_id, cafe_id, endpoint, p256dh, auth, user_agent)
  values (_u, _cafe_id, _endpoint, _p256dh, _auth_key, left(current_setting('request.headers', true)::json ->> 'user-agent', 200))
  on conflict (user_id, endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end $$;

-- Crash-safety law: grant + in-body guard.
grant execute on function public.claim_push_endpoint(text, text, text, uuid) to anon, authenticated;
