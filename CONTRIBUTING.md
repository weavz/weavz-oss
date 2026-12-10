# Contributing to Weavz

Start with one change you can describe and verify independently. Include the expected behavior, how you reproduced it with synthetic data, and the tests you ran. Don't share private endpoints, API credentials, customer data, or unredacted logs.

## Work locally

Use Node.js 22.13+ and npm 10.8+, preferably the exact versions recorded for the reviewed release:

```sh
npm ci --no-audit --no-fund
npm run test:release:core
npm run build --workspace=dashboard
```

The release checks cover the supported core path. The broader inherited
`npm run test:node:unit` also includes deployment, marketing-site, and hosted
service tests that reference files outside this distribution. Do not treat a
focused green run as a full-suite pass.

See the [Docker runbook](DEPLOYMENT.md) for service startup and the core smoke test. An integration change should include tests of the behavior it changes; a deployment change should include the target environment, install/upgrade steps, and the verification results. Use test doubles or disposable resources rather than real accounts.

## Before filing an issue or PR

- Check that the issue reproduces on a supported configuration; state the version or commit and operating system.
- Share the smallest sanitized example you can, with expected and actual behavior.
- Clearly label any checks that could not run and why.
- Keep security reports private. See the [security policy](SECURITY.md).
