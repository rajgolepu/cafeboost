-- ═══════════════════════════════════════════════════════════════════════
-- Tier-1 admin: surface GoTrue ban state in the users list so the admin
-- console can offer Ban/Unban (the ban itself is enforced by GoTrue via
-- the admin-user-control edge function, audited to security_audit_log).
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.admin_list_users(p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public, auth'
as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;

  return (
    select coalesce(jsonb_agg(u order by u.created_at desc), '[]'::jsonb)
    from (
      select p.user_id as id, u.email, p.full_name, p.phone, p.role,
             p.created_at,
             (u.banned_until is not null and u.banned_until > now()) as banned,
             (select count(*) from public.cafes c where c.owner_user_id = p.user_id) as cafes_owned,
             exists (select 1 from public.deleted_account_tombstones t
                     where t.email = lower(btrim(coalesce(u.email, '')))) as previously_deleted
      from public.profiles p join auth.users u on u.id = p.user_id
      where p_search is null or p_search = ''
            or p.full_name ilike '%' || p_search || '%'
            or u.email ilike '%' || p_search || '%'
            or coalesce(p.phone,'') ilike '%' || p_search || '%'
      limit 200
    ) u
  );
end $$;
