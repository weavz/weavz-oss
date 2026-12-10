#!/usr/bin/env bash
# Run only against a fresh, disposable local Compose project.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
tmp=$(mktemp -d)
nonce=$(openssl rand -hex 5)
project="weavz-smoke-$nonce"
image="weavz-smoke:$nonce"
env_file="$tmp/compose.env"
dc=(docker compose --env-file "$env_file" -p "$project")
cleanup() {
  "${dc[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
  rm -f "$env_file"
  rmdir "$tmp"
}
trap cleanup EXIT
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
for key in POSTGRES_PASSWORD ENCRYPTION_KEY BETTER_AUTH_SECRET STORAGE_ACCESS_KEY_ID STORAGE_SECRET_ACCESS_KEY SERVICE_KEY; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)" >> "$env_file"
done
printf 'APP_PORT=%s\nPUBLIC_URL=http://127.0.0.1:%s\nBETTER_AUTH_URL=http://127.0.0.1:%s\nWEAVZ_IMAGE=%s\n' "$port" "$port" "$port" "$image" >> "$env_file"

unset POSTGRES_PASSWORD ENCRYPTION_KEY BETTER_AUTH_SECRET STORAGE_ACCESS_KEY_ID STORAGE_SECRET_ACCESS_KEY SERVICE_KEY APP_PORT PUBLIC_URL BETTER_AUTH_URL WEAVZ_IMAGE
"${dc[@]}" config --quiet
"${dc[@]}" up -d --build
wait_for_health() {
  for attempt in {1..45}; do
    if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then return; fi
    sleep 2
  done
  "${dc[@]}" ps -a
  printf '%s\n' 'The disposable stack did not become healthy.' >&2
  return 1
}
smoke() {
  "${dc[@]}" exec -T weavz sh -lc 'WEAVZ_SMOKE_URL=http://127.0.0.1:3000 WEAVZ_SMOKE_SERVICE_KEY="$SERVICE_KEY" node --input-type=module' < scripts/smoke-oss.mjs
}
wait_for_health
smoke
"${dc[@]}" restart weavz
wait_for_health
smoke
