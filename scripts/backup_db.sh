#!/usr/bin/env bash
# Nightly PostgreSQL backup with checksum + retention.
#
#   DATABASE_URL=postgresql+asyncpg://user:pass@host:5432/firstaidpro \
#   BACKUP_DIR=/var/backups/firstaidpro RETENTION_DAYS=14 ./scripts/backup_db.sh
#
# Restore:
#   pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/firstaidpro-YYYYmmdd-HHMMSS.dump
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL (postgresql+asyncpg://… or postgresql://…)}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

# pg_dump speaks libpq, not SQLAlchemy: strip the async driver suffix.
PG_URL="${DATABASE_URL/postgresql+asyncpg/postgresql}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
FILE="$BACKUP_DIR/firstaidpro-$STAMP.dump"

echo "Dumping database to $FILE…"
pg_dump --dbname="$PG_URL" --format=custom --no-owner --no-privileges --file="$FILE"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$FILE" > "$FILE.sha256"
else
  shasum -a 256 "$FILE" > "$FILE.sha256"
fi

echo "Pruning dumps older than $RETENTION_DAYS days…"
find "$BACKUP_DIR" -name 'firstaidpro-*.dump' -type f -mtime "+$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -name 'firstaidpro-*.dump.sha256' -type f -mtime "+$RETENTION_DAYS" -delete

echo "Done: $(du -h "$FILE" | cut -f1) $FILE"
