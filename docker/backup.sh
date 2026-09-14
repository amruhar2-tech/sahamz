#!/usr/bin/env bash
# Daily database backup (`DEPLOYMENT.md §11`). Installed by cron at 02:00 — the box already
# runs an unrelated backup at 03:00, and overlapping two dumps on a 2-vCPU machine is how
# both end up slow.
#
# WHY THIS MATTERS MORE THAN IT LOOKS. Price history can be re-ingested from the provider in
# an afternoon. `predictions` and `prediction_outcomes` cannot be regenerated at all: they are
# a point-in-time record of what the model said BEFORE the outcome was known, and that is the
# entire evidence base for the product's central finding (`METHODOLOGY.md §12`). A restore is
# the only way to get them back.
set -euo pipefail

OUT=${OUT:-$HOME/backups}
KEEP_DAYS=${KEEP_DAYS:-14}
STAMP=$(date +%F)
FILE="$OUT/sahamz-$STAMP.sql.gz"

mkdir -p "$OUT"
# `--clean --if-exists` so the dump can be replayed into a database that already has the
# schema, which is what a real restore looks like.
docker exec sahamz-db pg_dump -U sahamz --clean --if-exists sahamz | gzip > "$FILE.part"

# A truncated dump that is named like a good one is worse than no dump: it is discovered
# during a restore, which is the worst possible moment. Only a file that survives `gzip -t`
# and ends with pg_dump's own completion marker gets the real name.
gzip -t "$FILE.part"
if ! gunzip -c "$FILE.part" | tail -5 | grep -q 'PostgreSQL database dump complete'; then
  echo "backup: the dump is incomplete — keeping it as $FILE.part for inspection" >&2
  exit 1
fi
mv "$FILE.part" "$FILE"

find "$OUT" -name 'sahamz-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "backup: $FILE ($(du -h "$FILE" | cut -f1)) · $(ls -1 "$OUT"/sahamz-*.sql.gz | wc -l) kept"
