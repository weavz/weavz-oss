import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { firecrawl } from '../../../packages/core/src/integrations/firecrawl'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const auth = 'fc_test_key'
const originalFetch = globalThis.fetch

describe('Firecrawl embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ firecrawl })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ firecrawl })
  })

  it('registers Firecrawl as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('firecrawl')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Firecrawl')
    expect(Object.keys(metadata!.actions)).toEqual([
      'scrape',
      'extract',
      'crawl',
      'crawlResults',
      'map',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.firecrawl).toMatchObject({ tier: 'embedded', packageName: './firecrawl/index' })
    expect(getShardBinding('firecrawl')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-firecrawl')
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/firecrawl/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('maps websites through direct fetch with Firecrawl bearer auth', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ success: true, links: ['https://example.com/docs'] })
    }) as typeof fetch

    const action = await getIntegrationAction('firecrawl', 'map')
    const result = await action!.run({
      auth,
      propsValue: { url: 'https://example.com', subdomain: true, limit: 2 },
    })

    expect(result).toEqual({ success: true, links: ['https://example.com/docs'] })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.firecrawl.dev/v2/map')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'Bearer fc_test_key' })
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      url: 'https://example.com',
      sitemap: 'include',
      includeSubdomains: true,
      limit: 2,
    })
  })

  it('confines custom API calls to the Firecrawl API origin', async () => {
    globalThis.fetch = vi.fn() as typeof fetch

    const action = await getIntegrationAction('firecrawl', 'custom_api_call')
    await expect(action!.run({
      auth,
      propsValue: { url: 'https://example.com/scrape', method: 'GET' },
    })).rejects.toThrow('Firecrawl API calls must target https://api.firecrawl.dev')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
