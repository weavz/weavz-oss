# Weavz source and dependency provenance

The root [MIT license](../LICENSE) applies to Weavz-owned code. Embedded
adaptations from Activepieces and distributed QuickJS artifacts retain their
own applicable terms; see the [third-party notices](../THIRD_PARTY_NOTICES.md).
The two tracked QuickJS WASM copies retain the [exact upstream combined MIT notice](../licenses/quickjs-emscripten-0.31.0.txt).
The release boundary does not include the Activepieces enterprise edition.

## Trace the distribution

- Inspect [the npm lockfile](../package-lock.json) for the selected package
  versions, integrity values and source archives; a lockfile is not a list of
  every package installed for every architecture.
- Inspect [the exported integration registry](../packages/core/src/integrations/integration-registry.json)
  to distinguish embedded integrations from package-backed definitions.
  Integration metadata is generated and sample responses are not evidence of
  source ownership or permission to redistribute credentials or account data.
- Review the final dashboard, Workers bundles, npm and Python SDK archives,
  and built container images separately. Review the licences of the
  separately pulled Compose images separately from the Weavz source license.

Historical upstream mappings and prior package reviews do not approve an
updated file or dependency. A renewed exact-tree provenance and redistribution
review is required before public distribution; see [release verification](release-readiness.md).

## OpenPGP.js in the Docker image

The Weavz core depends on OpenPGP.js 6.3.0 (declared LGPL-3.0-or-later).
The Amazon S3 OpenPGP decryption action imports it at runtime. The image
copies the installed npm tree, so treat OpenPGP.js as an independently
installed component included in the distribution. It does not inherit
Weavz's MIT license. Before distributing the image, confirm the exact files
in each architecture with the image SBOM, retain the applicable license and
notices, and document how recipients obtain the corresponding upstream
source and exercise the rights granted by that license.

## Connector names, examples and images

The source preview identifies integrations by name and displays text badges or
initials. The public catalog does not bundle vendor logo collections. Display
names identify compatible products and do not imply endorsement. Runtime
catalog metadata uses only the explicit examples maintained in the public
catalog checker, not live examples exported by upstream packages. Other
examples and credentials used by operators are not part of this release.
