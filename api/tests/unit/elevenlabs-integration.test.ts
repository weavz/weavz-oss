import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { elevenlabs, elevenlabsAuth } from '../../../packages/core/src/integrations/elevenlabs'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const auth = {
  props: {
    region: 'eu',
    apiKey: 'eleven-key',
  },
}

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function bytesResponse(bytes: number[], contentType = 'audio/mpeg', init: ResponseInit = {}) {
  return new Response(new Uint8Array(bytes), {
    ...init,
    headers: { 'Content-Type': contentType, ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('ElevenLabs embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ elevenlabs })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ elevenlabs })
  })

  it('registers ElevenLabs as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('elevenlabs')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('ElevenLabs')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'list_models',
      'list_voices',
      'get_voice',
      'create_voice_clone',
      'edit_voice',
      'delete_voice',
      'get_voice_settings',
      'update_voice_settings',
      'elevenlabs-text-to-speech',
      'text_to_speech_with_timestamps',
      'speech_to_speech',
      'create_transcript',
      'get_transcript',
      'delete_transcript',
      'create_dialogue',
      'create_dialogue_with_timestamps',
      'generate_sound_effect',
      'isolate_audio',
      'create_forced_alignment',
      'create_dubbing',
      'list_dubs',
      'get_dub',
      'get_dubbed_audio',
      'get_dubbed_transcript',
      'delete_dub',
      'compose_music',
      'compose_music_detailed',
      'create_music_composition_plan',
      'upload_music',
      'separate_music_stems',
      'list_history',
      'get_history_item',
      'get_history_audio',
      'delete_history_item',
      'list_pronunciation_dictionaries',
      'create_pronunciation_dictionary_from_rules',
      'add_pronunciation_dictionary_rules',
      'get_user',
      'get_subscription',
      'list_workspace_webhooks',
      'create_workspace_webhook',
      'update_workspace_webhook',
      'delete_workspace_webhook',
      'custom_api_call',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual(expect.arrayContaining([
      'new_history_item',
      'new_voice',
      'new_pronunciation_dictionary',
      'new_workspace_webhook',
      'dub_status_changed',
      'dub_completed',
    ]))

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.elevenlabs).toMatchObject({ tier: 'embedded', packageName: './elevenlabs/index' })
    expect(getShardBinding('elevenlabs')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-elevenlabs')
      expect(shardSource).not.toContain("'elevenlabs'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/elevenlabs/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@elevenlabs/elevenlabs-js')
    expect(source).not.toContain('axios')
    expect(source).not.toContain('form-data')
  })

  it('validates credentials and resolves model and voice dropdowns through REST', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      const url = String(input)
      if (url.endsWith('/v1/user')) return jsonResponse({ user_id: 'user-1' })
      if (url.endsWith('/v1/models')) return jsonResponse([{ model_id: 'eleven_multilingual_v2', name: 'Multilingual' }])
      if (url.endsWith('/v1/voices')) return jsonResponse({ voices: [{ voice_id: 'voice-1', name: 'Rachel' }] })
      return jsonResponse({}, { status: 404 })
    }) as typeof fetch

    await expect(elevenlabsAuth.validate?.({ auth } as any)).resolves.toEqual({ valid: true })

    const action = await getIntegrationAction('elevenlabs', 'elevenlabs-text-to-speech') as any
    const modelOptions = await action.props.model.options({ auth })
    const voiceOptions = await action.props.voice.options({ auth })

    expect(modelOptions).toEqual({
      disabled: false,
      placeholder: 'Default model',
      options: [{ label: 'Multilingual (eleven_multilingual_v2)', value: 'eleven_multilingual_v2' }],
    })
    expect(voiceOptions).toEqual({
      disabled: false,
      options: [{ label: 'Rachel', value: 'voice-1' }],
    })
    expect(calls.every(call => (call.init?.headers as Record<string, string>)['xi-api-key'] === 'eleven-key')).toBe(true)
  })

  it('writes text-to-speech audio through the Weavz file service', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return bytesResponse([1, 2, 3], 'audio/mpeg')
    }) as typeof fetch

    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    const action = await getIntegrationAction('elevenlabs', 'elevenlabs-text-to-speech')
    const result = await action!.run({
      auth,
      propsValue: {
        voice: 'voice-1',
        model: 'eleven_multilingual_v2',
        text: 'Hello from Weavz',
      },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/api/v1/files?key=audio'
        },
      },
    } as any)

    expect(result).toBe('https://weavz.test/api/v1/files?key=audio')
    expect(calls[0].url).toBe('https://api.eu.residency.elevenlabs.io/v1/text-to-speech/voice-1?output_format=mp3_44100_128')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.body).toBe(JSON.stringify({
      text: 'Hello from Weavz',
      model_id: 'eleven_multilingual_v2',
    }))
    expect((calls[0].init?.headers as Record<string, string>)['xi-api-key']).toBe('eleven-key')
    expect(writes).toHaveLength(1)
    expect(writes[0].fileName).toBe('audio.mp3')
    expect([...writes[0].data]).toEqual([1, 2, 3])
  })

  it('runs custom API calls without leaking auth to non-ElevenLabs hosts', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const action = await getIntegrationAction('elevenlabs', 'custom_api_call')
    const result = await action!.run({
      auth,
      propsValue: {
        url: { url: '/v1/history' },
        method: 'POST',
        headers: { 'x-request-id': 'req-1', 'xi-api-key': 'wrong-key' },
        queryParams: { page_size: 10 },
        body_type: 'json',
        body: { data: { voice_id: 'voice-1' } },
        followRedirects: true,
      },
      files: {
        write: async () => {
          throw new Error('unexpected file write')
        },
      },
    } as any)

    expect(result).toMatchObject({ status: 200, body: { ok: true } })
    expect(calls[0].url).toBe('https://api.eu.residency.elevenlabs.io/v1/history?page_size=10')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.redirect).toBe('manual')
    expect(calls[0].init?.body).toBe(JSON.stringify({ voice_id: 'voice-1' }))
    expect((calls[0].init?.headers as Record<string, string>)['xi-api-key']).toBe('eleven-key')
    expect((calls[0].init?.headers as Record<string, string>)['x-request-id']).toBe('req-1')

    await expect(action!.run({
      auth,
      propsValue: {
        url: { url: 'https://example.com/v1/history' },
        method: 'GET',
        headers: {},
        queryParams: {},
      },
      files: {},
    } as any)).rejects.toThrow('ElevenLabs API calls must target https://api.eu.residency.elevenlabs.io')
    expect(calls).toHaveLength(1)
  })

  it('rejects cross-origin redirects before credentials can leak', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response('', {
        status: 302,
        headers: { Location: 'https://example.com/steal' },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('elevenlabs', 'custom_api_call')
    await expect(action!.run({
      auth,
      propsValue: {
        url: { url: '/v1/history' },
        method: 'GET',
        headers: {},
        queryParams: {},
        followRedirects: true,
      },
      files: {},
    } as any)).rejects.toThrow('ElevenLabs redirect left API origin')

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.eu.residency.elevenlabs.io/v1/history')
    expect((calls[0].init?.headers as Record<string, string>)['xi-api-key']).toBe('eleven-key')
  })

  it('writes binary custom API responses with a content-type derived filename', async () => {
    globalThis.fetch = vi.fn(async () => bytesResponse([7, 8, 9], 'audio/wav')) as typeof fetch

    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    const action = await getIntegrationAction('elevenlabs', 'custom_api_call')
    const result = await action!.run({
      auth,
      propsValue: {
        url: { url: '/v1/voices/voice-1/audio' },
        method: 'GET',
        headers: {},
        queryParams: {},
        response_is_binary: true,
      },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/api/v1/files?key=output'
        },
      },
    } as any)

    expect(result).toMatchObject({
      status: 200,
      body: 'https://weavz.test/api/v1/files?key=output',
    })
    expect(writes).toHaveLength(1)
    expect(writes[0].fileName).toBe('output.wav')
    expect([...writes[0].data]).toEqual([7, 8, 9])
  })

  it('does not persist binary error bodies when failsafe is enabled', async () => {
    globalThis.fetch = vi.fn(async () => bytesResponse([98, 97, 100], 'text/plain', { status: 400 })) as typeof fetch

    const action = await getIntegrationAction('elevenlabs', 'custom_api_call')
    const result = await action!.run({
      auth,
      propsValue: {
        url: { url: '/v1/voices/voice-1/audio' },
        method: 'GET',
        headers: {},
        queryParams: {},
        response_is_binary: true,
        failsafe: true,
      },
      files: {
        write: async () => {
          throw new Error('unexpected file write')
        },
      },
    } as any)

    expect(result).toBe('ElevenLabs API error (400): bad')
  })
})
