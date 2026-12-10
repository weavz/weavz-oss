import { afterEach, describe, expect, it, vi } from 'vitest'
import { aivoov } from '../../../packages/core/src/integrations/aivoov'
const original = globalThis.fetch
const actions = aivoov._actions as Record<string, { run: (ctx: any) => Promise<any> }>
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('AiVOOV', () => {
  it('sends the API key and encoded language filter for voices', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('[]')); globalThis.fetch = fetcher
    await actions.list_voices.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { language_code: 'en-US' } })
    expect(String(fetcher.mock.calls[0][0])).toBe('https://aivoov.com/api/v8/voices?language_code=en-US')
    expect(fetcher.mock.calls[0][1].headers['X-API-KEY']).toBe('key')
  })
  it('encodes speech generation and checks rate bounds before sending', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"status":true}')); globalThis.fetch = fetcher
    await actions.create_audio.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { voice_id: 'v1', text: 'Hi & bye', pitch: 0 } })
    const form = new URLSearchParams(fetcher.mock.calls[0][1].body)
    expect(form.get('voice_id[]')).toBe('v1'); expect(form.get('transcribe_text[]')).toBe('Hi & bye'); expect(form.get('transcribe_ssml_pitch_rate[]')).toBe('0')
    await expect(actions.create_audio.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { voice_id: 'v1', text: 'x', speaking_rate: 201 } })).rejects.toThrow('speaking_rate')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
