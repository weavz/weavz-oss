# Weavz source preview

Weavz is available as source. Use the [Docker Compose quickstart](../README.md#self-host-weavz-with-docker-compose) to build locally. This repository does not distribute prebuilt containers, Worker bundles, or SDK packages.

## Choose a deployment

Start with [Docker Compose](../DEPLOYMENT.md) on a local machine or [Linux VM](deploy/linux-vm.md). For other environments, follow the guide for [Cloudflare Workers](deploy/cloudflare.md), [Railway](deploy/railway.md), or [Render](deploy/render.md) and run the core workflow in a staging environment before inviting users.

The self-hosted preview covers the core integration workflows. Managed browser, computer, and sandbox services are outside this scope. When choosing a provider, check that the actions and triggers you intend to use are available for your setup.

## Before opening a deployment to users

- Set up HTTPS and configure the sign-in and callback origins for your deployment.
- Use narrowly scoped credentials and keep them out of the source tree.
- Run the [core workflow](../DEPLOYMENT.md#verify-the-core-workflow), then check the specific actions, triggers, and sign-in providers you plan to use.
- Back up PostgreSQL, object storage, and the encryption key. Verify a restore before upgrading.

If you redistribute a build, see the [source and dependency provenance](PROVENANCE.md) and [third-party notices](../THIRD_PARTY_NOTICES.md).
