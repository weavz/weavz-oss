import { afterEach, describe, expect, it, vi } from 'vitest'
import { fomo } from '../../../packages/core/src/integrations/fomo'

afterEach(() => { vi.unstubAllGlobals() })
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const run = (propsValue: Record<string, unknown>) => (fomo as any)._actions.list_events.run({ auth, propsValue })

describe('Fomo event pagination', () => {
  it('uses provider SDK defaults and forwards explicit pagination with token auth', async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    await run({})
    await run({ page: 3, per: 25 })
    expect(fetch.mock.calls[0][0]).toBe('https://api.fomo.com/api/v1/applications/me/events?page=1&per=30')
    expect(fetch.mock.calls[1][0]).toBe('https://api.fomo.com/api/v1/applications/me/events?page=3&per=25')
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Token test-key' } })
  })
  it('rejects out of bounds and non-integer inputs without sending credentials', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const props of [{ page: 0 }, { page: 1.5 }, { page: 1000001 }, { per: 0 }, { per: 101 }, { per: 2.5 }]) {
      await expect(run(props)).rejects.toThrow('Invalid page or events per page')
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})
