# Self-hosted MCP with Weavz

Weavz hosts a Model Context Protocol (MCP) endpoint and an integration API on infrastructure you manage. It makes selected actions from connected services available to AI agents and applications. It does not run the model itself.

## Architecture: client, workspace, integration

An MCP client authenticates to a workspace and discovers the tools exposed to it in Tool Mode. A backend can use the REST API or TypeScript and Python SDKs instead. Configure connections for the intended workspace and end user or the relevant shared connection. Only configure shared access for actions your users are meant to share.

![A caller uses MCP or the REST API to reach enabled workspace integration actions; built-in Storage is available for the initial test.](assets/weavz-mcp-architecture.png)

## What should I try first?

1. Run [Weavz with Docker Compose](../README.md#self-host-weavz-with-docker-compose). The local setup uses PostgreSQL, Valkey and RustFS.
2. Enable the built-in Storage integration and selected file actions in a workspace.
3. Authorize your MCP client using that workspace's configuration. List tools, write a disposable file and read it back.
4. Decide which service and actions you actually want to expose. Use [human approval policies](mcp-tool-approvals.md) where a person should review the call first.

## What should I verify before exposing it to others?

Set up HTTPS, email verification or OAuth where needed, backups and a restore procedure, and narrowly scoped credentials. Test the particular provider, actions and deployment target you intend to rely on. Docker Compose is the first release target. Cloudflare Workers has a separate deployment guide and limited prior core validation; Railway and Render are documented deployment paths, not fully validated targets.

The self-hosted core does not establish support for every catalog integration or managed browser, computer or sandbox service. Read the [deployment runbook](../DEPLOYMENT.md), [release scope](release-readiness.md) and [security policy](../SECURITY.md).
