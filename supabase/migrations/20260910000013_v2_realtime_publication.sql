-- ============================================================================
-- Backend v2 — Migration 13: realtime publication, cron jobs, cross-domain
-- policies
-- ============================================================================
-- Realtime: explicit per-table ADD TABLE statements — NO swallowed-exception
-- DO blocks (v1's EXCEPTION WHEN OTHERS skipped every statement after the
-- first duplicate; table_sessions never made it into the publication and
-- needed a dedicated migration months later).
--
-- Publication list = the v1 live set PLUS table_sessions (the 2026-09-06
-- table-session feature that v1 missed):
--   activity_logs, bookings, cafe_staff, cafe_subscriptions, kds_devices,
--   loyalty_memberships, loyalty_transactions, menu_items, notifications,
--   orders, payment_attempts, staff_breaks, staff_shifts, tables,
--   table_sessions
-- The frontend subscribes with postgres_changes row filters on:
--   orders, bookings, tables, table_sessions, notifications (verified).
-- ============================================================================

-- ─── Cross-domain policy (needed cafes + orders, so it runs last) ─────────
-- Owner reads the profiles of customers who ordered at their cafe.
create policy "Cafe owner reads customers" on public.profiles
  for select using (
    exists (
      select 1 from public.cafes c
      where c.owner_user_id = (select auth.uid())
        and exists (
          select 1 from public.orders o
          where o.cafe_id = c.id and o.customer_user_id = profiles.user_id
        )
    )
  );

alter publication supabase_realtime add table public.activity_logs;
alter publication supabase_realtime add table public.bookings;
alter publication supabase_realtime add table public.cafe_staff;
alter publication supabase_realtime add table public.cafe_subscriptions;
alter publication supabase_realtime add table public.kds_devices;
alter publication supabase_realtime add table public.loyalty_memberships;
alter publication supabase_realtime add table public.loyalty_transactions;
alter publication supabase_realtime add table public.menu_items;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.payment_attempts;
alter publication supabase_realtime add table public.staff_breaks;
alter publication supabase_realtime add table public.staff_shifts;
alter publication supabase_realtime add table public.tables;
alter publication supabase_realtime add table public.table_sessions;

-- ─── pg_cron jobs ─────────────────────────────────────────────────────────
-- NOTE (law): pg_cron's worker is DISABLED on hosted Supabase — these jobs
-- exist for self-hosted/local and are best-effort. The owner "Sync data"
-- path and the live-count RPCs must never DEPEND on them.

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'refresh-cafe-analytics'
  ) then
    perform cron.schedule(
      'refresh-cafe-analytics',
      '*/30 * * * *',
      $sql$ select public.refresh_cafe_analytics_cron(); $sql$
    );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'sweep-subscription-lifecycle'
  ) then
    perform cron.schedule(
      'sweep-subscription-lifecycle',
      '0 * * * *',
      $sql$ select public.sweep_subscription_lifecycle(); $sql$
    );
  end if;
end $$;

notify pgrst, 'reload schema';
