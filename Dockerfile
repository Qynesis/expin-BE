# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
RUN --mount=type=cache,target=/root/.npm npm run db:generate \
 && npm run build \
 && npm prune --omit=dev --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PORT_SCAN_RANGE=0 \
    LOG_DIR=/app/logs \
    LOG_PRETTY=false \
    STORAGE_LOCAL_DIR=/app/storage \
    MAIL_DIR=/app/logs/mail \
    NODE_OPTIONS=--enable-source-maps

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json prisma.config.ts ./
COPY --chmod=0555 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN install -d -o node -g node /app/logs /app/storage

USER node
EXPOSE 3000

# Check HTTP liveness without waking an idle database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "\
    const port = process.env.PORT || 3000; \
    const prefix = (process.env.API_PREFIX?.trim() || 'api/v1').replace(/\\/$/, ''); \
    const path = (prefix && !prefix.startsWith('/') ? '/' : '') + prefix + '/health/live'; \
    fetch('http://127.0.0.1:' + port + path, { signal: AbortSignal.timeout(4000) }) \
      .then(response => process.exit(response.ok ? 0 : 1), () => process.exit(1));"]

# tini is PID 1: it forwards SIGTERM to Node (graceful shutdown) and reaps stray processes
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
