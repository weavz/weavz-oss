# Deploy Weavz on Render

The [Render Blueprint](../../render.yaml) defines a Docker web service, PostgreSQL, and a Redis-compatible Key Value instance. It connects the database and queue over Render's internal network and disables automatic deployments. Object storage is supplied by the operator.

1. Prepare a private, S3-compatible bucket with path-style access, such as Cloudflare R2. Create credentials scoped to that bucket.
2. Grant the Render GitHub App access to the Weavz repository. Open the [Deploy to Render button](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fweavz%2Fweavz-oss) and review the services and costs before creating them. The web service uses a paid plan for its pre-deploy migration.
3. Enter `ENCRYPTION_KEY` (generate 64 hex characters with `openssl rand -hex 32`), and populate the five `STORAGE_*` values from your bucket. Set `STORAGE_REGION=auto` for R2 and use its account-level S3 endpoint as `STORAGE_ENDPOINT`.
4. Wait for the pre-deploy migration and `/health` to pass. Open the service URL. Weavz uses the Render-provided URL by default. For a custom domain, set both `PUBLIC_URL` and `BETTER_AUTH_URL` to that HTTPS origin before using it for sign-in or callbacks.
5. Configure a sign-in method before inviting users. See [authentication setup](../../DEPLOYMENT.md#sign-in-on-a-public-origin).

Each deploy runs the committed migration journal before starting the app. Keep a single web instance for the initial rollout and preserve the encryption key across deploys. Back up PostgreSQL and the bucket before upgrades.

[Deploy to Render docs](https://render.com/docs/deploy-to-render) · [Blueprint reference](https://render.com/docs/blueprint-spec)
