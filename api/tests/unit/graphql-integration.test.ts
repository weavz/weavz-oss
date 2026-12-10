import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { graphql } from '../../../packages/core/src/integrations/graphql'
import { shouldRouteActionViaNativeExecutor } from '../../src/lib/native-executor/native-executor'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('GraphQL embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ graphql })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ graphql })
  })

  it('registers GraphQL as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('graphql')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('GraphQL')
    expect(metadata!.auth?.type === 'NONE' || metadata!.auth?.type === undefined || metadata!.auth === null).toBe(true)
    expect(Object.keys(metadata!.actions)).toEqual(['send_request'])
    expect(Object.keys(metadata!.triggers)).toEqual([])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.graphql).toMatchObject({ tier: 'embedded', packageName: './graphql/index' })
    expect(getShardBinding('graphql')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-graphql')
      expect(shardSource).not.toContain("'graphql'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/graphql/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('axios')
    expect(source).not.toContain('https-proxy-agent')
    expect(source).not.toContain('http-proxy-agent')
  })

  it('sends normal GraphQL requests through fetch and preserves response envelope shape', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ data: { viewer: { login: 'weavz' } } }, { headers: { 'x-trace-id': 'trace-1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('graphql', 'send_request')
    const result = await action!.run({
      auth: null,
      propsValue: {
        method: 'POST',
        url: 'https://api.example.com/graphql',
        queryParams: { source: 'test' },
        headers: { Authorization: 'Bearer token' },
        query: 'query { viewer { login } }',
        variables: { first: 1 },
        use_proxy: false,
      },
    } as any) as { status: number; headers: Record<string, string>; body: unknown }

    expect(result.status).toBe(200)
    expect(result.body).toEqual({ data: { viewer: { login: 'weavz' } } })
    expect(result.headers['content-type']).toContain('application/json')
    expect(calls[0].url).toBe('https://api.example.com/graphql?source=test')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.redirect).toBe('manual')
    expect(calls[0].init?.body).toBe(JSON.stringify({
      query: 'query { viewer { login } }',
      variables: { first: 1 },
    }))
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer token')
    expect((calls[0].init?.headers as Record<string, string>)['content-type']).toBe('application/json')
  })

  it('keeps proxy settings metadata while routing proxy execution to the native executor layer', async () => {
    const action = await getIntegrationAction('graphql', 'send_request') as any
    const disabledProxyProps = await action.props.proxy_settings.props({ use_proxy: false })
    const enabledProxyProps = await action.props.proxy_settings.props({ use_proxy: true })

    expect(disabledProxyProps).toEqual({})
    expect(Object.keys(enabledProxyProps)).toEqual(['proxy_host', 'proxy_port', 'proxy_username', 'proxy_password'])
    expect(enabledProxyProps.proxy_host.type).toBe('SHORT_TEXT')
    expect(enabledProxyProps.proxy_port.type).toBe('NUMBER')

    expect(shouldRouteActionViaNativeExecutor('graphql', 'send_request', { use_proxy: true })).toBe(true)
    await expect(action.run({
      auth: null,
      propsValue: {
        method: 'POST',
        url: 'https://api.example.com/graphql',
        queryParams: {},
        headers: {},
        query: 'query { ping }',
        variables: {},
        use_proxy: true,
        proxy_settings: { proxy_host: '127.0.0.1', proxy_port: 8080 },
      },
    })).rejects.toThrow('GraphQL proxy mode requires the native executor runtime')
  })

  it('returns an ActivePieces-style failsafe payload for HTTP failures', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ errors: [{ message: 'bad query' }] }, { status: 400 })) as typeof fetch

    const action = await getIntegrationAction('graphql', 'send_request')
    const result = await action!.run({
      auth: null,
      propsValue: {
        method: 'POST',
        url: 'https://api.example.com/graphql',
        queryParams: {},
        headers: {},
        query: 'query { broken }',
        variables: {},
        failsafe: true,
      },
    } as any)

    expect(result).toEqual({
      response: {
        status: 400,
        body: { errors: [{ message: 'bad query' }] },
      },
      request: {
        body: JSON.stringify({ query: 'query { broken }', variables: {} }),
      },
    })
  })
})
