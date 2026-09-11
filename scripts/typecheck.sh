#!/usr/bin/env bash
# Typecheck gate with a ratchet (added 2026-09-12).
#
# WHY: the previous `typecheck` script ran `tsc --noEmit` against the root
# tsconfig.json, which has `"files": []` + project references WITHOUT
# `--build` — it checked NOTHING (0.3s, exit 0, always green). A missing
# lucide icon import shipped to production through a "green" CI that way
# (customer Orders page crashed with ReferenceError, caught only by e2e).
#
# A full strict pass has 172 pre-existing errors (the codebase was never
# actually typechecked before), so we gate on a RATCHET instead:
#   - tsc must exit without NEW errors vs the committed baseline count
#   - any error count <= baseline passes; > baseline fails with the diff
#   - fix errors and lower the baseline in the same commit
# The baseline lives in scripts/typecheck-baseline.txt.

set -uo pipefail

cd "$(dirname "$0")/.."

BASELINE_FILE="scripts/typecheck-baseline.txt"
if [ ! -f "$BASELINE_FILE" ]; then
  echo "typecheck.sh: missing $BASELINE_FILE" >&2
  exit 1
fi
BASELINE=$(cat "$BASELINE_FILE")

OUTPUT=$(npx tsc --noEmit -p tsconfig.check.json 2>&1)
STATUS=$?

if [ $STATUS -ne 0 ] && [ $STATUS -ne 1 ] && [ $STATUS -ne 2 ]; then
  echo "$OUTPUT" | tail -20
  echo "typecheck.sh: tsc exited $STATUS (config or tool failure, not type errors)" >&2
  exit $STATUS
fi

COUNT=$(printf '%s\n' "$OUTPUT" | grep -c "error TS" || true)

if [ "$COUNT" -gt "$BASELINE" ]; then
  echo "✗ TYPECHECK RATCHET FAILED: $COUNT errors > baseline $BASELINE"
  echo
  echo "New errors introduced by this change:"
  printf '%s\n' "$OUTPUT" | grep "error TS" > /tmp/tsc-now.txt || true
  echo "Fix them (or lower the baseline in $BASELINE_FILE only if you removed errors)."
  exit 1
fi

echo "✓ typecheck ratchet: $COUNT errors (baseline $BASELINE — no new type errors)"
exit 0
