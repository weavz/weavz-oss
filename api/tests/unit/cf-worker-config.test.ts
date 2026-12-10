import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../../..')
const executionWrangler = readFileSync(resolve(root, 'workers/execution/wrangler.toml'), 'utf8')
const computerControlWrangler = readFileSync(resolve(root, 'workers/computer-control/wrangler.jsonc'), 'utf8')
const computerControlConfig = JSON.parse(computerControlWrangler) as {
  env: {
    dev?: { secrets?: { required?: string[] } }
    production?: { secrets?: { required?: string[] } }
  }
}

const queues = [
  ['WEBHOOK_QUEUE', 'webhook-triggers'],
  ['POLLING_QUEUE', 'polling-triggers'],
  ['LIFECYCLE_QUEUE', 'trigger-lifecycle'],
  ['RENEWAL_QUEUE', 'webhook-renewal'],
] as const

function section(prefix: '' | 'env.dev.' | 'env.production.', name: string) {
  return prefix ? `${prefix}${name}` : name
}

function expectSectionContains(toml: string, header: string, expected: string) {
  const pattern = new RegExp(`\\[\\[?${header.replace(/\./g, '\\.')}\\]?\\][\\s\\S]*?${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  expect(toml).toMatch(pattern)
}

function sectionBody(contents: string, startMarker: string, endMarker: string) {
  const start = contents.indexOf(startMarker)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = contents.indexOf(endMarker, start)
  expect(end).toBeGreaterThan(start)
  return contents.slice(start, end)
}

describe('Cloudflare execution worker config', () => {
  it.each([
    ['', 'weavz-dev'] as const,
    ['env.dev.', 'weavz-dev'] as const,
    ['env.production.', 'weavz-prod'] as const,
  ])('declares storage, cache, database, queues, DLQs, and cron for %s', (prefix, queuePrefix) => {
    expectSectionContains(executionWrangler, section(prefix, 'hyperdrive'), 'binding = "HYPERDRIVE"')
    expectSectionContains(executionWrangler, section(prefix, 'kv_namespaces'), 'binding = "DEDUP_KV"')
    expectSectionContains(executionWrangler, section(prefix, 'r2_buckets'), 'binding = "FILES_BUCKET"')

    for (const [binding, suffix] of queues) {
      expect(executionWrangler).toContain(`binding = "${binding}"`)
      expect(executionWrangler).toContain(`queue = "${queuePrefix}-${suffix}"`)
      expect(executionWrangler).toContain(`dead_letter_queue = "${queuePrefix}-${suffix}-dlq"`)
    }

    const triggerHeader = prefix ? `[${prefix}triggers]` : '[triggers]'
    expect(executionWrangler).toContain(`${triggerHeader}\ncrons = ["* * * * *"]`)
  })

  it('requires computer control shared secret in dev and production deployments', () => {
    const devSecrets = sectionBody(executionWrangler, '[env.dev.secrets]', '[env.dev.triggers]')
    const productionSecrets = sectionBody(executionWrangler, '[env.production.secrets]', '# ── Module Aliases')

    expect(devSecrets).toContain('"COMPUTER_CONTROL_WORKER_SECRET"')
    expect(productionSecrets).toContain('"COMPUTER_CONTROL_WORKER_SECRET"')
    expect(computerControlConfig.env.dev?.secrets?.required ?? []).toContain('COMPUTER_CONTROL_WORKER_SECRET')
    expect(computerControlConfig.env.production?.secrets?.required ?? []).toContain('COMPUTER_CONTROL_WORKER_SECRET')
  })
})
