#!/usr/bin/env bash
# Restore a backup archive into a scratch database and run integrity checks.
# Use a throwaway target (e.g. a new Neon branch) — never production.
#
#   scripts/restore-drill.sh <archive.dump> <target DATABASE_URL>
set -euo pipefail
ARCHIVE="${1:?archive path required}"
TARGET="${2:?target database url required}"
case "$TARGET" in *prod*) echo "Refusing: target looks like production" >&2; exit 1;; esac

pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TARGET" "$ARCHIVE"
psql "$TARGET" -v ON_ERROR_STOP=1 -At <<'SQL'
-- Every posted journal entry must balance.
SELECT 'unbalanced journal entries: ' || count(*) FROM (
  SELECT e.id FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
  WHERE e.status = 'posted' GROUP BY e.id HAVING sum(l.debit) <> sum(l.credit)) x;
-- Stock balances must equal the sum of their movements.
SELECT 'stock balance mismatches: ' || count(*) FROM (
  SELECT b.product_id, b.location_id FROM inventory_balances b
  LEFT JOIN inventory_movements m ON m.product_id = b.product_id AND m.location_id = b.location_id
  GROUP BY b.product_id, b.location_id, b.quantity HAVING b.quantity <> coalesce(sum(m.quantity), 0)) y;
SELECT 'organizations: ' || count(*) FROM organizations;
SQL
