# Deploy Weavz on Cloudflare Workers

[Open the Cloudflare dashboard](https://dash.cloudflare.com/)

Deploy the API gateway, execution Worker, and integration Worker together from a local clone. Add the optional shards if your integration catalog needs them. Cloudflare's native deployment button deploys individual Workers apps. This guide provisions the shared resources and deploys the linked Workers in order.

## Prepare PostgreSQL and Cloudflare

You need Node.js 22, npm, a Cloudflare account with Workers access, and an operator-owned PostgreSQL database. Use PostgreSQL 16 or a version you have smoke-tested. A disposable Neon database works for a test and expires automatically unless claimed. Use a direct TLS connection for the Hyperdrive origin.

```sh
npm ci
npx wrangler login
npx wrangler whoami
```

Confirm the target account before provisioning. Use a unique lowercase prefix, for example `weavz-test`. Create a Hyperdrive configuration for the PostgreSQL origin with query caching disabled so reads of session and permission changes stay fresh. Use the dashboard to supply the database URL privately. Keep the resulting Hyperdrive ID.

```sh
PREFIX=weavz-test
npx wrangler kv namespace create "$PREFIX-dedup"
npx wrangler r2 bucket create "$PREFIX-files"
for SUFFIX in webhook-triggers polling-triggers trigger-lifecycle webhook-renewal; do
  npx wrangler queues create "$PREFIX-$SUFFIX"
done
```

Record the KV namespace ID. Run the committed migrations once using a direct PostgreSQL migration connection. Supply `DATABASE_URL` through your shell or secret manager.

```sh
(cd api && ../node_modules/.bin/drizzle-kit migrate)
```

## Generate configuration and deploy

Create a local JSON input outside Git. Fill in your real resource IDs and planned HTTPS origins.

```json
{
  "prefix": "weavz-test",
  "publicUrl": "https://weavz-api.example.com",
  "dashboardUrl": "https://weavz.example.com",
  "hyperdriveId": "replace-with-your-hyperdrive-id",
  "kvNamespaceId": "replace-with-your-kv-namespace-id",
  "r2Bucket": "weavz-test-files",
  "shards": []
}
```

```sh
mkdir -p .wrangler
node deploy/cloudflare/generate.mjs \
  --input /path/to/local-input.json \
  --output .wrangler/weavz
```

Prepare an execution secrets file outside the repository with `ENCRYPTION_KEY` (64 hex characters) and an independently generated `BETTER_AUTH_SECRET`. For a disposable service-key smoke test, include `SERVICE_KEY`. If you enable any shard, add the same `SHARD_AUTH_SECRET` to execution and each enabled shard.

```sh
npx wrangler deploy --dry-run -c .wrangler/weavz/integration.json
npx wrangler deploy --dry-run -c .wrangler/weavz/execution.json
npx wrangler deploy --dry-run -c .wrangler/weavz/api-gateway.json

npx wrangler deploy -c .wrangler/weavz/integration.json
npx wrangler deploy -c .wrangler/weavz/execution.json --secrets-file /path/to/execution-secrets.json
npx wrangler deploy -c .wrangler/weavz/api-gateway.json
```

Deploy enabled shards before execution with their share of the secrets. The generated Workers have public and preview routes disabled. For a private test, access the gateway through a service binding or configure restricted ingress first. When you need an external endpoint, route the selected hostname to the gateway only. For webhook callbacks hosted on another Worker in the same account, validate routing separately. The same-account test used the execution Worker's `global_fetch_strictly_public` compatibility flag.

## Dashboard and operations

The dashboard is a separate static build on this path. Build with the API base URL, then host `dashboard/dist` at the configured dashboard origin:

```sh
VITE_API_URL=https://weavz-api.example.com npm run build --workspace=dashboard
```

Configure sign-in and test cross-origin sessions on your chosen hostnames before inviting users. Check gateway health, database persistence, R2, and delivery through the configured queues. Use a cache-disabled Hyperdrive binding for authorization-sensitive reads, and test backup and restore before upgrading the database.

[Cloudflare deployment buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [Hyperdrive with Neon](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/) · [Workers service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
