# Deploy Weavz on Railway

[Open a new Railway project](https://railway.com/new)

Use a new or empty Railway project. A Railway template button requires a template URL from a workspace. These steps work before a template is created.

## Create the services

1. Add PostgreSQL and Redis to the same Railway environment. Keep their TCP endpoints private.
2. Add a GitHub service using `weavz/weavz-oss` or your fork. For a private repo, grant the Railway GitHub App access to that repository. Use the repository root and the root `Dockerfile`.
3. Prepare an existing S3-compatible bucket that supports path-style requests, for example Cloudflare R2. The app expects the bucket to exist. Railway Buckets may use virtual-hosted URLs, so check the bucket's addressing mode before choosing one.
4. In the app service settings, add `/app/docker-entrypoint.sh migrate` as the **Pre-deploy Command**. Set the health check path to `/health` and allow time for a fresh startup. Leave the image's default start command in place. Recent Railway services use dashboard settings or Railway Infrastructure as Code.

## Configure the app

Set these variables on the app service. If your Postgres or Redis services use different display names, adjust the references.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `ENCRYPTION_KEY` | The 64 hex characters from `openssl rand -hex 32` |
| `BETTER_AUTH_SECRET` | A different secret generated with `openssl rand -hex 32` |
| `STORAGE_ENDPOINT` | The provider's base S3 endpoint |
| `STORAGE_REGION` | The bucket's region, or `auto` for R2 |
| `STORAGE_BUCKET_NAME` | The actual S3 bucket name |
| `STORAGE_ACCESS_KEY_ID` | A key scoped to that bucket |
| `STORAGE_SECRET_ACCESS_KEY` | The corresponding secret |

Under **Public Networking**, generate a domain for the app port, normally 3000. The Docker entrypoint derives its HTTPS origin from `RAILWAY_PUBLIC_DOMAIN`. If you use a custom domain, set `PUBLIC_URL` and `BETTER_AUTH_URL` explicitly to the same HTTPS origin. Configure [sign-in](../../DEPLOYMENT.md#sign-in-on-a-public-origin) before inviting users.

Review the migration and app deploy logs, then request `/health` at the application URL. Start with one app replica and verify MCP storage write/read and queued delivery in a disposable environment. Keep the database, object storage, and encryption key through upgrades.

[Railway private templates](https://docs.railway.com/templates/create#private-repo-support) · [Pre-deploy commands](https://docs.railway.com/deployments/pre-deploy-command) · [Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code)
