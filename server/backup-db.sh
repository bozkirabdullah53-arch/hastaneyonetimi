#!/bin/sh
set -eu
umask 077

BACKUP_DIR="/opt/hastane/backups"
CONTAINER="release-hospital-db-1"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
TARGET="${BACKUP_DIR}/hastane-db-${STAMP}.sql.gz"
TMP="${TARGET}.tmp"
RAW="${TARGET}.sql.tmp"
trap 'rm -f "$RAW" "$TMP"' EXIT HUP INT TERM

if ! docker exec "$CONTAINER" sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' > "$RAW"; then
  echo "[$(date '+%F %T')] ERROR: pg_dump failed; existing backups retained" >> "$BACKUP_DIR/backup.log"
  exit 1
fi
test -s "$RAW"
grep -q 'PostgreSQL database dump complete' "$RAW"
gzip -9 -c "$RAW" > "$TMP"
gzip -t "$TMP"
mv "$TMP" "$TARGET"
chmod 600 "$TARGET"

SIZE="$(du -h "$TARGET" | cut -f1)"
COUNT="$(ls -1 "${BACKUP_DIR}"/hastane-db-*.sql.gz 2>/dev/null | wc -l | tr -d ' ')"
echo "[$(date '+%F %T')] OK: ${TARGET} (${SIZE}); dump and gzip verified; stored=${COUNT}; existing backups retained" >> "${BACKUP_DIR}/backup.log"
