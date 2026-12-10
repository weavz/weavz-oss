import { afterEach, expect, it, vi } from 'vitest'
import { satismeter } from '../../../packages/core/src/integrations/satismeter'
import { prerender } from '../../../packages/core/src/integrations/prerender'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('uses the project API key and encodes response pagination', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"data":[]}'))
  await (satismeter as any)._actions.list_responses.run({ auth, propsValue: { project: 'project_1', cursor: 'x+/=', start: '2026-01-01T00:00:00Z' } })
  const [url, options] = fetcher.mock.calls[0]
  expect(new URL(url as string).searchParams.get('pageCursor')).toBe('x+/=')
  expect(new URL(url as string).pathname).toBe('/api/v3/projects/project_1/responses')
  expect(options).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
})
it('rejects invalid SatisMeter identifiers and date ranges before fetch', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch')
  const action = (satismeter as any)._actions.list_responses
  await expect(action.run({ auth, propsValue: { project: '../other' } })).rejects.toThrow()
  await expect(action.run({ auth, propsValue: { project: 'p', start: '2026-02-01T00:00:00Z', end: '2026-01-01T00:00:00Z' } })).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
})
it('rejects SatisMeter redirects before reading the response body', async () => {
  const json = vi.fn(); vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 302, ok: false, json } as any)
  await expect((satismeter as any)._actions.get_project.run({ auth, propsValue: { project: 'p' } })).rejects.toThrow('302')
  expect(json).not.toHaveBeenCalled()
})
it('sends a recache request to the fixed provider endpoint but treats success as uncertain', async () => {
  const text = vi.fn(); const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 200, ok: true, text } as any)
  const result = await (prerender as any)._actions.recache_url.run({ auth, propsValue: { url: 'https://example.com/page' } })
  expect(fetcher.mock.calls[0][0]).toBe('https://api.prerender.io/recache')
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'manual' })
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toEqual({ prerenderToken: 'private-key', url: 'https://example.com/page' })
  expect(result.status).toBe('unknown'); expect(JSON.stringify(result)).not.toContain('private-key'); expect(text).not.toHaveBeenCalled()
})
it('rejects unsafe recache URLs and redirects, and makes network failures uncertain', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch')
  const action = (prerender as any)._actions.recache_url
  await expect(action.run({ auth, propsValue: { url: 'https://127.0.0.1/private' } })).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce({ status: 302, ok: false } as any).mockRejectedValueOnce(new Error('network'))
  await expect(action.run({ auth, propsValue: { url: 'https://example.com' } })).rejects.toThrow('302')
  expect((await action.run({ auth, propsValue: { url: 'https://example.com' } })).status).toBe('unknown')
})
