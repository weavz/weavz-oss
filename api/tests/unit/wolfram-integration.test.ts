import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { wolfram } from '../../../packages/core/src/integrations/wolfram'

const originalFetch = globalThis.fetch

describe('Wolfram Alpha embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ wolfram })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ wolfram })
  })

  it('registers the source-gated missing integration surface', async () => {
    const metadata = await getIntegrationMetadata('wolfram')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Wolfram Alpha')
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
    expect(Object.keys(metadata!.actions)).toEqual([
      'full_results_query',
      'short_answer',
      'spoken_result',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['query_result_changed'])
  })

  it('calls the Full Results API with JSON output', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return Response.json({ queryresult: { success: true, pods: [] } })
    }) as typeof fetch

    const action = await getIntegrationAction('wolfram', 'full_results_query')
    const result = await action!.run({
      auth: 'APPID',
      propsValue: {
        input: 'integrate x^2',
        format: 'plaintext',
        units: 'metric',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ queryresult: { success: true, pods: [] } })
    expect(url.origin + url.pathname).toBe('https://api.wolframalpha.com/v2/query')
    expect(url.searchParams.get('appid')).toBe('APPID')
    expect(url.searchParams.get('input')).toBe('integrate x^2')
    expect(url.searchParams.get('output')).toBe('json')
    expect(url.searchParams.get('format')).toBe('plaintext')
    expect(url.searchParams.get('units')).toBe('metric')
  })

  it('returns text from the Short Answers API', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return new Response('4')
    }) as typeof fetch

    const action = await getIntegrationAction('wolfram', 'short_answer')
    const result = await action!.run({
      auth: { secret_text: 'APPID' },
      propsValue: { input: '2+2' },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ result: '4' })
    expect(url.origin + url.pathname).toBe('https://api.wolframalpha.com/v1/result')
    expect(url.searchParams.get('appid')).toBe('APPID')
    expect(url.searchParams.get('i')).toBe('2+2')
  })

  it('emits a polling trigger only when a monitored result changes', async () => {
    const responses = ['4', '5']
    globalThis.fetch = vi.fn(async () => new Response(responses.shift() || '5')) as typeof fetch

    const store = new Map<string, unknown>()
    const context = {
      auth: 'APPID',
      propsValue: { input: '2+2', mode: 'short' },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    }

    const trigger = await getIntegrationTrigger('wolfram', 'query_result_changed')

    await expect(trigger!.run(context)).resolves.toEqual([])
    const changed = await trigger!.run(context)

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      input: '2+2',
      mode: 'short',
      result: { result: '5' },
      previousResult: { result: '4' },
    })
    expect((changed[0] as Record<string, unknown>)._dedupe_key).toEqual(expect.stringContaining('2+2:'))
  })
})
