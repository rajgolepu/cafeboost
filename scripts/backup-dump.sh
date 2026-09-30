#!/usr/bin/env bash
# CafeBoost DB backup + restore rehearsal (ops hygiene, 2026-09-30).
# A backup you have never restored is a hope, not a backup: dump the FULL
# cluster (auth schema included), then prove the dump by restoring into a
# scratch database and comparing money-table row counts.
#
#   scripts/backup-dump.sh                                  # local: dump + rehearse
#   DB_URL=postgres://... scripts/backup-dump.sh --no-rehearsal   # prod dump
#
# WHY DOCKERIZED pg_dump: host pg_dump (v16) refuses the Postgres 17 server,
# and `supabase db dump` is migration-shaped (omits auth schema). The
# postgres:17 image carries exactly-matched tooling. For prod, DB_URL = the
# Supabase pooler URI; the image must be able to reach it.
#
# Supabase-managed daily backups + PITR exist on paid plans (see
# docs/BACKUP_AND_RECOVERY.md); this dump is the independent self-owned copy.
# Copy ./backups/ output OFF-SITE after the run (git-ignored).
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
PG_IMAGE="${PG_IMAGE:-postgres:17.6-alpine}"
BACKUP_DIR="$(cd "$(dirname "$0")/.." && pwd)/backups"
STAMP="$(date +%Y%m%d_%H%M%S)"
DUMP="$BACKUP_DIR/cafeboost-$STAMP.dump"
REHEARSE=true
[[ "${1:-}" == "--no-rehearsal" ]] && REHEARSE=false

mkdir -p "$BACKUP_DIR"

run_pg() { docker run --rm --network host -v "$BACKUP_DIR:/backups" "$PG_IMAGE" "$@"; }

echo "▸ dumping (via $PG_IMAGE) → $DUMP"
run_pg pg_dump "$DB_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="/backups/$(basename "$DUMP")"

SIZE=$(du -h "$DUMP" | cut -f1)
echo "▸ dump written ($SIZE)"

if [ "$REHEARSE" = true ]; then
  SCRATCH="rehearse_$STAMP"
  HOST_ONLY="${DB_URL%%\?*}"
  echo "▸ rehearsal: restoring into scratch database '$SCRATCH'"
  psql "$HOST_ONLY" -c "drop database if exists \"$SCRATCH\"" -q
  psql "$HOST_ONLY" -c "create database \"$SCRATCH\"" -q

  # Replace ONLY the trailing database segment (the naive ${DB_URL/postgres/x}
  # would rewrite the USERNAME). Works for URLs with or without a query part.
  BASE="${DB_URL%%\?*}"; QUERY="${DB_URL:$(( ${#BASE} ))}"
  SCRATCH_URL="${BASE%/*}/$SCRATCH$QUERY"
  # Tolerant restore: cluster-level objects (pg_cron extension only allowed
  # in cron.database_name, supabase_realtime publication, role grants) cannot
  # apply to the scratch DB. The ACCEPTANCE GATE is the structure + row-count
  # comparison below.
  run_pg pg_restore --dbname="$SCRATCH_URL" --no-owner --no-privileges "/backups/$(basename "$DUMP")" 2>&1 |
    grep -E "ERROR" | grep -vE "already exists|cron.database_name|supabase_realtime" || true

  SRC_TABLES=$(psql "$DB_URL" -tAc "select count(*) from information_schema.tables where table_schema in ('public','auth')")
  DST_TABLES=$(psql "$SCRATCH_URL" -tAc "select count(*) from information_schema.tables where table_schema in ('public','auth')")
  echo "▸ tables (public+auth): source=$SRC_TABLES restored=$DST_TABLES"
  [[ "$SRC_TABLES" == "$DST_TABLES" ]] || { echo "✗ table count mismatch"; exit 1; }

  for t in orders profiles cafes menu_items otp_requests; do
    A=$(psql "$DB_URL" -tAc "select count(*) from public.$t" 2>/dev/null || echo "n/a")
    B=$(psql "$SCRATCH_URL" -tAc "select count(*) from public.$t" 2>/dev/null || echo "n/a")
    [[ "$A" == "$B" ]] || { echo "✗ MISMATCH $t: source=$A restored=$B"; exit 1; }
    echo "  $t: $A rows ✓"
  done
  A=$(psql "$DB_URL" -tAc "select count(*) from auth.users")
  B=$(psql "$SCRATCH_URL" -tAc "select count(*) from auth.users")
  [[ "$A" == "$B" ]] || { echo "✗ MISMATCH auth.users: $A vs $B"; exit 1; }
  echo "  auth.users: $A rows ✓"

  psql "$HOST_ONLY" -c "drop database \"$SCRATCH\"" -q
  echo "✓ rehearsal passed — scratch database dropped"
fi

echo "✓ backup complete: $DUMP"
echo "  → copy it off-site now (object storage / another machine)."
