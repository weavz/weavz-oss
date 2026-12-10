import { afterEach, expect, it, vi } from 'vitest'
import { cloro } from '../../../packages/core/src/integrations/cloro'
import { collegeFootballData } from '../../../packages/core/src/integrations/college-football-data'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('posts a paid Cloro request with Bearer auth and documented body', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"success":true,"result":{"text":"answer","sources":[]}}'))
  const result = await (cloro as any)._actions.monitor_chatgpt.run({ auth, propsValue: { prompt: 'question', country: 'us' } })
  expect(f.mock.calls[0][0]).toBe('https://api.cloro.dev/v1/monitor/chatgpt'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
  expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual({ prompt: 'question', country: 'US' }); expect(result.status).toBe('completed')
})
it('reports ambiguous paid calls and rejects redirects before body access', async () => {
  const json = vi.fn(); vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ status: 302, ok: false, json } as any)
  const action = (cloro as any)._actions.monitor_chatgpt, c = { auth, propsValue: { prompt: 'question', country: 'US' } }
  expect((await action.run(c)).status).toBe('unknown'); await expect(action.run(c)).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled()
})
it('encodes a team filter and authenticates a games request', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'))
  await (collegeFootballData as any)._actions.list_games.run({ auth, propsValue: { year: 2024, team: 'A & B' } })
  const u = new URL(f.mock.calls[0][0] as string); expect(u.pathname).toBe('/games'); expect(u.searchParams.get('team')).toBe('A & B'); expect(u.searchParams.get('year')).toBe('2024')
  expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
})
it('rejects bad inputs and redirect responses without reading body', async () => {
  const json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 301, ok: false, json } as any); const action = (collegeFootballData as any)._actions.list_games
  await expect(action.run({ auth, propsValue: { year: -1, team: 'A' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  await expect(action.run({ auth, propsValue: { year: 2024, team: 'A' } })).rejects.toThrow('301'); expect(json).not.toHaveBeenCalled()
})
