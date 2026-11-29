#!/usr/bin/env bash
# Runs a project-local PostgreSQL cluster in .local/postgres (no system service).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(brew --prefix postgresql@17 2>/dev/null)/bin}"
DATA="$ROOT/.local/postgres"
PORT="${PGPORT:-54329}"
case "${1:-start}" in
  start)
    if [ ! -d "$DATA" ]; then
      mkdir -p "$DATA"
      "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
    fi
    if "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then echo "postgres already running on $PORT"; exit 0; fi
    "$PGBIN/pg_ctl" -D "$DATA" -l "$ROOT/.local/postgres.log" -o "-p $PORT -k /tmp" -w start >/dev/null
    for db in bms bms_test; do
      "$PGBIN/psql" -h localhost -p "$PORT" -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 \
        || "$PGBIN/createdb" -h localhost -p "$PORT" -U postgres "$db"
    done
    echo "postgres running: postgres://postgres@localhost:$PORT/bms"
    ;;
  stop) "$PGBIN/pg_ctl" -D "$DATA" -w stop ;;
  psql) shift; "$PGBIN/psql" -h localhost -p "$PORT" -U postgres "${@:-bms}" ;;
  *) echo "usage: $0 start|stop|psql"; exit 1 ;;
esac
