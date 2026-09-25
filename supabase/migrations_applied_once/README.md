# One-shot migrations (applied 2026-09-26, kept for history — NOT part of the linear sequence)

These were applied to production via `db push` + `migration repair` to reach a
clean-slate rebuild, then moved out of `supabase/migrations/` because a fresh
`db reset`/`start` replays migrations in filename order and the wipe must never
re-run after 01–25 on a fresh database (it would erase everything and break
everything after it).

- `20260926000000_clean_wipe_owner_ordered.sql` — dropped all public objects +
  auth users, recreated an empty public schema with default privileges.
- `20260926000001_reload_pgrst_schema.sql` — `notify pgrst, 'reload schema'`.

Both are recorded as applied on production. Never move them back into
`supabase/migrations/`, and never re-apply them anywhere.
