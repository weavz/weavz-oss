import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>

const QUEUE_URL = 'https://queue.fal.run'
const PLATFORM_URL = 'https://api.fal.ai'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    output[key] = value
  }
  return output
}

function pikaKey(auth: unknown): string {
  return secretTextValue(auth, 'Fal API key for Pika')
}

function endpointPath(endpoint: string, path?: string): string {
  const cleanEndpoint = endpoint.replace(/^\/+|\/+$/g, '')
  const cleanPath = path ? `/${path.replace(/^\/+/, '')}` : ''
  if (!cleanEndpoint || !cleanEndpoint.startsWith('fal-ai/pika')) {
    throw new Error('Endpoint must be a Pika Fal endpoint such as fal-ai/pika/v2.2/image-to-video.')
  }
  return `/${cleanEndpoint}${cleanPath}`
}

async function imageInput(file: unknown, imageUrl: unknown): Promise<unknown> {
  if (file !== undefined && file !== null && file !== '') {
    const resolved = await resolveFileInput(file, { defaultFilename: 'pika-input-image' })
    return `data:${resolved.mimeType};base64,${resolved.base64}`
  }
  return imageUrl
}

async function pikaRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(path, baseUrl)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Key ${pikaKey(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = text ? parseJson(text) : null
  if (!response.ok) {
    throw new Error(`Pika/Fal API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function modelEndpoint(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function requestBody(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Additional Fields') })
}

const webhookUrlProp = Property.ShortText({
  displayName: 'Webhook URL',
  description: 'Optional Fal webhook URL for completion callbacks.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional current Pika/Fal model input fields to merge into the request.',
  required: false,
})

const imageToVideo = createAction({
  name: 'submit_image_to_video',
  displayName: 'Submit Image To Video',
  description: 'Submit a Pika image-to-video request through the official Fal queue endpoint.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint. Free text so current Pika model versions can be used immediately.', required: false, defaultValue: 'fal-ai/pika/v2.2/image-to-video' }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    imageUrl: Property.LongText({ displayName: 'Image URL', required: false }),
    image: Property.File({ displayName: 'Image File', required: false }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const endpoint = modelEndpoint(props.endpoint, 'fal-ai/pika/v2.2/image-to-video')
    return pikaRequest(context.auth, QUEUE_URL, endpointPath(endpoint), {
      method: 'POST',
      query: { fal_webhook: props.webhookUrl },
      body: requestBody({
        prompt: props.prompt,
        image_url: await imageInput(props.image, props.imageUrl),
        negative_prompt: props.negativePrompt,
        aspect_ratio: props.aspectRatio,
        duration: props.duration,
        seed: props.seed,
      }, props.additionalFields),
    })
  },
})

const textToVideo = createAction({
  name: 'submit_text_to_video',
  displayName: 'Submit Text To Video',
  description: 'Submit a Pika text-to-video request through the official Fal queue endpoint.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint. Free text so current Pika model versions can be used immediately.', required: false, defaultValue: 'fal-ai/pika/v2.1/text-to-video' }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const endpoint = modelEndpoint(props.endpoint, 'fal-ai/pika/v2.1/text-to-video')
    return pikaRequest(context.auth, QUEUE_URL, endpointPath(endpoint), {
      method: 'POST',
      query: { fal_webhook: props.webhookUrl },
      body: requestBody({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        aspect_ratio: props.aspectRatio,
        duration: props.duration,
        seed: props.seed,
      }, props.additionalFields),
    })
  },
})

const submitPikaRequest = createAction({
  name: 'submit_pika_request',
  displayName: 'Submit Pika Request',
  description: 'Submit any current Pika model request on Fal, including PikaFrames and PikaScenes endpoints.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint such as fal-ai/pika/v2.2/image-to-video, fal-ai/pika/pikaframes, or fal-ai/pika/pikascenes.', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: true }),
    webhookUrl: webhookUrlProp,
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [{ label: 'Default', value: '' }, { label: 'Low', value: 'low' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { endpoint: string; arguments: unknown; webhookUrl?: string; priority?: string }
    return pikaRequest(context.auth, QUEUE_URL, endpointPath(props.endpoint), {
      method: 'POST',
      query: { fal_webhook: props.webhookUrl, priority: props.priority },
      body: jsonObject(props.arguments, 'Arguments'),
    })
  },
})

const getStatus = createAction({
  name: 'get_status',
  displayName: 'Get Status',
  description: 'Get queue status for a Pika request on Fal.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    includeLogs: Property.Checkbox({ displayName: 'Include Logs', required: false, defaultValue: false }),
  },
  async run(context) {
    const { endpoint, requestId, includeLogs } = context.propsValue as { endpoint: string; requestId: string; includeLogs?: boolean }
    return pikaRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
      query: { logs: includeLogs ? 1 : undefined },
    })
  },
})

const getResult = createAction({
  name: 'get_result',
  displayName: 'Get Result',
  description: 'Retrieve the completed result for a Pika request on Fal.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const { endpoint, requestId } = context.propsValue as { endpoint: string; requestId: string }
    return pikaRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/response`)
  },
})

const cancelRequest = createAction({
  name: 'cancel_request',
  displayName: 'Cancel Request',
  description: 'Cancel a queued or running Pika/Fal request.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const { endpoint, requestId, confirm } = context.propsValue as { endpoint: string; requestId: string; confirm?: boolean }
    if (!confirm) throw new Error('Confirm Cancellation must be checked to cancel a Pika request.')
    return pikaRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST' })
  },
})

const listFalModels = createAction({
  name: 'list_fal_models',
  displayName: 'List Fal Models',
  description: 'List Fal model APIs so agents can discover current Pika endpoint IDs.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return pikaRequest(context.auth, PLATFORM_URL, '/v1/models', { query: { limit, cursor } })
  },
})

function statusTrigger(name: string, displayName: string, statusFilter?: string) {
  return createTrigger({
    name,
    displayName,
    description: statusFilter
      ? `Triggers when a Pika/Fal request reaches ${statusFilter}.`
      : 'Triggers when a Pika/Fal request status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Pika Fal endpoint used for the original request.', required: true }),
      requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
      includeLogs: Property.Checkbox({ displayName: 'Include Logs', required: false, defaultValue: false }),
    },
    sampleData: {
      request_id: 'req_123',
      status: statusFilter || 'IN_PROGRESS',
      response_url: 'https://queue.fal.run/fal-ai/pika/v2.2/image-to-video/requests/req_123',
    },
    async onEnable(context) {
      const { endpoint, requestId, includeLogs } = context.propsValue as { endpoint: string; requestId: string; includeLogs?: boolean }
      const status = await pikaRequest<Record<string, unknown>>(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
        query: { logs: includeLogs ? 1 : undefined },
      })
      await context.store.put(`${name}:status:${endpoint}:${requestId}`, String(status.status ?? ''))
    },
    async onDisable(context) {
      const { endpoint, requestId } = context.propsValue as { endpoint: string; requestId: string }
      await context.store.delete(`${name}:status:${endpoint}:${requestId}`)
    },
    async run(context) {
      const { endpoint, requestId, includeLogs } = context.propsValue as { endpoint: string; requestId: string; includeLogs?: boolean }
      const status = await pikaRequest<Record<string, unknown>>(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
        query: { logs: includeLogs ? 1 : undefined },
      })
      const current = String(status.status ?? '')
      const key = `${name}:status:${endpoint}:${requestId}`
      const previous = (await context.store.get(key)) as string | null
      await context.store.put(key, current)
      if (statusFilter) return current === statusFilter && previous !== statusFilter ? [status] : []
      return previous && previous !== current ? [status] : []
    },
  })
}

const requestStatusChanged = statusTrigger('request_status_changed', 'Request Status Changed')
const requestCompleted = statusTrigger('request_completed', 'Request Completed', 'COMPLETED')
const requestFailed = statusTrigger('request_failed', 'Request Failed', 'FAILED')

export const pika = createPiece({
  displayName: 'Pika',
  description: 'Pika video generation through official Fal queue endpoints.',
  logoUrl: 'https://weavz.io/integrations/pika.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'Fal API Key',
    description: 'Fal API key used for Pika models. Pika directs API users to Fal for public model API access.',
    required: true,
  }),
  actions: [imageToVideo, textToVideo, submitPikaRequest, getStatus, getResult, cancelRequest, listFalModels],
  triggers: [requestStatusChanged, requestCompleted, requestFailed],
})
