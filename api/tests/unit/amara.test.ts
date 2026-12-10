import { afterEach, describe, expect, it, vi } from 'vitest'
import { amara } from '../../../packages/core/src/integrations/amara'
const original = globalThis.fetch
const actions = amara._actions as Record<string, { run: (ctx: any) => Promise<any> }>
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Amara', () => {
  it('posts a subtitle revision with encoded identifiers and auth', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}', { status: 201 })); globalThis.fetch = f
    await actions.add_subtitles.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { video_id: 'a/b', language_code: 'en', subtitles: 'WEBVTT', sub_format: 'vtt', action: 'publish' } })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toBe('https://amara.org/api/videos/a%2Fb/languages/en/subtitles/'); expect(init.headers['X-api-key']).toBe('key'); expect(JSON.parse(init.body)).toMatchObject({ subtitles: 'WEBVTT', action: 'publish' })
  })
  it('handles a successful subtitle deletion without JSON body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    await expect(actions.delete_subtitles.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { video_id: 'a', language_code: 'en' } })).resolves.toEqual({ success: true })
  })
})
