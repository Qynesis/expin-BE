#!/bin/sh
# Container start: apply database migrations, then run the API.
#   RUN_MIGRATIONS=false   skip migrations (e.g. when a CI job or a single "migrate" container runs them)
#   any arguments          run that command instead, e.g.  docker compose run --rm api node dist/scripts/setup.js --reset-password
set -eu

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

stop_migration() {
  kill -TERM "$migration_pid" 2>/dev/null || :
  wait "$migration_pid" || :
  exit "$1"
}

case "${RUN_MIGRATIONS:-true}" in
  true)
    echo "Applying database migrations…"
    ./node_modules/.bin/prisma migrate deploy &
    migration_pid=$!
    trap 'stop_migration 143' TERM
    trap 'stop_migration 130' INT
    wait "$migration_pid"
    trap - TERM INT
    ;;
  false) ;;
  *)
    echo "RUN_MIGRATIONS must be true or false." >&2
    exit 1
    ;;
esac

exec node dist/main.js
