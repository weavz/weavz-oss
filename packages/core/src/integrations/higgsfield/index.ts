import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

const BASE_URL = 'https://platform.higgsfield.ai'

type JsonRecord = Record<string, unknown>

type HiggsfieldAuth = {
  apiKey?: unknown
  apiKeySecret?: unknown
  keyPair?: unknown
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed
  }
  if (!isRecord(value)) throw new Error(`${label} must be a JSON object.`)
  return value
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && item !== null && item !== '') cleaned[key] = item
  }
  return cleaned
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function higgsfieldAuthorization(auth: unknown): string {
  const props = customAuthPropsWithLegacySecret<HiggsfieldAuth>(
    auth,
    secret => ({ keyPair: secret }),
    'Higgsfield authentication',
  )
  const keyPair = typeof props.keyPair === 'string' ? props.keyPair.trim() : ''
  if (keyPair) return /^key\s+/i.test(keyPair) ? keyPair : `Key ${keyPair}`
  const apiKey = typeof props.apiKey === 'string' ? props.apiKey.trim() : ''
  const apiKeySecret = typeof props.apiKeySecret === 'string' ? props.apiKeySecret.trim() : ''
  if (!apiKey || !apiKeySecret) throw new Error('Higgsfield API key and API key secret are required.')
  return `Key ${apiKey}:${apiKeySecret}`
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const cleanPath = path.trim().replace(/^\/+/, '')
  if (!cleanPath) throw new Error('Path or model ID is required.')
  const url = new URL(`${BASE_URL}/${cleanPath}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

async function higgsfieldRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: higgsfieldAuthorization(auth),
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Higgsfield API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const higgsfieldAuth = PieceAuth.CustomAuth({
  description: 'Use Higgsfield platform API credentials. Authorization is sent as Key api_key:api_key_secret.',
  required: true,
  props: {
    apiKey: Property.ShortText({ displayName: 'API Key', required: false }),
    apiKeySecret: PieceAuth.SecretText({ displayName: 'API Key Secret', required: false }),
    keyPair: PieceAuth.SecretText({
      displayName: 'Combined Key Pair',
      description: 'Optional api_key:api_key_secret value, or a full Authorization value starting with Key.',
      required: false,
    }),
  },
})

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra Higgsfield request fields for the selected model.',
  required: false,
})

const webhookUrl = Property.ShortText({
  displayName: 'Webhook URL',
  description: 'Optional hf_webhook query parameter. Higgsfield sends final status callbacks; polling triggers also work from request ID.',
  required: false,
})

const submitGeneration = createAction({
  name: 'submit_generation',
  displayName: 'Submit Generation',
  description: 'Submit any Higgsfield model request with a model ID and JSON body.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({ displayName: 'Model ID', description: 'Model path such as higgsfield-ai/soul/standard.', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Model request body.', required: true }),
    webhookUrl,
  },
  async run(context) {
    const props = context.propsValue as any
    return higgsfieldRequest(context.auth, props.modelId, {
      method: 'POST',
      body: jsonObject(props.body, 'Body'),
      query: { hf_webhook: props.webhookUrl },
    })
  },
})

const generateImage = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate an image from text with a Higgsfield text-to-image model.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({
      displayName: 'Model ID',
      description: 'Text-to-image model ID. Free text so new gallery models can be used immediately.',
      required: false,
      defaultValue: 'higgsfield-ai/soul/standard',
    }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '16:9' }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false, defaultValue: '720p' }),
    webhookUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return higgsfieldRequest(context.auth, props.modelId || 'higgsfield-ai/soul/standard', {
      method: 'POST',
      query: { hf_webhook: props.webhookUrl },
      body: cleanObject({
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const imageToVideo = createAction({
  name: 'image_to_video',
  displayName: 'Image to Video',
  description: 'Animate an image with a Higgsfield image-to-video model.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({
      displayName: 'Model ID',
      description: 'Image-to-video model ID. Free text so new gallery models can be used immediately.',
      required: false,
      defaultValue: 'higgsfield-ai/dop/standard',
    }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: true }),
    prompt: Property.LongText({ displayName: 'Motion Prompt', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false, defaultValue: 5 }),
    webhookUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return higgsfieldRequest(context.auth, props.modelId || 'higgsfield-ai/dop/standard', {
      method: 'POST',
      query: { hf_webhook: props.webhookUrl },
      body: cleanObject({
        image_url: props.imageUrl,
        prompt: props.prompt,
        duration: props.duration,
        ...jsonObject(props.advancedFields, 'Advanced Fields'),
      }),
    })
  },
})

const getRequestStatus = createAction({
  name: 'get_request_status',
  displayName: 'Get Request Status',
  description: 'Get the status and outputs for a Higgsfield generation request.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const { requestId } = context.propsValue as { requestId: string }
    return higgsfieldRequest(context.auth, `/requests/${encodeURIComponent(requestId)}/status`)
  },
})

const cancelRequest = createAction({
  name: 'cancel_request',
  displayName: 'Cancel Request',
  description: 'Cancel a queued Higgsfield generation request.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type CANCEL followed by the request ID.', required: true }),
  },
  async run(context) {
    const { requestId, confirmation } = context.propsValue as { requestId: string; confirmation?: string }
    requireConfirmation(confirmation, `CANCEL ${requestId}`)
    return higgsfieldRequest(context.auth, `/requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Higgsfield platform API call. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path or Model ID', description: 'Path under platform.higgsfield.ai, such as requests/{id}/status or a model ID.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return higgsfieldRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? '').toLowerCase() : ''
}

function requestStatusTrigger(name: string, displayName: string, targetStatuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a Higgsfield request reaches ${targetStatuses.join(' or ')}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    },
    sampleData: {
      status: targetStatuses[0],
      request_id: '9417a243-e457-4075-895b-b68f3cda5303',
      images: [{ url: 'https://example.com/image.jpg' }],
    },
    async onEnable(context) {
      const { requestId } = context.propsValue as { requestId: string }
      const request = await higgsfieldRequest<JsonRecord>(context.auth, `/requests/${encodeURIComponent(requestId)}/status`)
      await context.store.put(`${name}:${requestId}`, statusOf(request))
    },
    async onDisable(context) {
      const { requestId } = context.propsValue as { requestId: string }
      await context.store.delete(`${name}:${requestId}`)
    },
    async run(context) {
      const { requestId } = context.propsValue as { requestId: string }
      const request = await higgsfieldRequest<JsonRecord>(context.auth, `/requests/${encodeURIComponent(requestId)}/status`)
      const status = statusOf(request)
      const previous = await context.store.get(`${name}:${requestId}`) as string | null
      await context.store.put(`${name}:${requestId}`, status)
      return targetStatuses.includes(status) && previous !== status ? [request] : []
    },
  })
}

const requestStatusChanged = createTrigger({
  name: 'request_status_changed',
  displayName: 'Request Status Changed',
  description: 'Triggers when a Higgsfield request status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  sampleData: {
    status: 'in_progress',
    request_id: '9417a243-e457-4075-895b-b68f3cda5303',
  },
  async onEnable(context) {
    const { requestId } = context.propsValue as { requestId: string }
    const request = await higgsfieldRequest<JsonRecord>(context.auth, `/requests/${encodeURIComponent(requestId)}/status`)
    await context.store.put(`request_status_changed:${requestId}`, statusOf(request))
  },
  async onDisable(context) {
    const { requestId } = context.propsValue as { requestId: string }
    await context.store.delete(`request_status_changed:${requestId}`)
  },
  async run(context) {
    const { requestId } = context.propsValue as { requestId: string }
    const request = await higgsfieldRequest<JsonRecord>(context.auth, `/requests/${encodeURIComponent(requestId)}/status`)
    const status = statusOf(request)
    const previous = await context.store.get(`request_status_changed:${requestId}`) as string | null
    await context.store.put(`request_status_changed:${requestId}`, status)
    return previous && previous !== status ? [request] : []
  },
})

export const higgsfield = createPiece({
  displayName: 'Higgsfield',
  description: 'Submit Higgsfield image and video generation jobs, check status, cancel queued requests, and monitor results.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/higgsfield.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: higgsfieldAuth,
  actions: [
    submitGeneration,
    generateImage,
    imageToVideo,
    getRequestStatus,
    cancelRequest,
    customApiCall,
  ],
  triggers: [
    requestStatusTrigger('request_completed', 'Request Completed', ['completed']),
    requestStatusTrigger('request_failed', 'Request Failed', ['failed', 'nsfw']),
    requestStatusChanged,
  ],
})
