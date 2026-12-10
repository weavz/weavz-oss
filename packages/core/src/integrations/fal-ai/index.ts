import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'
import { assertSafePublicHttpsUrl, fetchSafePublicUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type FalMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const QUEUE_URL = 'https://queue.fal.run'
const DIRECT_URL = 'https://fal.run'
const PLATFORM_URL = 'https://api.fal.ai/v1'
const CUSTOM_PLATFORM_PREFIXES = ['/meta', '/models', '/assets', '/storage', '/keys']

function falKey(auth: unknown): string {
  return secretTextValue(auth, 'Fal API key')
}

function isObject(value: unknown): value is JsonObject {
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

function jsonObject(value: unknown, name: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
  }
  if (isObject(value)) return value
  throw new Error(`${name} must be a JSON object.`)
}

function clean(input: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function mergeExtra(base: JsonObject, extra: unknown, label = 'Additional Arguments'): JsonObject {
  return clean({ ...base, ...jsonObject(extra, label) })
}

function lines(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value
    .split(/\r?\n|,/)
    .map(item => item.trim())
    .filter(Boolean)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function endpointPath(endpoint: string, path?: string): string {
  const cleanEndpoint = endpoint.replace(/^\/+|\/+$/g, '')
  const cleanPath = path ? `/${path.replace(/^\/+/, '')}` : ''
  if (!cleanEndpoint) throw new Error('Endpoint is required.')
  return `/${cleanEndpoint}${cleanPath}`
}

function normalizePlatformPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Fal platform API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(PLATFORM_URL)) {
    throw new Error(`Fal platform API path must be relative to ${PLATFORM_URL}.`)
  }
  const withoutBase = trimmed.startsWith(PLATFORM_URL) ? trimmed.slice(PLATFORM_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

async function falRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: FalMethod; body?: JsonObject; query?: JsonObject; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`)
  appendQuery(url, options.query)

  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Key ${falKey(auth)}`,
      Accept: 'application/json',
      ...(method !== 'GET' && options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: method !== 'GET' && options.body ? JSON.stringify(options.body) : undefined,
  })

  const text = await response.text()
  const parsed = text ? parseJson(text) : undefined
  if (!response.ok) {
    throw new Error(`Fal API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function queueHeaders(props: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  if (props.startTimeout !== undefined && props.startTimeout !== null && props.startTimeout !== '') {
    headers['X-Fal-Request-Timeout'] = String(props.startTimeout)
  }
  if (props.hint) headers['X-Fal-Runner-Hint'] = String(props.hint)
  if (props.priority) headers['X-Fal-Queue-Priority'] = String(props.priority)
  if (props.noRetry === true) headers['X-Fal-No-Retry'] = '1'
  if (props.storeIo === false) headers['X-Fal-Store-IO'] = '0'
  if (props.objectLifecyclePreference) headers['X-Fal-Object-Lifecycle-Preference'] = String(props.objectLifecyclePreference)
  return headers
}

function queueQuery(props: JsonObject): JsonObject {
  return clean({ fal_webhook: props.webhookUrl })
}

async function fileAsDataUri(file: unknown, filename: string, mimeType: string): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename: filename, defaultMimeType: mimeType })
  return `data:${resolved.mimeType};base64,${resolved.base64}`
}

async function mediaUrlOrFile(props: JsonObject, urlKey: string, fileKey: string, filename: string, mimeType: string): Promise<unknown> {
  const file = await fileAsDataUri(props[fileKey], filename, mimeType)
  return file || props[urlKey]
}

async function submitQueue(context: { auth: unknown; propsValue: unknown }, endpoint: string, path: string | undefined, body: JsonObject): Promise<unknown> {
  const props = context.propsValue as JsonObject
  return falRequest(context.auth, QUEUE_URL, endpointPath(endpoint, path), {
    method: 'POST',
    query: queueQuery(props),
    headers: queueHeaders(props),
    body,
  })
}

function webhookPayload(context: { payload?: unknown }): JsonObject {
  const value = context.payload
  if (isObject(value)) return value
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
    return { body: value }
  }
  return { body: value }
}

const endpointProp = (description: string, defaultValue?: string) => Property.ShortText({
  displayName: 'Endpoint',
  description,
  required: true,
  defaultValue,
})

const queueOptionProps = {
  webhookUrl: Property.ShortText({
    displayName: 'Webhook URL',
    description: 'Optional Fal webhook URL for completion callbacks. Signature verification requires raw body and headers outside this parsed trigger surface.',
    required: false,
  }),
  priority: Property.StaticDropdown({
    displayName: 'Queue Priority',
    required: false,
    options: { options: [{ label: 'Normal', value: 'normal' }, { label: 'Low', value: 'low' }] },
  }),
  startTimeout: Property.Number({ displayName: 'Start Timeout Seconds', required: false }),
  hint: Property.ShortText({ displayName: 'Runner Hint', required: false }),
  noRetry: Property.Checkbox({ displayName: 'Disable Fal Retries', required: false, defaultValue: false }),
  storeIo: Property.Checkbox({ displayName: 'Store Request Payloads', required: false, defaultValue: true }),
  objectLifecyclePreference: Property.LongText({
    displayName: 'Object Lifecycle Preference JSON',
    description: 'Optional JSON string for X-Fal-Object-Lifecycle-Preference, for example {"expiration_duration_seconds":3600}.',
    required: false,
  }),
}

const additionalArgumentsProp = Property.Json({
  displayName: 'Additional Arguments',
  description: 'Extra model input fields from the current Fal model schema. These override duplicate fields above.',
  required: false,
})

const submitRequest = createAction({
  name: 'submit_request',
  displayName: 'Submit Request',
  description: 'Submit an async Fal model request to the queue using explicit model arguments.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal endpoint slug, for example fal-ai/flux/dev.'),
    arguments: Property.Json({
      displayName: 'Arguments',
      description: 'Model input JSON. Include prompt/media/duration/limit fields explicitly for costly requests.',
      required: true,
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Optional endpoint subpath.', required: false }),
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return submitQueue(context, String(props.endpoint), typeof props.path === 'string' ? props.path : undefined, jsonObject(props.arguments, 'Arguments'))
  },
})

const runModelDirect = createAction({
  name: 'run_model_direct',
  displayName: 'Run Model Direct',
  description: 'Call a Fal model synchronously through fal.run for fast requests that do not need queue durability.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal endpoint slug, for example fal-ai/flux/schnell.'),
    arguments: Property.Json({ displayName: 'Arguments', required: true }),
    path: Property.ShortText({ displayName: 'Path', required: false }),
    startTimeout: Property.Number({ displayName: 'Start Timeout Seconds', required: false }),
    hint: Property.ShortText({ displayName: 'Runner Hint', required: false }),
    noRetry: Property.Checkbox({ displayName: 'Disable Fal Retries', required: false, defaultValue: false }),
    storeIo: Property.Checkbox({ displayName: 'Store Request Payloads', required: false, defaultValue: true }),
    objectLifecyclePreference: queueOptionProps.objectLifecyclePreference,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, DIRECT_URL, endpointPath(String(props.endpoint), typeof props.path === 'string' ? props.path : undefined), {
      method: 'POST',
      headers: queueHeaders(props),
      body: jsonObject(props.arguments, 'Arguments'),
    })
  },
})

const submitImageGeneration = createAction({
  name: 'submit_image_generation',
  displayName: 'Submit Image Generation',
  description: 'Submit a typed text-to-image job to any current Fal image model endpoint.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal image endpoint such as fal-ai/flux/schnell or a newer model from live model search.', 'fal-ai/flux/schnell'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    imageSize: Property.ShortText({ displayName: 'Image Size', description: 'Provider-specific size such as square_hd, landscape_16_9, or a JSON size object in Additional Arguments.', required: false }),
    numImages: Property.Number({ displayName: 'Number Of Images', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = mergeExtra({
      prompt: props.prompt,
      negative_prompt: props.negativePrompt,
      image_size: props.imageSize,
      num_images: props.numImages,
      seed: props.seed,
      output_format: props.outputFormat,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitImageEdit = createAction({
  name: 'submit_image_edit',
  displayName: 'Submit Image Edit',
  description: 'Submit an image edit, inpaint, style, or variation job with URL or data-URI file inputs.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal image edit endpoint from live model search, for example a Flux Kontext or image utility endpoint.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    imageUrl: Property.LongText({ displayName: 'Image URL Or Data URI', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    maskUrl: Property.LongText({ displayName: 'Mask URL Or Data URI', required: false }),
    maskFile: Property.File({ displayName: 'Mask File', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await mediaUrlOrFile(props, 'imageUrl', 'imageFile', 'input.png', 'image/png')
    const mask = await mediaUrlOrFile(props, 'maskUrl', 'maskFile', 'mask.png', 'image/png')
    if (!image && !props.additionalArguments) throw new Error('Provide Image URL, Image File, or Additional Arguments with the model-specific media field.')
    const body = mergeExtra({
      prompt: props.prompt,
      image_url: image,
      mask_url: mask,
      seed: props.seed,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitTextToVideo = createAction({
  name: 'submit_text_to_video',
  displayName: 'Submit Text To Video',
  description: 'Submit a typed text-to-video job to any current Fal video model endpoint.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal text-to-video endpoint from live model search, for example Seedance, Kling, Veo, or another current video model.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = mergeExtra({
      prompt: props.prompt,
      negative_prompt: props.negativePrompt,
      duration: props.duration,
      aspect_ratio: props.aspectRatio,
      resolution: props.resolution,
      seed: props.seed,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitImageToVideo = createAction({
  name: 'submit_image_to_video',
  displayName: 'Submit Image To Video',
  description: 'Submit an image-to-video job with a public URL, data URI, or file converted to a data URI.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal image-to-video endpoint from live model search, for example Kling, Seedance, Veo, or Topaz video endpoints.'),
    imageUrl: Property.LongText({ displayName: 'Image URL Or Data URI', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await mediaUrlOrFile(props, 'imageUrl', 'imageFile', 'input.png', 'image/png')
    if (!image && !props.additionalArguments) throw new Error('Provide Image URL, Image File, or Additional Arguments with the model-specific media field.')
    const body = mergeExtra({
      prompt: props.prompt,
      image_url: image,
      duration: props.duration,
      aspect_ratio: props.aspectRatio,
      resolution: props.resolution,
      seed: props.seed,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitAudioGeneration = createAction({
  name: 'submit_audio_generation',
  displayName: 'Submit Audio Generation',
  description: 'Submit a music, sound effect, speech, or audio model job to Fal.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal audio endpoint from live model search, for example a music, TTS, STT, or voice model.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    audioUrl: Property.LongText({ displayName: 'Audio URL Or Data URI', required: false }),
    audioFile: Property.File({ displayName: 'Audio File', required: false }),
    secondsTotal: Property.Number({ displayName: 'Seconds Total', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const audio = await mediaUrlOrFile(props, 'audioUrl', 'audioFile', 'input.mp3', 'audio/mpeg')
    const body = mergeExtra({
      prompt: props.prompt,
      text: props.text,
      audio_url: audio,
      seconds_total: props.secondsTotal,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitTextToSpeech = createAction({
  name: 'submit_text_to_speech',
  displayName: 'Submit Text To Speech',
  description: 'Submit a text-to-speech job to a Fal speech model endpoint.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal TTS endpoint from live model search, for example fal-ai/elevenlabs/tts/multilingual-v2.'),
    text: Property.LongText({ displayName: 'Text', required: true }),
    voice: Property.ShortText({ displayName: 'Voice', required: false }),
    model: Property.ShortText({ displayName: 'Provider Model', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = mergeExtra({
      text: props.text,
      voice: props.voice,
      model: props.model,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submitVisionRequest = createAction({
  name: 'submit_vision_request',
  displayName: 'Submit Vision Request',
  description: 'Submit a vision or multimodal image-understanding request.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal vision endpoint from live model search.'),
    prompt: Property.LongText({ displayName: 'Prompt Or Question', required: true }),
    imageUrl: Property.LongText({ displayName: 'Image URL Or Data URI', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await mediaUrlOrFile(props, 'imageUrl', 'imageFile', 'vision.png', 'image/png')
    const body = mergeExtra({
      prompt: props.prompt,
      image_url: image,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const submit3dGeneration = createAction({
  name: 'submit_3d_generation',
  displayName: 'Submit 3D Generation',
  description: 'Submit a text-to-3D or image-to-3D generation request.',
  requireAuth: true,
  props: {
    endpoint: endpointProp('Fal 3D endpoint from live model search, for example Hunyuan 3D or Trellis endpoints.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    imageUrl: Property.LongText({ displayName: 'Image URL Or Data URI', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    additionalArguments: additionalArgumentsProp,
    ...queueOptionProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await mediaUrlOrFile(props, 'imageUrl', 'imageFile', 'reference.png', 'image/png')
    const body = mergeExtra({
      prompt: props.prompt,
      image_url: image,
    }, props.additionalArguments)
    return submitQueue(context, String(props.endpoint), undefined, body)
  },
})

const getStatus = createAction({
  name: 'get_status',
  displayName: 'Get Status',
  description: 'Get queue status for a Fal request.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Fal endpoint slug used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    includeLogs: Property.Checkbox({ displayName: 'Include Logs', required: false, defaultValue: false }),
  },
  async run(context) {
    const { endpoint, requestId, includeLogs } = context.propsValue as { endpoint: string; requestId: string; includeLogs?: boolean }
    return falRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
      query: { logs: includeLogs ? 1 : undefined },
    })
  },
})

const getResult = createAction({
  name: 'get_result',
  displayName: 'Get Result',
  description: 'Retrieve the completed response payload for a Fal request.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Fal endpoint slug used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const { endpoint, requestId } = context.propsValue as { endpoint: string; requestId: string }
    return falRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/response`)
  },
})

const cancelRequest = createAction({
  name: 'cancel_request',
  displayName: 'Cancel Request',
  description: 'Cancel a queued or running Fal request.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Fal endpoint slug used for the original request.', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const { endpoint, requestId, confirm } = context.propsValue as { endpoint: string; requestId: string; confirm?: boolean }
    if (!confirm) throw new Error('Confirm Cancellation must be checked to cancel a Fal request.')
    return falRequest(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/cancel`, {
      method: 'POST',
    })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'Search Fal model APIs dynamically so agents can use current endpoint IDs without hardcoded model lists.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    category: Property.ShortText({ displayName: 'Category', description: 'Optional provider category filter if supported by the current API.', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/models', {
      query: clean({ limit: props.limit, cursor: props.cursor, q: props.query, category: props.category, ...jsonObject(props.additionalQuery, 'Additional Query JSON') }),
    })
  },
})

const getPlatformMetadata = createAction({
  name: 'get_platform_metadata',
  displayName: 'Get Platform Metadata',
  description: 'Fetch Fal platform metadata such as current webhook IP ranges.',
  requireAuth: true,
  props: {},
  async run(context) {
    return falRequest(context.auth, PLATFORM_URL, '/meta')
  },
})

const listModelPricing = createAction({
  name: 'list_model_pricing',
  displayName: 'List Model Pricing',
  description: 'List current Fal model pricing dynamically.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/models/pricing', {
      query: clean({ limit: props.limit, cursor: props.cursor, ...jsonObject(props.additionalQuery, 'Additional Query JSON') }),
    })
  },
})

const estimateModelCost = createAction({
  name: 'estimate_model_cost',
  displayName: 'Estimate Model Cost',
  description: 'Estimate cost for planned Fal model calls using the current platform pricing API.',
  requireAuth: true,
  props: {
    estimateType: Property.ShortText({ displayName: 'Estimate Type', required: false, defaultValue: 'historical_api_price' }),
    endpoints: Property.Json({ displayName: 'Endpoints JSON', description: 'Endpoint quantity map, for example {"fal-ai/flux/dev":{"call_quantity":100}}.', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/models/pricing/estimate', {
      method: 'POST',
      body: mergeExtra({
        estimate_type: props.estimateType || 'historical_api_price',
        endpoints: jsonObject(props.endpoints, 'Endpoints JSON'),
      }, props.additionalFields, 'Additional Fields JSON'),
    })
  },
})

const getModelUsage = createAction({
  name: 'get_model_usage',
  displayName: 'Get Model Usage',
  description: 'Fetch Fal model usage metrics with optional date and endpoint filters.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start Time', required: false }),
    end: Property.ShortText({ displayName: 'End Time', required: false }),
    endpointIds: Property.LongText({ displayName: 'Endpoint IDs', description: 'Optional endpoint IDs, one per line or comma-separated.', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/models/usage', {
      query: clean({ start: props.start, end: props.end, endpoint_id: lines(props.endpointIds), ...jsonObject(props.additionalQuery, 'Additional Query JSON') }),
    })
  },
})

const listRequestsByEndpoint = createAction({
  name: 'list_requests_by_endpoint',
  displayName: 'List Requests By Endpoint',
  description: 'List recent Fal requests for one or more endpoints, with status, time, and payload expansion filters.',
  requireAuth: true,
  props: {
    endpointIds: Property.LongText({ displayName: 'Endpoint IDs', description: 'Up to 50 endpoint IDs, one per line or comma-separated.', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', required: false }),
    end: Property.ShortText({ displayName: 'End Time', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional status such as success, error, or user_error.', required: false }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: false }),
    expandPayloads: Property.Checkbox({ displayName: 'Expand Payloads', required: false, defaultValue: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/models/requests/by-endpoint', {
      query: clean({
        endpoint_id: lines(props.endpointIds),
        start: props.start,
        end: props.end,
        status: props.status,
        request_id: props.requestId,
        expand: props.expandPayloads ? 'payloads' : undefined,
        cursor: props.cursor,
        limit: props.limit,
        ...jsonObject(props.additionalQuery, 'Additional Query JSON'),
      }),
    })
  },
})

const deleteRequestPayloads = createAction({
  name: 'delete_request_payloads',
  displayName: 'Delete Request Payloads',
  description: 'Delete stored Fal request payloads and CDN output files for a request.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting request payloads.')
    return falRequest(context.auth, PLATFORM_URL, `/models/requests/${encodeURIComponent(String(props.requestId))}/payloads`, {
      method: 'DELETE',
      headers: props.idempotencyKey ? { 'Idempotency-Key': String(props.idempotencyKey) } : undefined,
    })
  },
})

const uploadAssetFromUrl = createAction({
  name: 'upload_asset_from_url',
  displayName: 'Upload Asset From URL',
  description: 'Add a public or Fal CDN URL to the authenticated user fal Assets library.',
  requireAuth: true,
  props: {
    url: Property.LongText({ displayName: 'Asset URL', required: true }),
    type: Property.ShortText({ displayName: 'Asset Type', description: 'Asset type such as image, video, audio, or model-specific type.', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/assets/uploads', {
      method: 'POST',
      body: mergeExtra({ url: props.url, type: props.type }, props.additionalFields, 'Additional Fields JSON'),
    })
  },
})

const browseAssets = createAction({
  name: 'browse_assets',
  displayName: 'Browse Assets',
  description: 'Browse/search the authenticated user fal Assets library.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/assets', {
      query: clean({ q: props.query, type: props.type, cursor: props.cursor, limit: props.limit, ...jsonObject(props.additionalQuery, 'Additional Query JSON') }),
    })
  },
})

const getAsset = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get one Fal asset by vector ID.',
  requireAuth: true,
  props: {
    vectorId: Property.ShortText({ displayName: 'Vector ID', required: true }),
  },
  async run(context) {
    const { vectorId } = context.propsValue as { vectorId: string }
    return falRequest(context.auth, PLATFORM_URL, `/assets/${encodeURIComponent(vectorId)}`)
  },
})

const favoriteAsset = createAction({
  name: 'favorite_asset',
  displayName: 'Favorite Asset',
  description: 'Mark a Fal asset as a favorite.',
  requireAuth: true,
  props: { vectorId: Property.ShortText({ displayName: 'Vector ID', required: true }) },
  async run(context) {
    const { vectorId } = context.propsValue as { vectorId: string }
    return falRequest(context.auth, PLATFORM_URL, `/assets/${encodeURIComponent(vectorId)}/favorite`, { method: 'POST' })
  },
})

const unfavoriteAsset = createAction({
  name: 'unfavorite_asset',
  displayName: 'Unfavorite Asset',
  description: 'Remove a Fal asset from favorites.',
  requireAuth: true,
  props: { vectorId: Property.ShortText({ displayName: 'Vector ID', required: true }) },
  async run(context) {
    const { vectorId } = context.propsValue as { vectorId: string }
    return falRequest(context.auth, PLATFORM_URL, `/assets/${encodeURIComponent(vectorId)}/unfavorite`, { method: 'POST' })
  },
})

const listAssetCollections = createAction({
  name: 'list_asset_collections',
  displayName: 'List Asset Collections',
  description: 'List Fal asset collections.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/assets/collections', {
      query: clean({ cursor: props.cursor, limit: props.limit, ...jsonObject(props.additionalQuery, 'Additional Query JSON') }),
    })
  },
})

const createAssetCollection = createAction({
  name: 'create_asset_collection',
  displayName: 'Create Asset Collection',
  description: 'Create a Fal asset collection.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/assets/collections', {
      method: 'POST',
      body: mergeExtra({ name: props.name, description: props.description }, props.additionalFields, 'Additional Fields JSON'),
    })
  },
})

const updateAssetCollection = createAction({
  name: 'update_asset_collection',
  displayName: 'Update Asset Collection',
  description: 'Update a Fal asset collection.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, `/assets/collections/${encodeURIComponent(String(props.collectionId))}`, {
      method: 'PATCH',
      body: mergeExtra({ name: props.name, description: props.description }, props.additionalFields, 'Additional Fields JSON'),
    })
  },
})

const deleteAssetCollection = createAction({
  name: 'delete_asset_collection',
  displayName: 'Delete Asset Collection',
  description: 'Delete a Fal asset collection.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a Fal asset collection.')
    return falRequest(context.auth, PLATFORM_URL, `/assets/collections/${encodeURIComponent(String(props.collectionId))}`, { method: 'DELETE' })
  },
})

const signFileUrl = createAction({
  name: 'sign_file_url',
  displayName: 'Sign File URL',
  description: 'Create a temporary signed URL for a Fal CDN file.',
  requireAuth: true,
  props: {
    fileUrl: Property.LongText({ displayName: 'File URL', description: 'Fal CDN file URL to sign, if required by the current API schema.', required: false }),
    expirationSeconds: Property.Number({ displayName: 'Expiration Seconds', required: false, defaultValue: 3600 }),
    additionalFields: Property.Json({ displayName: 'Additional Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/storage/files/sign', {
      method: 'POST',
      body: mergeExtra({ url: props.fileUrl, expiration_seconds: props.expirationSeconds }, props.additionalFields, 'Additional Fields JSON'),
    })
  },
})

const downloadMediaUrl = createAction({
  name: 'download_media_url',
  displayName: 'Download Media URL',
  description: 'Download a public Fal CDN or model output URL and return base64 content for downstream tools.',
  requireAuth: false,
  props: {
    url: Property.LongText({ displayName: 'Media URL', required: true }),
  },
  async run(context) {
    const { url } = context.propsValue as { url: string }
    const parsed = assertSafePublicHttpsUrl(url, { label: 'Media URL' })
    const response = await fetchSafePublicUrl(parsed.toString(), { label: 'Media URL' })
    if (!response.ok) {
      throw new Error(`Fal media download failed (${response.status}): ${await response.text()}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    const pathname = parsed.pathname.split('/').pop() || 'fal-media'
    const contentType = response.headers.get('content-type') || 'application/octet-stream'
    const base64 = bytesToBase64(bytes)
    return {
      url: parsed.toString(),
      filename: decodeURIComponent(pathname),
      contentType,
      sizeBytes: bytes.byteLength,
      base64,
      dataUri: `data:${contentType};base64,${base64}`,
    }
  },
})

const listApiKeys = createAction({
  name: 'list_api_keys',
  displayName: 'List API Keys',
  description: 'List Fal API keys visible to the authenticated key.',
  requireAuth: true,
  props: {
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return falRequest(context.auth, PLATFORM_URL, '/keys', { query: jsonObject(props.additionalQuery, 'Additional Query JSON') })
  },
})

const createApiKey = createAction({
  name: 'create_api_key',
  displayName: 'Create API Key',
  description: 'Create a Fal API key. The returned secret is only shown once by Fal.',
  requireAuth: true,
  props: {
    alias: Property.ShortText({ displayName: 'Alias', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCreate !== true) throw new Error('Confirm Create must be checked before creating a Fal API key.')
    return falRequest(context.auth, PLATFORM_URL, '/keys', { method: 'POST', body: { alias: props.alias } })
  },
})

const deleteApiKey = createAction({
  name: 'delete_api_key',
  displayName: 'Delete API Key',
  description: 'Delete a Fal API key by ID. This action is irreversible.',
  requireAuth: true,
  props: {
    keyId: Property.ShortText({ displayName: 'Key ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a Fal API key.')
    return falRequest(context.auth, PLATFORM_URL, `/keys/${encodeURIComponent(String(props.keyId))}`, {
      method: 'DELETE',
      headers: props.idempotencyKey ? { 'Idempotency-Key': String(props.idempotencyKey) } : undefined,
    })
  },
})

const customPlatformApiCall = createAction({
  name: 'custom_platform_api_call',
  displayName: 'Custom Platform API Call',
  description: 'Make a bounded Fal platform API call to model, asset, storage, metadata, or key endpoints.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /models, /assets, /storage/files/sign, or /keys.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePlatformPath(String(props.path || ''))
    if (!CUSTOM_PLATFORM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) {
      throw new Error(`Fal custom platform API path must start with one of: ${CUSTOM_PLATFORM_PREFIXES.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase() as FalMethod
    if (method !== 'GET' && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for POST, PUT, PATCH, or DELETE custom API calls.')
    }
    return falRequest(context.auth, PLATFORM_URL, path, {
      method,
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
    })
  },
})

function falStatusTrigger(name: string, displayName: string, statusFilter?: string) {
  return createTrigger({
    name,
    displayName,
    description: statusFilter
      ? `Triggers when a Fal request reaches ${statusFilter}.`
      : 'Triggers when a Fal request status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Fal endpoint slug used for the original request.', required: true }),
      requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
      includeLogs: Property.Checkbox({ displayName: 'Include Logs', required: false, defaultValue: false }),
    },
    sampleData: {
      request_id: 'req_123',
      status: statusFilter || 'IN_PROGRESS',
      response_url: 'https://queue.fal.run/fal-ai/example/requests/req_123/response',
    },
    async onEnable(context) {
      const { endpoint, requestId, includeLogs } = context.propsValue as { endpoint: string; requestId: string; includeLogs?: boolean }
      const status = await falRequest<JsonObject>(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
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
      const status = await falRequest<JsonObject>(context.auth, QUEUE_URL, `${endpointPath(endpoint)}/requests/${encodeURIComponent(requestId)}/status`, {
        query: { logs: includeLogs ? 1 : undefined },
      })
      const current = String(status.status ?? '')
      const key = `${name}:status:${endpoint}:${requestId}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, current)
      if (statusFilter) return current === statusFilter && previous !== statusFilter ? [status] : []
      return previous && previous !== current ? [status] : []
    },
  })
}

function falWebhookTrigger(name: string, displayName: string, statusFilter?: string) {
  return createTrigger({
    name,
    displayName,
    description: statusFilter
      ? `Receive parsed Fal webhook payloads with status ${statusFilter}. ED25519 signature verification requires raw body, headers, and JWKS verification before trigger dispatch.`
      : 'Receive parsed Fal webhook payloads. ED25519 signature verification requires raw body, headers, and JWKS verification before trigger dispatch.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: {
      request_id: '123e4567-e89b-12d3-a456-426614174000',
      gateway_request_id: '123e4567-e89b-12d3-a456-426614174000',
      status: statusFilter || 'OK',
      payload: { images: [{ url: 'https://v3.fal.media/files/example/output.png' }] },
    },
    async onEnable(context) {
      await context.store.put(`fal-ai:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`fal-ai:${name}:webhookUrl`)
    },
    async run(context) {
      const payload = webhookPayload(context)
      if (!statusFilter) return [payload]
      return String(payload.status ?? '').toUpperCase() === statusFilter ? [payload] : []
    },
  })
}

const requestStatusChanged = falStatusTrigger('request_status_changed', 'Request Status Changed')
const requestCompleted = falStatusTrigger('request_completed', 'Request Completed', 'COMPLETED')
const requestFailed = falStatusTrigger('request_failed', 'Request Failed', 'FAILED')
const webhookReceived = falWebhookTrigger('webhook_received', 'Webhook Received')
const webhookSucceeded = falWebhookTrigger('webhook_succeeded', 'Webhook Succeeded', 'OK')
const webhookFailed = falWebhookTrigger('webhook_failed', 'Webhook Failed', 'ERROR')

export const falAi = createPiece({
  displayName: 'Fal.ai',
  description: 'Run, monitor, price, and manage Fal.ai generative media models, assets, storage, and API keys.',
  logoUrl: 'https://weavz.io/integrations/fal-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Fal API key used as Authorization: Key <key>.',
    required: true,
  }),
  actions: [
    submitRequest,
    runModelDirect,
    submitImageGeneration,
    submitImageEdit,
    submitTextToVideo,
    submitImageToVideo,
    submitAudioGeneration,
    submitTextToSpeech,
    submitVisionRequest,
    submit3dGeneration,
    getStatus,
    getResult,
    cancelRequest,
    listModels,
    getPlatformMetadata,
    listModelPricing,
    estimateModelCost,
    getModelUsage,
    listRequestsByEndpoint,
    deleteRequestPayloads,
    uploadAssetFromUrl,
    browseAssets,
    getAsset,
    favoriteAsset,
    unfavoriteAsset,
    listAssetCollections,
    createAssetCollection,
    updateAssetCollection,
    deleteAssetCollection,
    signFileUrl,
    downloadMediaUrl,
    listApiKeys,
    createApiKey,
    deleteApiKey,
    customPlatformApiCall,
  ],
  triggers: [requestStatusChanged, requestCompleted, requestFailed, webhookReceived, webhookSucceeded, webhookFailed],
})
