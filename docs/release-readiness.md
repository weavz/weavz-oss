# Weavz release verification

## Scope and evidence

Docker Compose is the first release target. A private engineering build previously verified an ARM64 Linux stack (including restart), and a private Cloudflare Workers/Neon core workflow exercised the gateway, execution, integration, migrations and queued callback. This is not a claim that the exact public release was previously exercised on those platforms. The live test did not cover an independent dashboard origin, all providers and shards, or an end-user production OAuth setup. Render and Railway are documented deployment paths, not validated deployments.

## Source-only engineering preview

The repository distributes the reviewed Git source tree. It does not publish a container image, Worker bundle, or SDK package. Docker Compose is the initial test path; provider-by-provider compatibility and operational recovery are outside this preview.

## Before shipping binaries or expanding support

- [ ] Produce an artifact-specific dependency SBOM, reconcile all licenses and notices, and triage advisory findings. Document independently pulled services and their own licenses separately.
- [ ] Run the Docker smoke from a clean clone on each architecture you support. Test a disposable restart, migration, backup/restore, and the supported upgrade path. Record commit, base image digests, toolchain, build/test results, and scope.
- [ ] For each additionally claimed deployment, validate a clean install and the core workflow using an operator-controlled test environment. Verify a real operator-owned OAuth provider separately. Leave untested platforms labeled as such.
- [ ] Verify GitHub Actions permissions and pin external actions to approved full commit SHAs. Check private vulnerability reporting and branch rules. Audit remote repository metadata, PRs, logs, and artifacts before any visibility change.
- [ ] Publish only the separately approved images and checksums that passed release verification. Preserve the public source boundary when adding documentation or examples.

## Publish-time repository metadata

- **GitHub About:** Weavz is an open-source, self-hosted MCP server and API integration platform for AI agents. Connect apps, scope tools by workspace, and automate actions and webhooks.
- **Topics:** `weavz`, `mcp`, `mcp-server`, `model-context-protocol`, `self-hosted`, `api-integrations`, `ai-agents`, `workflow-automation`, `webhooks`, `typescript`, `python`, `docker`.
- **Website:** [weavz.io](https://weavz.io/). Keep the release links pointed at the approved open-source repository, not the private product repo.
