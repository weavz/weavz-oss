#!/bin/sh
# Weavz container entrypoint.
#
#   serve (default)  apply optional startup migrations, then run the API server
#                    via tsx: ./node_modules/.bin/tsx --tsconfig api/tsconfig.json \
#                         api/src/entry/node.ts
#   migrate          apply committed Drizzle migrations (one-shot job)
#   wait-for-db      block until DATABASE_URL accepts TCP connections
#   <anything else>  exec'd as-is (e.g. `sh`, `node`, `./node_modules/.bin/tsx`)
#
# Environment knobs:
#   WAIT_FOR_DATABASE=0              skip the TCP readiness wait
#   DATABASE_WAIT_TIMEOUT_SECONDS=60
#   MIGRATE_ON_START=1               run migrations before `serve` (default 0)
#   DRIZZLE_CONFIG=api/drizzle.config.ts   explicit drizzle-kit config
#   SKIP_REQUIRED_ENV_CHECK=1        bypass required-env validation (not advised)

set -eu

APP_DIR="${APP_DIR:-/app}"
cd "$APP_DIR"

log() {
  printf '%s [entrypoint] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

die() {
  log "ERROR: $*"
  exit 1
}

require_env() {
  missing=""
  for name in "$@"; do
    eval "value=\${$name:-}"
    [ -n "$value" ] || missing="$missing $name"
  done
  if [ -n "$missing" ]; then
    if [ "${SKIP_REQUIRED_ENV_CHECK:-0}" = "1" ]; then
      log "WARNING: missing environment variable(s):$missing (SKIP_REQUIRED_ENV_CHECK=1)"
    else
      die "missing required environment variable(s):$missing"
    fi
  fi
}

wait_for_database() {
  if [ "${WAIT_FOR_DATABASE:-1}" = "0" ]; then
    log "database wait disabled (WAIT_FOR_DATABASE=0)"
    return 0
  fi
  node "$APP_DIR/docker/wait-for-db.mjs"
}

# drizzle-kit migrate only accepts --config (dialect/out/dbCredentials come from
# the config file, which in turn can read DATABASE_URL from the environment).
resolve_drizzle_config() {
  if [ -n "${DRIZZLE_CONFIG:-}" ]; then
    [ -f "$APP_DIR/${DRIZZLE_CONFIG#./}" ] || die "DRIZZLE_CONFIG=${DRIZZLE_CONFIG} not found in ${APP_DIR}"
    printf '%s\n' "$DRIZZLE_CONFIG"
    return 0
  fi
  for candidate in \
    api/drizzle.config.ts \
    api/drizzle.config.mts \
    api/drizzle.config.js \
    api/drizzle.config.mjs \
    drizzle.config.ts \
    drizzle.config.mts \
    drizzle.config.js \
    drizzle.config.mjs
  do
    if [ -f "$APP_DIR/$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

run_migrations() {
  require_env DATABASE_URL
  wait_for_database
  config="$(resolve_drizzle_config)" || die "no Drizzle config found in ${APP_DIR}.
  Committed migrations live in api/drizzle, but drizzle-kit needs a config
  (dialect 'postgresql', out pointing at the migrations folder, and
  dbCredentials.url = process.env.DATABASE_URL). Provide one of:
    - api/drizzle.config.ts (or .js/.mjs/.mts) in the image, or
    - DRIZZLE_CONFIG=<path relative to /app>, or
    - set MIGRATE_ON_START=0 and migrate out-of-band.
  drizzle-kit migrate does not accept dialect/url CLI flags in current releases."
  log "applying Drizzle migrations (config: ${config})"
  config_path="$APP_DIR/${config#./}"
  (
    cd "$(dirname "$config_path")"
    "$APP_DIR/node_modules/.bin/drizzle-kit" migrate --config "$(basename "$config_path")"
  )
}

start_server() {
  if [ -z "${PUBLIC_URL:-}" ]; then
    if [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
      PUBLIC_URL="$RENDER_EXTERNAL_URL"
    elif [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
      PUBLIC_URL="https://$RAILWAY_PUBLIC_DOMAIN"
    fi
    export PUBLIC_URL
  fi
  if [ -n "${PUBLIC_URL:-}" ]; then
    export BETTER_AUTH_URL="${BETTER_AUTH_URL:-$PUBLIC_URL}"
  fi

  require_env \
    DATABASE_URL \
    REDIS_URL \
    ENCRYPTION_KEY \
    PUBLIC_URL \
    STORAGE_ENDPOINT \
    STORAGE_ACCESS_KEY_ID \
    STORAGE_SECRET_ACCESS_KEY \
    BETTER_AUTH_SECRET \
    BETTER_AUTH_URL

  [ -f "$APP_DIR/public/index.html" ] || \
    log "WARNING: ${APP_DIR}/public/index.html is missing; dashboard will not be served"

  if [ "${MIGRATE_ON_START:-0}" != "0" ]; then
    run_migrations
  fi

  wait_for_database
  log "starting API server on port ${PORT:-3000}"
  exec ./node_modules/.bin/tsx --tsconfig api/tsconfig.json api/src/entry/node.ts
}

case "${1:-serve}" in
  serve|start)
    start_server
    ;;
  migrate)
    shift
    run_migrations
    ;;
  wait-for-db)
    shift
    node "$APP_DIR/docker/wait-for-db.mjs" "$@"
    ;;
  "")
    start_server
    ;;
  *)
    exec "$@"
    ;;
esac
