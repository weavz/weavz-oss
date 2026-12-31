# Weavz: self-hosted MCP server and API integration platform

[![Weavz core checks](https://github.com/weavz/weavz-oss/actions/workflows/core-checks.yml/badge.svg?branch=main)](https://github.com/weavz/weavz-oss/actions/workflows/core-checks.yml)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-weavz-weavz-oss-985b2a8b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-weavz-weavz-oss-985b2a8b)


**Weavz is an open-source, self-hosted MCP server and API integration platform for AI agents and applications.** Connect services in a workspace, choose the tools each MCP client can use, and require human approval for selected actions. The same integrations are available through a REST API and the TypeScript and Python SDKs.

[Docker quickstart](#self-host-weavz-with-docker-compose) · [MCP client setup](#connect-an-mcp-client) · [Human approvals](docs/mcp-tool-approvals.md) · [REST API](api/openapi.yaml) · [Deployment](DEPLOYMENT.md) · [Glama listing](https://glama.ai/mcp/servers/weavz/weavz-oss)

![Weavz architecture: MCP clients or REST and SDK callers connect through a workspace to enabled integration actions or built-in Storage. Operators can require human approval on selected actions.](docs/assets/weavz-mcp-architecture.png)

**Release scope:** This is a source-only engineering preview. Build it locally with Docker Compose to try the core workflow. No prebuilt Weavz image, downloadable build, or managed deployment is provided by this repository.

## What Weavz does

| If you need to… | Use Weavz to… |
| --- | --- |
| Give an agent tools without adding every integration directly to your application | Select workspace actions and expose them to an MCP client in Tool Mode. |
| Call an integration from your backend or workflow | Use the REST API or an SDK with a workspace API key and a configured connection. |
| Connect many users to the same application | Manage workspaces, end users, and per-user or shared connections. |
| React to an event and record a result | Configure supported triggers and webhook delivery; persist files in built-in Storage. |

For a concise documentation index, see [the agent-readable index](llms.txt).

The dashboard and API share an origin in the Docker deployment. PostgreSQL stores application state, Valkey supports the local stack, and RustFS provides S3-compatible object storage. Start with Storage: it needs no external SaaS account and tests the path from the MCP client through Weavz to persisted data.

## Self-host Weavz with Docker Compose

**Prerequisites:** Git, OpenSSL, Docker Engine with Compose v2 (or Docker Desktop with Compose). You do not need a host Node.js or Python install to run the Compose stack. Running from source outside Docker requires Node.js 22.13+ and npm 10.8+.

Clone the repository and generate local credentials.

```sh
git clone https://github.com/weavz/weavz-oss.git
cd weavz-oss

# Create the local configuration once without replacing an existing .env.
umask 077
test ! -e .env && (
  cat docker/env.template | sed -E '/^(POSTGRES_PASSWORD|ENCRYPTION_KEY|BETTER_AUTH_SECRET|STORAGE_ACCESS_KEY_ID|STORAGE_SECRET_ACCESS_KEY)=/d'
  for name in POSTGRES_PASSWORD ENCRYPTION_KEY BETTER_AUTH_SECRET STORAGE_ACCESS_KEY_ID STORAGE_SECRET_ACCESS_KEY; do
    printf '%s=%s\n' "$name" "$(openssl rand -hex 32)"
  done
) > .env

docker compose config --quiet
docker compose up -d --build
docker compose ps -a
# The first start may still be initializing the database and storage.
curl --fail --show-error --retry 45 --retry-delay 2 --retry-connrefused http://127.0.0.1:3000/health
```

Wait until the migration and storage-init jobs exit successfully and Weavz reports healthy. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Sign up on the local dashboard. For local email/password signup, find the verification URL in `docker compose logs weavz`. Do not share logs containing these links.

Only the Weavz port binds to host loopback. Keep `.env`, `SERVICE_KEY`, verification links, and database or storage credentials private. For remote access, configure a TLS reverse proxy and a consistent public/auth origin using the [deployment runbook](DEPLOYMENT.md). Back up PostgreSQL, object storage, and the encryption key. Stopping the stack with `docker compose down` preserves named volumes; don't add `-v` unless you intend to erase the project's data.

### Connect an MCP client

1. Sign in and open a Weavz workspace.
2. Add the built-in **Storage** integration, enable its file actions, and open the workspace MCP configuration.
3. Copy the workspace endpoint and client setup. Authenticate as the intended end user and authorize your MCP client. Keep access scoped to the relevant workspace and actions.
4. In your client, list tools, write a small test file with the enabled Storage tool, and read the same file back.

This quickstart validates local MCP connectivity. It does not require signing in to a third-party integration or enabling code execution. For automated verification including a queued webhook callback, see [verify the core workflow](DEPLOYMENT.md#verify-the-core-workflow).

### Try an approval round trip

After the Storage read/write test, configure a policy that requires approval for the enabled file-write action. Request a write using a new test file. If the call returns `approval_required`, it has not executed. Review the request privately, then retry the same call with the same inputs and supplied idempotency key (when present). Read the file back to confirm the approved write. For a second test, decline the request and verify the new file was not created. See [human approval for MCP tools](docs/mcp-tool-approvals.md).

Using a disposable local workspace and synthetic data is enough to explore the permission and approval flow; you do not need a third-party account. If you run into a setup problem, [open an issue](https://github.com/weavz/weavz-oss/issues) with your platform, Compose version and a minimal reproduction, excluding credentials, verification URLs and approval tokens.

### Troubleshoot the first start

| Symptom | What to check |
| --- | --- |
| Compose reports a missing variable | Run `docker compose config --quiet` from this repository and check that all five generated fields in `.env` are present. Do not paste rendered configuration into an issue. |
| Port 3000 is already occupied | Set `APP_PORT`, `PUBLIC_URL`, and `BETTER_AUTH_URL` consistently to an unused loopback port, then recreate the app. |
| The dashboard is not reachable | Run `docker compose ps -a` and look at `docker compose logs migrate storage-init weavz`. Start by fixing a failed database migration or bucket initialization. |
| The MCP client sees no tools | Confirm you're in the intended workspace, the connection is enabled, and Storage tools are enabled and authorized for the end user. |
| The sign-in link points to the wrong host | Use consistent HTTP loopback origins locally. On an HTTPS origin, configure auth callbacks and use an operator-owned email or OAuth provider. |

## Is Weavz a fit for my project?

- **I want to self-host MCP tools for an AI agent.** Use Docker Compose and start with the built-in Storage integration. This verifies tool discovery and a file write/read round trip without a third-party account.
- **I want a human to approve a sensitive tool call.** Configure an approval policy. A matching call returns `approval_required`; once approved, retry the original call as documented in [human approval for MCP tools](docs/mcp-tool-approvals.md).
- **I need access from a backend rather than an agent.** Use the [REST API and SDKs](#api-and-sdks) with a workspace API key kept on your backend.
- **I need a specific provider or deployment target.** See [what self-hosting supports](docs/self-hosted-mcp.md) and check the [deployment guidance](docs/release-readiness.md) before relying on it in production.

## Deployment and support

| Deployment | Guide | What to expect |
| --- | --- | --- |
| **Docker Compose and Linux VM** | [Docker runbook](DEPLOYMENT.md) and [Linux VM](docs/deploy/linux-vm.md) | The quickest way to run Weavz with its database, cache, and object store. |
| **Cloudflare Workers** | [Native Workers guide](docs/deploy/cloudflare.md) | Worker configuration for your PostgreSQL, Hyperdrive, queues, KV, and R2. |
| **Railway** | [Railway setup](docs/deploy/railway.md) | Build from the root Dockerfile and connect your database, cache, and object store. |
| **Render** | [Render Blueprint](docs/deploy/render.md) | Use the Blueprint to set up the app and connect an S3-compatible bucket. |

Start with Docker Compose. For a deployment others will use, follow the [source preview and deployment guidance](docs/release-readiness.md) for HTTPS, sign-in, and backups.

## API and SDKs

- [REST API OpenAPI specification](api/openapi.yaml)
- [TypeScript SDK docs](sdks/typescript/README.md) and [public repository](https://github.com/weavz/weavz-ts-sdk)
- [Python SDK docs](sdks/python/README.md) and [public repository](https://github.com/weavz/weavz-python-sdk)
- [MCP client and integration examples](https://github.com/weavz/mcp-examples)

For self-hosted use, set the SDK base URL to your own Weavz API origin. Keep workspace API keys in your backend or secret manager, not in public browser bundle code.

## Contributing, security, and license

- [Contributing to Weavz](CONTRIBUTING.md)
- [Reporting a security issue privately](SECURITY.md)
- [MIT license](LICENSE) for Weavz-owned code. See [third-party notices](THIRD_PARTY_NOTICES.md) for upstream license information.
