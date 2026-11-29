#!/usr/bin/env bash
# Logical backup: pg_dump (custom format) → integrity check → upload to an S3-compatible
# bucket (Cloudflare R2). Credentials come from the environment only; nothing is logged.
#
#   DATABASE_URL           source database (Neon direct connection string)
#   R2_ACCOUNT_ID          Cloudflare account id (endpoint https://<id>.r2.cloudflarestorage.com)
#   R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY   R2 API token scoped to the backup bucket (write only)
#   R2_BUCKET              bucket name (default bms-backups)
#   BACKUP_DIR             local directory (default: a temp dir, removed afterwards)
#   SKIP_UPLOAD=1          only dump and verify (local drills)
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
BUCKET="${R2_BUCKET:-bms-backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="${BACKUP_DIR:-$(mktemp -d)}"
FILE="$WORK/bms-$STAMP.dump"
cleanup() { [ -z "${BACKUP_DIR:-}" ] && rm -rf "$WORK"; }
trap cleanup EXIT

echo "Dumping database ($(pg_dump --version))…"
pg_dump --format=custom --compress=9 --no-owner --no-privileges --file="$FILE" "$DATABASE_URL"

# A dump that cannot be listed cannot be restored: verify before uploading.
TABLES=$(pg_restore --list "$FILE" | grep -c " TABLE DATA " || true)
[ "$TABLES" -gt 0 ] || { echo "Backup verification failed: no table data in archive" >&2; exit 1; }
SHA=$(shasum -a 256 "$FILE" | cut -d' ' -f1)
SIZE=$(wc -c < "$FILE" | tr -d ' ')
echo "Verified archive: $TABLES tables, $SIZE bytes, sha256 $SHA"

if [ "${SKIP_UPLOAD:-0}" = "1" ]; then echo "SKIP_UPLOAD=1 — kept at $FILE"; exit 0; fi
: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
KEY="postgres/$(date -u +%Y/%m)/bms-$STAMP.dump"
aws s3 cp "$FILE" "s3://$BUCKET/$KEY" --endpoint-url "$ENDPOINT" --metadata "sha256=$SHA,tables=$TABLES" --only-show-errors
echo "Uploaded s3://$BUCKET/$KEY"
