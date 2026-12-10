# Wrangler development test limitations

This is a historical note from February 2026 about local Wrangler tests. It is
not a support statement for the current source preview. For current deployment
coverage and limitations, see [release verification](../../../docs/release-readiness.md).

## Local development

Local Wrangler test bundles can exercise service bindings, authentication and
embedded integrations. A dynamically imported npm integration can be missing
from a local bundle, even if that package is installed in Node.js. A passing
local test does not verify a deployed Worker, a particular integration or a
provider's OAuth flow. Use the [Workers deployment guide](../../../docs/deploy/cloudflare.md)
and verify the specific paths you intend to support in your own test environment.
