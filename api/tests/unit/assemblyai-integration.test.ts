import { Buffer } from 'node:buffer'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { assemblyai } from '../../../packages/core/src/integrations/assemblyai'

const originalFetch = globalThis.fetch

describe('AssemblyAI embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ assemblyai })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('registers the full action surface as an embedded integration', async () => {
    const metadata = await getIntegrationMetadata('assemblyai')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('AssemblyAI')
    expect(Object.keys(metadata!.actions)).toEqual([
      'uploadFile',
      'transcribe',
      'getTranscript',
      'getTranscriptSentences',
      'getTranscriptParagraphs',
      'getSubtitles',
      'getRedactedAudio',
      'wordSearch',
      'listTranscripts',
      'deleteTranscript',
      'lemurTask',
      'getLemurResponse',
      'purgeLemurRequestData',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([])

    const transcribe = await getIntegrationAction('assemblyai', 'transcribe')
    expect(transcribe!.props).toHaveProperty('audio_url')
    expect(transcribe!.props).toHaveProperty('wait_until_ready')
    expect(transcribe!.props).toHaveProperty('redact_pii_policies')
  })

  it('uploads file payloads directly to the AssemblyAI upload endpoint', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return Response.json({ upload_url: 'https://cdn.assemblyai.com/upload/audio.wav' })
    }) as typeof fetch

    const action = await getIntegrationAction('assemblyai', 'uploadFile')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: {
        file: {
          filename: 'audio.wav',
          extension: 'wav',
          data: Buffer.from('audio-bytes'),
        },
      },
    })

    expect(result).toEqual({ upload_url: 'https://cdn.assemblyai.com/upload/audio.wav' })
    expect(requestUrl).toBe('https://api.assemblyai.com/v2/upload')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('test-key')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream')
    expect(Buffer.from(requestInit?.body as Uint8Array).toString('utf8')).toBe('audio-bytes')
  })

  it('submits transcript jobs without wait-only control props', async () => {
    let body: Record<string, unknown> | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return Response.json({ id: 'tx_123', status: 'queued' })
    }) as typeof fetch

    const action = await getIntegrationAction('assemblyai', 'transcribe')
    const result = await action!.run({
      auth: { secret_text: 'test-key' },
      propsValue: {
        audio_url: 'https://example.com/audio.mp3',
        language_code: 'en_us',
        wait_until_ready: false,
        throw_on_error: true,
        word_boost: [],
        punctuate: true,
      },
    })

    expect(result).toEqual({ id: 'tx_123', status: 'queued' })
    expect(body).toEqual({
      audio_url: 'https://example.com/audio.mp3',
      language_code: 'en_us',
      punctuate: true,
    })
  })

  it('calls text endpoints with query parameters', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return new Response('WEBVTT', { status: 200 })
    }) as typeof fetch

    const action = await getIntegrationAction('assemblyai', 'getSubtitles')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: { id: 'tx_123', format: 'vtt', chars_per_caption: 42 },
    })

    expect(result).toBe('WEBVTT')
    expect(requestUrl).toBe('https://api.assemblyai.com/v2/transcript/tx_123/vtt?chars_per_caption=42')
  })

  it('downloads redacted audio through the file writer when ready', async () => {
    const writes: Array<{ fileName: string; data: Buffer }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === 'https://api.assemblyai.com/v2/transcript/tx_123/redacted-audio') {
        return Response.json({
          status: 'redacted_audio_ready',
          redacted_audio_url: 'https://cdn.assemblyai.com/redacted.mp3',
        })
      }
      return new Response(Buffer.from('redacted-bytes'), { status: 200 })
    }) as typeof fetch

    const action = await getIntegrationAction('assemblyai', 'getRedactedAudio')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: { id: 'tx_123', download_file: true, download_file_name: 'safe.mp3' },
      files: {
        write: async (file: { fileName: string; data: Buffer }) => {
          writes.push(file)
          return 'file://safe.mp3'
        },
      },
    })

    expect(result).toEqual({
      status: 'redacted_audio_ready',
      redacted_audio_url: 'https://cdn.assemblyai.com/redacted.mp3',
      file: 'file://safe.mp3',
    })
    expect(writes[0].fileName).toBe('safe.mp3')
    expect(writes[0].data.toString('utf8')).toBe('redacted-bytes')
  })

  it('maps transcript utility actions to direct REST endpoints', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return Response.json({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('assemblyai', 'wordSearch'))!.run({
      auth: { props: { secret_text: 'test-key' } },
      propsValue: { id: 'tx_123', words: ['alpha', 'beta'] },
    })
    await (await getIntegrationAction('assemblyai', 'listTranscripts'))!.run({
      auth: 'test-key',
      propsValue: { limit: 10, status: 'completed', throttled_only: false },
    })
    await (await getIntegrationAction('assemblyai', 'deleteTranscript'))!.run({
      auth: 'test-key',
      propsValue: { id: 'tx_123' },
    })

    expect(calls.map(call => call.url)).toEqual([
      'https://api.assemblyai.com/v2/transcript/tx_123/word-search?words=alpha%2Cbeta',
      'https://api.assemblyai.com/v2/transcript?limit=10&status=completed&throttled_only=false',
      'https://api.assemblyai.com/v2/transcript/tx_123',
    ])
    expect(calls[2].method).toBe('DELETE')
  })

  it('submits LeMUR tasks and purges request data', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return Response.json({ request_id: 'lemur_123' })
    }) as typeof fetch

    await (await getIntegrationAction('assemblyai', 'lemurTask'))!.run({
      auth: 'test-key',
      propsValue: { prompt: 'Summarize', transcript_ids: ['tx_123'], input_text: '', temperature: 0.2 },
    })
    await (await getIntegrationAction('assemblyai', 'purgeLemurRequestData'))!.run({
      auth: 'test-key',
      propsValue: { request_id: 'lemur_123' },
    })

    expect(calls[0]).toEqual({
      url: 'https://api.assemblyai.com/lemur/v3/generate/task',
      method: 'POST',
      body: { prompt: 'Summarize', transcript_ids: ['tx_123'], temperature: 0.2 },
    })
    expect(calls[1].url).toBe('https://api.assemblyai.com/lemur/v3/lemur_123')
    expect(calls[1].method).toBe('DELETE')
  })

  it('returns normalized custom API responses and supports failsafe errors', async () => {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ account: 'ok' }),
      { status: 202, headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' } }
    )) as typeof fetch

    const action = await getIntegrationAction('assemblyai', 'custom_api_call')
    const result = await action!.run({
      auth: 'test-key',
      propsValue: {
        url: '/v2/account',
        method: 'GET',
        queryParams: { verbose: true },
      },
    }) as { status: number; headers: Record<string, string>; body: unknown }

    expect(result.status).toBe(202)
    expect(result.headers['x-request-id']).toBe('req_1')
    expect(result.body).toEqual({ account: 'ok' })

    globalThis.fetch = vi.fn(async () => new Response('bad request', { status: 400 })) as typeof fetch
    const failsafeResult = await action!.run({
      auth: 'test-key',
      propsValue: { url: '/v2/fail', method: 'GET', failsafe: true },
    })
    expect(failsafeResult).toMatchObject({ status: 400, body: 'bad request' })
  })
})
