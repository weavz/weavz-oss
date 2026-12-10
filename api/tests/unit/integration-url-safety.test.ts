import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertSafePublicHttpsUrl, fetchSafePublicUrl } from '../../../packages/core/src/integrations/url-safety'

const originalFetch = globalThis.fetch

describe('integration URL safety helpers', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('allows public HTTPS URLs', () => {
    const url = assertSafePublicHttpsUrl('https://assets.example.com/file.png')
    expect(url.toString()).toBe('https://assets.example.com/file.png')
  })

  it.each([
    'http://assets.example.com/file.png',
    'https://127.0.0.1/file.png',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/file.png',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://[::1]/file.png',
  ])('rejects unsafe URL %s', value => {
    expect(() => assertSafePublicHttpsUrl(value, { label: 'Asset URL' })).toThrow()
  })

  it('enforces exact host allowlists', () => {
    expect(() => assertSafePublicHttpsUrl('https://evil.example/workflow', {
      label: 'Published workflow URL',
      allowedHosts: ['api.segmind.com'],
    })).toThrow(/allowed host/)
    expect(assertSafePublicHttpsUrl('https://api.segmind.com/workflow', {
      label: 'Published workflow URL',
      allowedHosts: ['api.segmind.com'],
    }).hostname).toBe('api.segmind.com')
  })

  it('does not follow redirects to unsafe targets', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', {
      status: 302,
      headers: { location: 'https://127.0.0.1/private' },
    })) as typeof fetch

    await expect(fetchSafePublicUrl('https://assets.example.com/file.png')).rejects.toThrow(/redirect/)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })
})
