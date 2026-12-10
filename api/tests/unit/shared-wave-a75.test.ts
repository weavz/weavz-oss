import { afterEach, expect, it, vi } from 'vitest'
import { minimax } from '../../../packages/core/src/integrations/minimax'
import { scrapegraphai } from '../../../packages/core/src/integrations/scrapegraphai'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('generates with fixed MiniMax host and strips reasoning and extra provider fields', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'answer', reasoning_content: 'private-thought' }, finish_reason: 'stop' }], usage: { total_tokens: 10 } })))
  const result = await (minimax as any)._actions.generate_text.run({ auth, propsValue: { prompt: 'hello', model: 'MiniMax-M3', maxTokens: 500 } })
  expect(f.mock.calls[0][0]).toBe('https://api.minimax.io/v1/chat/completions'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
  expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toMatchObject({ model: 'MiniMax-M3', max_completion_tokens: 500, messages: [{ role: 'user', content: 'hello' }] }); expect(result.text).toBe('answer'); expect(JSON.stringify(result)).not.toContain('private-thought')
})
it('reports MiniMax network ambiguity and application error', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(new Response('{"base_resp":{"status_code":1001}}'))
  const a = (minimax as any)._actions.generate_text, c = { auth, propsValue: { prompt: 'hi', model: 'MiniMax-M3', maxTokens: 500 } }
  expect((await a.run(c)).status).toBe('unknown'); await expect(a.run(c)).rejects.toThrow('reported an error')
})
it('extracts supplied HTML with provider auth and no URL fetch', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"id":"r1","json":{"title":"Hi"},"usage":{"promptTokens":5}}'))
  const result = await (scrapegraphai as any)._actions.extract_html.run({ auth, propsValue: { html: '<h1>Hi</h1>', prompt: 'title' } })
  expect(f.mock.calls[0][0]).toBe('https://v2-api.scrapegraphai.com/api/extract'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { 'SGAI-APIKEY': 'private-key' } }); expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual({ html: '<h1>Hi</h1>', prompt: 'title' }); expect(result.result).toEqual({ title: 'Hi' })
})
it('rejects redirects before body parsing and malformed inputs before network', async () => {
  const json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 302, ok: false, json } as any); const a = (scrapegraphai as any)._actions.extract_html
  await expect(a.run({ auth, propsValue: { html: '', prompt: 'p' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  await expect(a.run({ auth, propsValue: { html: 'h', prompt: 'p' } })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled()
})
