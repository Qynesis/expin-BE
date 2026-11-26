# syntax=docker/dockerfile:1.7
#
# exin-be API image.
#   docker build -t exin-be .
#   docker compose up -d --build        (API + PostgreSQL, see docker-compose.yml)
#
# Three stages: install → build → a small runtime image that runs as a non-root user and
# cannot change its own code. Debian (not Alpine) because Prisma's engines need glibc + OpenSSL 3.

ARG NODE_IMAGE=node:22-bookworm-slim

# ------------------------------------------------------------------ base: OS packages only
FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ------------------------------------------------------------------ deps: every npm package
FROM base AS deps
COPY package.json package-lock.json ./
# npm ci installs exactly what package-lock.json says (fails if it is out of date: run `npm install` first)
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ------------------------------------------------------------------ build: compile, then drop dev packages
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate \
 && npm run build \
 && npm prune --omit=dev --no-audit --no-fund

# ------------------------------------------------------------------ runtime
FROM base AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    # inside a container the port is fixed and mapped by Docker: never move to another one
    PORT_SCAN_RANGE=0 \
    LOG_DIR=/app/logs \
    STORAGE_LOCAL_DIR=/app/storage \
    NODE_OPTIONS=--enable-source-maps

# code is owned by root and read-only for the app user; only logs/ and storage/ are writable
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0555 /usr/local/bin/entrypoint.sh \
 && mkdir -p /app/logs /app/storage \
 && chown node:node /app/logs /app/storage

USER node
EXPOSE 3000

# the same check a load balancer uses; Docker marks the container unhealthy after 3 misses
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/'+(process.env.API_PREFIX||'api/v1')+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini is PID 1: it forwards SIGTERM to Node (graceful shutdown) and reaps stray processes
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
