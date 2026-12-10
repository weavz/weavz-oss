import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { adobeFireflyServices } from '../../../packages/core/src/integrations/adobe-firefly-services'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

describe('Adobe Firefly Services embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'adobe-firefly-services': adobeFireflyServices })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'adobe-firefly-services': adobeFireflyServices })
  })

  it('registers Firefly and Photoshop actions with polling triggers', async () => {
    const metadata = await getIntegrationMetadata('adobe-firefly-services')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Adobe Firefly Services')
    expect(Object.keys(metadata!.actions)).toEqual([
      'generate_image',
      'generate_image_async',
      'upload_image',
      'expand_image_async',
      'fill_image',
      'get_firefly_job_status',
      'remove_background',
      'get_photoshop_job_status',
      'custom_firefly_api_call',
      'custom_photoshop_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'firefly_job_completed',
      'photoshop_job_completed',
    ])
  })

  it('retrieves an IMS token and generates images with Adobe auth headers', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input).includes('/ims/token/v3')) return jsonResponse({ access_token: 'adobe-access-token', expires_in: 86399 })
      return jsonResponse({ outputs: [{ image: { url: 'https://signed.example.com/image.png' } }] })
    }) as typeof fetch

    const action = await getIntegrationAction('adobe-firefly-services', 'generate_image')
    const result = await action!.run({
      auth: {
        clientId: 'adobe-client-id',
        clientSecret: 'adobe-client-secret',
        fireflyBaseUrl: 'https://firefly-api.adobe.test',
      },
      propsValue: {
        prompt: 'A product photo on a white background',
        width: 2048,
        height: 2048,
        numVariations: 2,
        promptBiasingLocaleCode: 'en-US',
        style: { presets: ['product_photo'] },
      },
    })

    expect(result).toEqual({ outputs: [{ image: { url: 'https://signed.example.com/image.png' } }] })
    expect(calls[0].url).toBe('https://ims-na1.adobelogin.com/ims/token/v3')
    expect(String(calls[0].init?.body)).toContain('grant_type=client_credentials')
    expect(String(calls[0].init?.body)).toContain('client_id=adobe-client-id')
    expect(calls[1].url).toBe('https://firefly-api.adobe.test/v3/images/generate')
    expect(calls[1].init?.method).toBe('POST')
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer adobe-access-token')
    expect((calls[1].init?.headers as Record<string, string>)['x-api-key']).toBe('adobe-client-id')
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      prompt: 'A product photo on a white background',
      numVariations: 2,
      promptBiasingLocaleCode: 'en-US',
      size: { width: 2048, height: 2048 },
      style: { presets: ['product_photo'] },
    })
  })

  it('uploads images as bytes without Node Buffer', async () => {
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init
      return jsonResponse({ images: [{ id: 'upload-1' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('adobe-firefly-services', 'upload_image')
    const result = await action!.run({
      auth: { clientId: 'adobe-client-id', accessToken: 'adobe-access-token' },
      propsValue: {
        imageBase64: 'AQID',
        contentType: 'image/png',
      },
    })

    expect(result).toEqual({ images: [{ id: 'upload-1' }] })
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('image/png')
    expect(requestInit?.body).toBeInstanceOf(Uint8Array)
    expect(Array.from(requestInit?.body as Uint8Array)).toEqual([1, 2, 3])
  })

  it('starts Photoshop remove-background jobs with v2 payload shape', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ jobId: 'job-1', statusUrl: 'https://image.adobe.io/v2/status/job-1' })
    }) as typeof fetch

    const action = await getIntegrationAction('adobe-firefly-services', 'remove_background')
    const result = await action!.run({
      auth: {
        clientId: 'adobe-client-id',
        accessToken: 'adobe-access-token',
        photoshopBaseUrl: 'https://image.adobe.test',
      },
      propsValue: {
        image: { source: { url: 'https://example.com/input.png' } },
        mode: 'cutout',
        trim: true,
        output: { mediaType: 'image/png' },
      },
    })

    expect(result).toEqual({ jobId: 'job-1', statusUrl: 'https://image.adobe.io/v2/status/job-1' })
    expect(requestUrl).toBe('https://image.adobe.test/v2/remove-background')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      image: { source: { url: 'https://example.com/input.png' } },
      mode: 'cutout',
      trim: true,
      output: { mediaType: 'image/png' },
    })
  })

  it('polls Firefly jobs and emits only on terminal status transition', async () => {
    const { contextStore } = storeContext()
    const responses = [
      { jobId: 'job-1', status: 'running' },
      { jobId: 'job-1', status: 'succeeded', outputs: [{ image: { url: 'https://example.com/out.png' } }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift())) as typeof fetch

    const trigger = await getIntegrationTrigger('adobe-firefly-services', 'firefly_job_completed')
    const context = {
      auth: { clientId: 'adobe-client-id', accessToken: 'adobe-access-token' },
      propsValue: { jobId: 'job-1' },
      store: contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([])
    await expect(trigger!.run(context)).resolves.toEqual([{
      jobId: 'job-1',
      status: 'succeeded',
      outputs: [{ image: { url: 'https://example.com/out.png' } }],
      _dedupe_key: 'adobe-firefly-job:job-1:succeeded',
    }])
  })
})
