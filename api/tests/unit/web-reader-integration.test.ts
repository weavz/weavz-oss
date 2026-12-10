import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { webReader } from '../../../packages/core/src/integrations/web-reader'

const originalFetch = globalThis.fetch

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html' },
  })
}

describe('Web Reader embedded integration', () => {
  beforeEach(() => {
    registerEmbeddedIntegrations({ 'web-reader': webReader })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('exposes fetch_multiple urls as an array property', async () => {
    const metadata = await getIntegrationMetadata('web-reader')

    expect(metadata?.actions.fetch_multiple.props.urls.type).toBe('ARRAY')
    expect(metadata?.actions.fetch_multiple.props.urls.description).toContain('one URL string per item')
  })

  it('returns content metrics and empty-content warnings for fetch_multiple', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/empty')) return htmlResponse('<html><script>window.__app = true</script></html>')
      return htmlResponse('<html><body><h1>Hello</h1><p>World</p></body></html>')
    }) as typeof fetch

    const action = await getIntegrationAction('web-reader', 'fetch_multiple')
    const result = await action!.run({
      propsValue: {
        urls: ['https://example.com/full', 'https://example.com/empty'],
        format: 'text',
      },
    })

    expect(result).toMatchObject({
      count: 2,
      emptyCount: 1,
      format: 'text',
    })
    expect(result.results[0]).toMatchObject({
      url: 'https://example.com/full',
      status: 200,
      content: 'HelloWorld',
      contentLength: 'HelloWorld'.length,
      emptyContent: false,
      error: null,
    })
    expect(result.results[1]).toMatchObject({
      url: 'https://example.com/empty',
      status: 200,
      content: '',
      contentLength: 0,
      emptyContent: true,
      error: null,
    })
    expect(result.results[1].warning).toContain('extracted content is empty')
    expect(result.warnings).toEqual([
      expect.stringContaining('https://example.com/empty: Fetched successfully but extracted content is empty'),
    ])
  })

  it('rejects non-string fetch_multiple urls before fetching', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch

    const action = await getIntegrationAction('web-reader', 'fetch_multiple')

    await expect(action!.run({
      propsValue: {
        urls: ['https://example.com/full', 42],
        format: 'text',
      },
    })).rejects.toThrow('urls[1] must be a non-empty URL string')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('returns empty-content warnings for single text fetches', async () => {
    globalThis.fetch = vi.fn(async () => htmlResponse('<html><script>window.__app = true</script></html>')) as typeof fetch

    const action = await getIntegrationAction('web-reader', 'fetch_as_text')
    const result = await action!.run({
      propsValue: {
        url: 'https://example.com/empty',
      },
    })

    expect(result).toMatchObject({
      url: 'https://example.com/empty',
      status: 200,
      content: '',
      format: 'text',
      contentLength: 0,
      emptyContent: true,
    })
    expect(result.warning).toContain('extracted content is empty')
  })
})
