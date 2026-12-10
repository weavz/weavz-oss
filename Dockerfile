# Weavz container image: API server + prebuilt dashboard.
#
# Build (Docker):
#   docker build -t weavz:local .
# Build (Podman):
#   podman build -t weavz:local .
# Optional private-registry auth (never baked into a layer):
#   docker build --secret id=npmrc,src="$HOME/.npmrc" -t weavz:local .
#
# The final image keeps the full npm dependency tree from the exported
# lockfile, including dev dependencies, because the runtime start command uses
# `tsx` and the migration job uses `drizzle-kit` (today an API dev dependency).
# See DEPLOYMENT.md for operating notes.

ARG NODE_VERSION=22
ARG NPM_REGISTRY=

# ---------------------------------------------------------------------------
# base: shared build toolchain (native npm addons, git deps)
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    npm_config_fund=false \
    npm_config_audit=false \
    npm_config_update_notifier=false

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      git \
      python3 \
      make \
      g++ \
 && rm -rf /var/lib/apt/lists/*

# ---------------------------------------------------------------------------
# deps: `npm ci` from the exact exported lockfile
# ---------------------------------------------------------------------------
FROM base AS deps

ARG NPM_REGISTRY

# Root manifests, postinstall patcher (scripts/patch-deps.mjs and
# scripts/lib/next-static-export-patch.mjs) and every workspace manifest.
# `packages/` is copied whole so that reviewed portable workspaces (core,
# dashboard-core, workers, ...) resolve without guessing the workspace list.
# If the export ever adds another top-level npm workspace, add a COPY line here.
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY api/package.json ./api/
COPY dashboard/package.json ./dashboard/
COPY packages ./packages
COPY workers ./workers
COPY sdks/typescript ./sdks/typescript

# BuildKit/buildah cache for the npm http cache; the optional `npmrc` secret is
# only needed for private registries and is never written to an image layer.
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    if [ -n "${NPM_REGISTRY}" ]; then npm config set registry "${NPM_REGISTRY}"; fi \
 && npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
# build: dashboard bundle (same-origin, so no absolute API URL is baked in)
# ---------------------------------------------------------------------------
FROM deps AS build
ENV NODE_ENV=development

# The export is small; copying the guarded context (see .dockerignore) keeps
# root tsconfigs/vite configs available and avoids brittle per-file lists.
COPY . .

ARG VITE_API_URL=
RUN VITE_API_URL="${VITE_API_URL}" npm run build --workspace=dashboard

# Normalise the dashboard output to /app/public (SPA dist is the primary
# layout; client/ and static-export layouts are tolerated).
RUN set -eu; \
    mkdir -p /app/public; \
    for dir in dashboard/dist dashboard/dist/client dashboard/out dashboard/.next/out; do \
      if [ -f "$dir/index.html" ]; then \
        cp -a "$dir"/. /app/public/; \
        echo "dashboard assets <- $dir"; \
        break; \
      fi; \
    done; \
    test -f /app/public/index.html

# ---------------------------------------------------------------------------
# runtime: non-root API server (default target)
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOME=/home/node
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app/public

# Full dependency tree (see header): tsx + drizzle-kit are required at runtime.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/api ./api
COPY --from=build /app/packages ./packages
COPY --from=build /app/public ./public
COPY package.json LICENSE THIRD_PARTY_NOTICES.md ./
COPY licenses ./licenses
COPY docker-entrypoint.sh ./docker-entrypoint.sh
COPY docker/healthcheck.mjs docker/wait-for-db.mjs docker/init-s3.mjs ./docker/

RUN chmod 0755 /app/docker-entrypoint.sh

# Writable paths the runtime may need, owned by the unprivileged user only
# when explicitly mounted (tmpfs in compose). Everything else stays read-only.
USER node

EXPOSE 3000

# Liveness probe: tries HEALTHCHECK_PATH, then /health, /api/health, ... .
HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 \
  CMD ["node", "/app/docker/healthcheck.mjs"]

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["serve"]
