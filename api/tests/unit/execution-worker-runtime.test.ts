import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Log, LogLevel, Miniflare } from 'miniflare'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const run = promisify(execFile)
const root = fileURLToPath(new URL('../../../', import.meta.url))

describe('execution Worker in workerd', () => {
  it('initializes on the first event and validates requests without request-time code generation', async () => {
    let outputDir: string | undefined
    let worker: Miniflare | undefined
    let outboundRequests = 0
    try {
      // CI builds the actual production entry with the production bundler. A
      // release can run this same proof against its exact emitted bytes.
      let bundle = process.env.WEAVZ_EXECUTION_WORKER_BUNDLE
      if (!bundle) {
        outputDir = await mkdtemp(join(tmpdir(), 'weavz-execution-runtime-'))
        const wrangler = join(dirname(require.resolve('wrangler/package.json')), 'bin/wrangler.js')
        await run(process.execPath, [wrangler, 'deploy', '--dry-run', '--env', 'production', '--outdir', outputDir], {
          cwd: join(root, 'workers/execution'),
          env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
          timeout: 90_000,
          maxBuffer: 4 * 1024 * 1024,
        })
        bundle = join(outputDir, 'index.js')
      }
      const source = await readFile(resolve(bundle), 'utf8')
      const config = await readFile(join(root, 'workers/execution/wrangler.toml'), 'utf8')
      const compatibilityDate = config.match(/^compatibility_date\s*=\s*"([^"]+)"/m)?.[1]
      expect(compatibilityDate).toBeDefined()
      worker = new Miniflare({
        // Explicit modules preserve the emitted artifact and avoid static
        // module discovery walking optional, unused node:sqlite imports.
        modules: [{ type: 'ESModule', path: 'execution-worker.js', contents: source }],
        compatibilityDate,
        compatibilityFlags: ['nodejs_compat'],
        bindings: {
          HYPERDRIVE: { connectionString: 'postgres://unused:unused@127.0.0.1:1/unused' },
          ENCRYPTION_KEY: '12345678901234567890123456789012',
          PUBLIC_URL: 'https://api.example.com',
          BETTER_AUTH_URL: 'https://api.example.com',
          DASHBOARD_URL: 'https://dashboard.example.com',
          BETTER_AUTH_SECRET: 'fixture-secret-that-is-at-least-32-characters',
          SERVICE_KEY: 'runtime-fixture-service-key',
        },
        kvNamespaces: ['DEDUP_KV'],
        log: new Log(LogLevel.WARN),
        outboundService: () => {
          outboundRequests++
          return new Response('Outbound requests blocked by runtime fixture', { status: 599 })
        },
      })
      await worker.ready

      // TypeBox compilers may run at startup, but workerd rejects new Function
      // during an event. A Node-only import test cannot catch this regression.
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await worker.dispatchFetch('https://api.example.com/health')
        expect(response.status, `health attempt ${attempt + 1}`).toBe(200)
        expect(await response.json()).toEqual({ status: 'healthy' })
      }

      const invalidRequests = [
        ['/api/v1/connections', { method: 'POST', body: JSON.stringify({ workspaceId: 'not-a-uuid', integrationName: 3, endUserId: 7 }) }],
        ['/api/v1/partials', { method: 'POST', body: JSON.stringify({ workspaceId: 'not-a-uuid', integrationName: 'slack', name: 'fixture', enforcedKeys: [1, 2, 3] }) }],
        ['/api/v1/connections?limit=abc', {}],
      ] as const
      for (const [path, init] of invalidRequests) {
        const response = await worker.dispatchFetch(`https://api.example.com${path}`, {
          ...init,
          headers: {
            'Content-Type': 'application/json',
            'X-Service-Key': 'runtime-fixture-service-key',
            'X-Org-ID': '550e8400-e29b-41d4-a716-446655440001',
          },
        })
        expect(response.status, path).toBe(400)
        expect(await response.json()).toHaveProperty('error')
      }
      expect(outboundRequests).toBe(0)
    } finally {
      try { await worker?.dispose() } finally {
        if (outputDir) await rm(outputDir, { recursive: true, force: true })
      }
    }
  }, 120_000)
})
