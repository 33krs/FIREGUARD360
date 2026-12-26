# The images of the pilot server, built from the repository root.
FROM restic/restic:0.20.0 AS restic

FROM node:24.24.0-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

FROM base AS build
# The Prisma CLI picks its engine by the server's OpenSSL.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @fireguard/api build && pnpm --filter @fireguard/web build
RUN pnpm --filter @fireguard/api deploy --prod --legacy /runtime \
  && mkdir -p /runtime/dist && cp -r apps/api/dist/. /runtime/dist/

# Applies the migrations, which needs the Prisma CLI that the API does not.
FROM build AS migrate
WORKDIR /app/apps/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM base AS api
ENV NODE_ENV=production
COPY --from=build /runtime ./
USER node
CMD ["node", "dist/main.js"]

FROM caddy:2.11.9-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

# Backs up and restores, with the pg_dump of the server's own version.
FROM postgres:17.11 AS backup
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
COPY --from=restic /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --chmod=755 deploy/backup.sh deploy/backup-daily.sh deploy/restore.sh /usr/local/bin/
COPY deploy/roles.sql /usr/local/share/fireguard/
ENTRYPOINT []
CMD ["backup-daily.sh"]
