import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { claude } from '../../../packages/core/src/integrations/claude'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const originalFetch = globalThis.fetch

describe('Claude embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ claude })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ claude })
  })

  it('registers Claude as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('claude')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Anthropic Claude')
    expect(Object.keys(metadata!.actions)).toEqual([
      'ask_claude',
      'extract-structured-data',
      'custom_api_call',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.claude).toMatchObject({
      tier: 'embedded',
      packageName: './claude/index',
    })
    expect(getShardBinding('claude')).toBeNull()
    const shardSource = readFileSync(new URL('../../../workers/shard-2/src/index.ts', import.meta.url), 'utf8')
    expect(shardSource).not.toContain("@activepieces/piece-claude")
  })

  it('runs ask_claude through direct fetch with inline image payloads', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return Response.json({ content: [{ type: 'text', text: '  one pixel  ' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('claude', 'ask_claude')
    const result = await action!.run({
      auth: { type: 'SECRET_TEXT', secret_text: 'test-key' },
      propsValue: {
        model: 'claude-3-haiku-20240307',
        prompt: 'Describe the image',
        image: {
          filename: 'pixel.png',
          extension: 'png',
          base64: Buffer.from('png-bytes').toString('base64'),
        },
        roles: [{ role: 'assistant', content: 'Previous answer' }],
        temperature: 0.2,
        maxTokens: 64,
      },
    })

    expect(result).toBe('one pixel')
    expect(requestUrl).toBe('https://api.anthropic.com/v1/messages')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>)['x-api-key']).toBe('test-key')
    expect((requestInit?.headers as Record<string, string>)['anthropic-version']).toBe('2023-06-01')
    const body = JSON.parse(String(requestInit?.body))
    expect(body).toMatchObject({
      model: 'claude-3-haiku-20240307',
      max_tokens: 64,
      temperature: 0.2,
    })
    expect(body.messages[0].role).toBe('user')
    expect(body.messages[0].content[1].source).toMatchObject({
      type: 'base64',
      media_type: 'image/png',
      data: Buffer.from('png-bytes').toString('base64'),
    })
  })

  it('runs ask_claude with signed URL image attachments', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url === 'https://files.weavz.test/pixel.png?token=abc') {
        return new Response(Buffer.from('png-url-bytes'), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      }
      return Response.json({ content: [{ type: 'text', text: 'remote image' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('claude', 'ask_claude')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: {
        model: 'claude-3-haiku-20240307',
        prompt: 'Describe this',
        image: 'https://files.weavz.test/pixel.png?token=abc',
      },
    })

    expect(result).toBe('remote image')
    expect(calls.map(call => call.url)).toEqual([
      'https://files.weavz.test/pixel.png?token=abc',
      'https://api.anthropic.com/v1/messages',
    ])
    const body = JSON.parse(String(calls[1].init?.body))
    expect(body.messages[0].content[1].source).toMatchObject({
      type: 'base64',
      media_type: 'image/png',
      data: Buffer.from('png-url-bytes').toString('base64'),
    })
  })

  it('runs extract-structured-data with PDF document payloads and tool schema', async () => {
    let body: Record<string, any> | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return Response.json({ content: [{ type: 'tool_use', input: { name: 'Ada' } }] })
    }) as typeof fetch

    const action = await getIntegrationAction('claude', 'extract-structured-data')
    const result = await action!.run({
      auth: { secret_text: 'test-key' },
      propsValue: {
        model: 'claude-3-haiku-20240307',
        mode: 'simple',
        prompt: 'Extract fields',
        image: {
          filename: 'sample.pdf',
          extension: 'pdf',
          base64: Buffer.from('%PDF').toString('base64'),
        },
        schema: {
          fields: [
            { name: 'name', type: 'string', description: 'Full name', isRequired: true },
          ],
        },
      },
    })

    expect(result).toEqual({ name: 'Ada' })
    expect(body?.messages[1].content[0]).toMatchObject({
      type: 'document',
      source: {
        type: 'base64',
        media_type: 'application/pdf',
        data: Buffer.from('%PDF').toString('base64'),
      },
    })
    expect(body?.tools[0].input_schema).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Full name' },
      },
      required: ['name'],
    })
  })

  it('supports custom_api_call with injected Claude auth headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return Response.json(
        { data: [{ id: 'claude-3-haiku-20240307' }] },
        { status: 202, headers: { 'x-request-id': 'req_123' } },
      )
    }) as typeof fetch

    const action = await getIntegrationAction('claude', 'custom_api_call')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: {
        url: '/models',
        method: 'GET',
        queryParams: { limit: 1 },
        headers: { 'anthropic-beta': 'test-beta' },
        followRedirects: true,
      },
    }) as { status: number; headers: Record<string, string>; body: unknown }

    expect(requestUrl).toBe('https://api.anthropic.com/v1/models?limit=1')
    expect((requestInit?.headers as Record<string, string>)['x-api-key']).toBe('test-key')
    expect((requestInit?.headers as Record<string, string>)['anthropic-version']).toBe('2023-06-01')
    expect((requestInit?.headers as Record<string, string>)['anthropic-beta']).toBe('test-beta')
    expect(result.status).toBe(202)
    expect(result.headers['x-request-id']).toBe('req_123')
    expect(result.body).toEqual({ data: [{ id: 'claude-3-haiku-20240307' }] })
  })
})
