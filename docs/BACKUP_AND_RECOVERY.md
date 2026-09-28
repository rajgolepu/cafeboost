# Production backup & recovery runbook

**Owner:** platform super-admin · **Last reviewed:** 2026-09-28
**Applies to:** the linked Supabase project `Cafeboost` (`qeocxmqqhhvulfwvahdg`, ap-south-1 Mumbai).

This is the document to follow when customer money and order history exist on
the platform. It was written because the audit found **no backup or recovery
procedure at all** — a destructive migration or a bad deploy had no documented
way back.

---

## 1. What we rely on today

| Layer | Provider | What it gives us |
|---|---|---|
| Postgres | Supabase (managed) | Automated daily backups, **7-day retention**, and PITR (point-in-time recovery) on paid plans |
| Storage (menu images) | Supabase Storage | Snapshotted with the project |
| Auth | Supabase Auth | Included in the project snapshot |
| Edge functions | Supabase Edge | Deployed from git; redeployable, no state |
| Razorpay | Razorpay | **Authoritative record of every payment** — our DB is not the system of record for money |

**The single most important fact:** Razorpay holds the real money truth. If our
`orders`/`payment_attempts` tables are lost, every payment can be re-fetched
from the Razorpay API by `razorpay_payment_id`. Cafes do *not* hold their
money in our database, and neither do we (per-cafe accounts). A total loss of
the database is a serious incident but is **not** a loss of funds.

---

## 2. Before any risky change

Supabase restores are the only recovery path, so protect the window.

```bash
# 1. Confirm PITR is actually enabled and know your window
supabase projects list                       # confirm which ref is prod
# Dashboard → Settings → Database → Point in time recovery → note the oldest timestamp

# 2. Take an explicit logical backup BEFORE migrating (cheap insurance)
mkdir -p ~/backups
pg_dump "$SUPABASE_DB_URL" -Fc \
  -f ~/backups/cafeboost-$(date +%Y%m%d-%H%M%S).dump
ls -lh ~/backups/                        # confirm the file is non-trivial in size
```

A `pg_dump` smaller than a few hundred KB on a platform with real orders means
you connected to the wrong database. **Check the file size.**

Our own migration path already has a safety property worth knowing about:
`deploy.yml` applies migrations **after** CI passes, and the SQL is written to
be idempotent (`create ... if not exists`, `on conflict do nothing`) so a
partial apply can be re-run.

---

## 3. Restore

### 3.1 Logical restore (fast, surgical, preferred)

```bash
createdb cafeboost_restore
pg_restore -d cafeboost_restore --clean --if-exists -Fc ~/backups/cafeboost-<ts>.dump

# Verify before touching prod
psql cafeboost_restore -c "select count(*) from orders;"
psql cafeboost_restore -c "select cafe_id, count(*) from orders group by 1;"
```

Check that order counts and the newest `created_at` match what you expect.
Then swap the connection string / restore in place per the Supabase dashboard
("Restore backup" or point the app at the restored DB).

### 3.2 PITR (for "we lost 40 minutes of writes")

Dashboard → your project → **Restore** → pick a timestamp just before the bad
change → restore to a new project → verify → repoint.

PITR restores to a **new project**, so the ref changes. Update
`SUPABASE_URL` / keys in the target environment afterwards.

### 3.3 Full platform restore

```bash
supabase db push --linked          # re-apply all migrations to the fresh project
supabase functions deploy --project-ref <new-ref>   # redeploy every edge function
```

Verify the secrets the fresh project needs before redeploying (they do NOT
carry over): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET`,
`PUSH_INTERNAL_SECRET`, `SMS_PROVIDER`, `SMS_GATEWAY_*`, `SITE_URL`.

---

## 4. Restoring money records after a data loss

Cafes and the platform never hold funds, so reconciliation is an API replay,
not a bank import.

1. For each `razorpay_payment_id` in Razorpay that has no matching paid order,
   call `GET /v1/payments/:id` with the **cafe's own** keys (per-cafe
   accounts — there is no platform fallback for food money).
2. Write the result with `record_payment_capture(...)` (service-role only).
3. Re-point the Razorpay webhook and let it replay; `payment_attempts` is
   upserted on `(order_id, event, razorpay_payment_id)`, so replays are safe
   no-ops.

**Never** hand-edit `payment_status` on an order. It drives loyalty credit,
the kitchen workflow, and the owner's revenue figures; the RPCs and the ledger
exist so those stay consistent.

---

## 5. Rehearsal

An untested backup is not a backup. Once per quarter, and before any large
migration, do a **restore rehearsal** into a scratch project:

1. `pg_dump` prod → `~/backups/`
2. Restore into a scratch Supabase project
3. `supabase db push` the migration chain onto it
4. Confirm the app boots and one cafe's order list renders
5. Delete the scratch project

Record the date and the result here:

| Date | Rehearsed by | Result |
|---|---|---|
| — | — | not yet rehearsed — **do this before the first paying cafe** |

---

## 6. Incident checklist

1. **Stop the bleeding** — if a migration broke something, deploy the previous
   commit; do not hotfix production SQL in the dashboard.
2. **Assess the blast radius** — which tables, which tenants, is money
   involved? Razorpay is the arbiter for payments.
3. **Snapshot before investigating** — `pg_dump` first, always.
4. **Restore, don't repair by hand** — especially for schema drift.
5. **Reconcile payments** via the Razorpay replay above.
6. **Post-mortem** — record what let it happen and the test that would catch it.

---

## 7. Known gaps

- **Retention is 7 days.** A mistake discovered on day 10 is not recoverable
  without Razorpay replay. Raise this before scaling past a handful of cafes,
  or add daily `pg_dump` to offsite storage.
- **No automated backup monitoring.** Nobody is paged if backups stop.
  Check manually after any infrastructure change.
- **No restore has ever been rehearsed.** Section 5 is the single highest-value
  thing on this page.
