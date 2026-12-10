import { afterEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { app } from '../../src/app'
import { createMockRuntime, createTestApp, VALID_ORG, VALID_USER } from '../helpers'
import type { Runtime } from '@weavz/core/providers'

function createSessionApp(runtime: Runtime) {
  const testApp = new Hono()
  testApp.use('*', async (c, next) => {
    c.set('runtime', runtime)
    c.set('auth', {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: VALID_USER },
        }),
      },
    } as any)
    await next()
  })
  testApp.route('/', app)
  return testApp
}

function audioForm(file = new File(['audio-bytes'], 'voice.webm', { type: 'audio/webm' })) {
  const form = new FormData()
  form.set('file', file)
  return form
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('playground transcription route', () => {
  it('requires a dashboard session, not service-key auth', async () => {
    const runtime = createMockRuntime()
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: audioForm(),
    })

    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'SESSION_REQUIRED' })
  })

  it('fails closed when transcription is not configured', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(),
    })

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: 'TRANSCRIPTION_NOT_CONFIGURED' })
  })

  it('sends browser audio to OpenRouter STT as base64 JSON', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    runtime.config.voiceTranscriptionProvider = 'openrouter'
    runtime.config.voiceTranscriptionApiKey = 'or-test'
    const fetchMock = vi.fn(async () => Response.json({
      text: 'create a summary',
      usage: { seconds: 1.2, cost: 0.0001 },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      text: 'create a summary',
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini-transcribe',
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer or-test',
      'Content-Type': 'application/json',
    })
    const body = JSON.parse(init.body as string)
    expect(body).toMatchObject({
      model: 'openai/gpt-4o-mini-transcribe',
      input_audio: {
        data: btoa('audio-bytes'),
        format: 'webm',
      },
    })
  })

  it('uses Cloudflare Workers AI without an external transcription key', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    runtime.config.voiceTranscriptionProvider = 'cloudflare-ai'
    runtime.config.voiceTranscriptionModel = '@cf/openai/whisper'
    const aiRun = vi.fn(async () => ({ text: 'create a workflow', usage: { requests: 1 } }))
    runtime.config.voiceTranscriptionAiBinding = { run: aiRun }
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(new File(['wav-bytes'], 'voice.wav', { type: 'audio/wav' })),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      text: 'create a workflow',
      provider: 'cloudflare-ai',
      model: '@cf/openai/whisper',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(aiRun).toHaveBeenCalledWith('@cf/openai/whisper', {
      audio: Array.from(new TextEncoder().encode('wav-bytes')),
    })
  })

  it('prefers the uploaded MIME type over a generic browser recording filename', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    runtime.config.voiceTranscriptionProvider = 'openrouter'
    runtime.config.voiceTranscriptionApiKey = 'or-test'
    const fetchMock = vi.fn(async () => Response.json({ text: 'open settings' }))
    vi.stubGlobal('fetch', fetchMock)
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(new File(['mp4-bytes'], 'voice.webm', { type: 'audio/mp4' })),
    })

    expect(res.status).toBe(200)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.input_audio).toMatchObject({
      data: btoa('mp4-bytes'),
      format: 'mp4',
    })
  })

  it('supports OpenAI-compatible multipart transcription providers', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    runtime.config.voiceTranscriptionProvider = 'openai'
    runtime.config.voiceTranscriptionApiKey = 'oa-test'
    runtime.config.voiceTranscriptionModel = 'gpt-4o-mini-transcribe'
    const fetchMock = vi.fn(async () => Response.json({ text: 'run the action' }))
    vi.stubGlobal('fetch', fetchMock)
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(new File(['wav-bytes'], 'voice.wav', { type: 'audio/wav' })),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      text: 'run the action',
      provider: 'openai',
      model: 'gpt-4o-mini-transcribe',
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer oa-test' })
    expect(init.headers).not.toHaveProperty('Content-Type')
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('model')).toBe('gpt-4o-mini-transcribe')
    expect((init.body as FormData).get('response_format')).toBe('json')
  })

  it('rejects non-audio uploads before calling a provider', async () => {
    const runtime = createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG, role: 'member' }] })
    runtime.config.voiceTranscriptionProvider = 'openrouter'
    runtime.config.voiceTranscriptionApiKey = 'or-test'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const testApp = createSessionApp(runtime)

    const res = await testApp.request('/api/v1/playground/transcribe', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: audioForm(new File(['not audio'], 'notes.txt', { type: 'text/plain' })),
    })

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'UNSUPPORTED_AUDIO_TYPE' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
