# Self-hosting and operating Weavz

## Docker Compose

Use Docker Compose on a Linux host or a local compatible engine. Copy
`docker/env.template` to a local `.env` and supply fresh values. Use
`openssl rand -hex 32` to generate the encryption and session secrets.
Use independent values for PostgreSQL and object storage. The test suite
also requires a private `SERVICE_KEY` and uses only disposable data.

Run `docker compose config --quiet` and then `docker compose up -d --build`.
The `migrate` job owns committed schema migrations. The app binds to host
loopback on `APP_PORT` and uses the same origin for the dashboard and API.
Verify `/health` returns healthy. Keep PostgreSQL, Valkey and RustFS object
storage ports private. RustFS is a separate S3-compatible service under its
own Apache-2.0 license. Pin tested component image digests before production
use. Keep the Compose project name stable so an upgrade reuses the same volumes.

For a disposable smoke, run `node scripts/smoke-oss.mjs` with
`WEAVZ_SMOKE_URL` and `WEAVZ_SMOKE_SERVICE_KEY`. A container calling back to
the host needs `WEAVZ_SMOKE_CALLBACK_HOST=host.docker.internal` and an
appropriate callback bind address. Restrict it to the isolated host
network, or execute the test over the private Compose network.

For durable data, back up the Postgres database, object store and encryption
key. Apply migrations once. Rehearse restore before approving an upgrade.

## Sign-in on a public origin

Set `PUBLIC_URL` and `BETTER_AUTH_URL` to the HTTPS origin that users open. On
Railway and Render the Docker entrypoint can use the platform-provided origin.
Set both explicitly before switching to a custom domain.

Configure an OAuth application for your own deployment with the callback URL
`https://weavz.example.com/api/auth/callback/github` or
`https://weavz.example.com/api/auth/callback/google`. Set `GITHUB_CLIENT_ID` and
`GITHUB_CLIENT_SECRET`, or the corresponding `GOOGLE_*` values. For email and
password signup, Weavz requires email verification. The Node runtime supports
Cloudflare Email Sending via `CLOUDFLARE_EMAIL_ACCOUNT_ID`,
`CLOUDFLARE_EMAIL_API_TOKEN`, and a verified `EMAIL_FROM` address. On a local
loopback origin, development verification links are written to the app logs.

## Verify the core workflow

To build a disposable Compose project, run the core test, restart the app, and repeat the test:

```sh
bash scripts/smoke-compose.sh
```

This requires Docker Compose v2, Bash, Python 3, OpenSSL, and curl. It generates local test secrets and removes the isolated stack and its test volumes when it exits. Do not use it with a production Docker context.

Use a disposable instance with a temporary service key for this test. Set
`WEAVZ_SMOKE_URL` and `WEAVZ_SMOKE_SERVICE_KEY`, then run:

```sh
node scripts/smoke-oss.mjs
```

This checks workspace creation, MCP storage write and read-back, and webhook
delivery. Its callback listener must be reachable from Weavz. The smoke test
creates fixture data, so keep its credentials and endpoints scoped to the
test deployment.

## Cloudflare Workers

The candidate includes the existing gateway, execution, integration and
optional shard Worker entrypoints. To create config files, provide a local JSON
input with `prefix`, `publicUrl`, `dashboardUrl`, `hyperdriveId`,
`kvNamespaceId`, `r2Bucket` and optionally `shards` (indices 1–4). Run
`node deploy/cloudflare/generate.mjs --input /path/input.json --output /path/new-dir`.
Keep generated config and credentials separate. Provision the referenced
Hyperdrive, KV, R2 and namespaced queues in the operator account. Queue suffixes
are `webhook-triggers`, `polling-triggers`, `trigger-lifecycle`, and
`webhook-renewal`. Apply committed migrations to operator-owned PostgreSQL
before the Worker test. Use a private, cache-disabled Hyperdrive origin.

Run Wrangler dry runs and deploy callees before callers: selected shards and
integration, then execution, then gateway. Keep all preview and workers.dev
routes disabled until the operator has configured a private test entrypoint.
Use Cloudflare Access before routing any QA request. Configure mandatory auth
and encryption secrets through Wrangler secrets. Never include them in config.
If you enable shards, give execution and the shards the same private
`SHARD_AUTH_SECRET`. Dashboard build artifacts need a separately managed
static origin configured with the API URL. The supplied configs cover the
core API workflow. Native browser/computer and sandbox services are outside
this private verification profile.

For local testing use `--local`, a local PostgreSQL connection and separate
Wrangler dev secrets. Use the gateway config first in a multi-config
`wrangler dev`, with execution and integration as auxiliary Workers.

For the full setup, see the [native Workers deployment guide](docs/deploy/cloudflare.md).
