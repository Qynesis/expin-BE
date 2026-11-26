#!/bin/sh
# Container start: apply database migrations, then run the API.
#   RUN_MIGRATIONS=false   skip migrations (e.g. when a CI job or a single "migrate" container runs them)
#   any arguments          run that command instead, e.g.  docker compose run --rm api node dist/scripts/setup.js --reset-password
set -eu

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then
    echo "Applying database migrations…"
    node node_modules/prisma/build/index.js migrate deploy
  else
    echo "No migrations in prisma/migrations yet – create them with 'npx prisma migrate dev' (see README)." >&2
  fi
fi

exec node dist/main.js
