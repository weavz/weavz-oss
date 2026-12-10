import { describe, expect, it } from 'vitest'
import gateway from '../../../workers/api-gateway/src/index'

describe('gateway notification privacy headers', () => {
  it.each([
    ['no-referrer', 'no-referrer'],
    [undefined, 'strict-origin-when-cross-origin'],
    ['unsafe-url', 'strict-origin-when-cross-origin'],
  ])('preserves only the stricter upstream policy: %s', async (upstream, expected) => {
    const execution = { fetch: async () => new Response('Preference confirmation', { headers: upstream ? { 'Referrer-Policy': upstream } : {} }) }
    const response = await gateway.fetch(new Request('https://platform.example.test/email/preferences'), {
      EXECUTION_WORKER: execution, INTEGRATION_WORKER: execution, ALLOWED_ORIGINS: '',
    } as any)
    expect(response.status).toBe(200)
    expect(response.headers.get('Referrer-Policy')).toBe(expected)
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Strict-Transport-Security')).toContain('includeSubDomains')
  })
})
