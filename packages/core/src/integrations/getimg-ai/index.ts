import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type GetimgMethod = 'GET' | 'POST'

const API_BASE_URL = 'https://api.getimg.ai'
const CUSTOM_API_PREFIXES = [
  '/v2/images/generations',
  '/v2/videos/generations',
  '/v2/models',
  '/v2/downloads/',
]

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

function jsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
  }
  if (isObject(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): JsonObject[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? parseJson(value) : value
  if (Array.isArray(parsed) && parsed.every(isObject)) return parsed
  throw new Error(`${label} must be a JSON array of objects.`)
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

function mergeExtra(base: JsonObject, extra: unknown, label = 'Additional Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(extra, label) })
}

function apiKey(auth: unknown): string {
  return secretTextValue(auth, 'getimg.ai API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('getimg.ai API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`getimg.ai API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function urlFor(path: string, query?: JsonObject): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return url
}

async function getimgRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: GetimgMethod; query?: JsonObject; body?: JsonObject; binary?: boolean } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(urlFor(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${apiKey(auth)}`,
      Accept: options.binary ? '*/*' : 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`getimg.ai request redirected (${response.status}).`)

  if (options.binary) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`getimg.ai API error (${response.status}): ${text || response.statusText}`)
    }
    return {
      base64: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      bytes: bytes.byteLength,
    } as T
  }

  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    const message = isObject(parsed) && isObject(parsed.error) && typeof parsed.error.message === 'string'
      ? parsed.error.message
      : typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
    throw new Error(`getimg.ai API error (${response.status}): ${message}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function lines(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value
    .split(/\r?\n|,/)
    .map(item => item.trim())
    .filter(Boolean)
}

function imageReferences(props: JsonObject): JsonObject[] | undefined {
  const explicit = jsonArray(props.imagesJson, 'Images JSON')
  if (explicit) return explicit
  const urls = lines(props.referenceImageUrls)
  return urls.length ? urls.map(url => ({ url })) : undefined
}

function videoReferences(props: JsonObject, mode: 'reference' | 'first_last' = 'reference'): JsonObject[] | undefined {
  const explicit = jsonArray(props.imagesJson, 'Images JSON')
  if (explicit) return explicit

  const images: JsonObject[] = []
  if (mode === 'reference') {
    for (const url of lines(props.referenceImageUrls)) images.push({ url, role: 'reference_image' })
    if (props.firstFrameUrl) images.push({ url: props.firstFrameUrl, role: 'first_frame' })
    if (props.lastFrameUrl) images.push({ url: props.lastFrameUrl, role: 'last_frame' })
  } else {
    if (props.firstFrameUrl) images.push({ url: props.firstFrameUrl, role: 'first_frame' })
    if (props.lastFrameUrl) images.push({ url: props.lastFrameUrl, role: 'last_frame' })
  }
  return images.length ? images : undefined
}

function downloadPath(value: string): string {
  const path = normalizePath(value)
  if (!path.startsWith('/v2/downloads/')) {
    throw new Error('Download URL must be a getimg.ai /v2/downloads signed media URL.')
  }
  return path
}

const modelProp = (displayName: string, defaultValue: string, description: string) => Property.ShortText({
  displayName,
  description,
  required: false,
  defaultValue,
})

const promptProp = Property.LongText({
  displayName: 'Prompt',
  description: 'Text prompt or editing instruction.',
  required: true,
})

const aspectRatioProp = Property.ShortText({
  displayName: 'Aspect Ratio',
  description: 'Optional aspect ratio supported by the selected getimg.ai model, such as 1:1, 16:9, or 9:16.',
  required: false,
})

const resolutionProp = Property.ShortText({
  displayName: 'Resolution',
  description: 'Optional resolution supported by the selected getimg.ai model, such as 2K or 1080p.',
  required: false,
})

const outputFormatProp = Property.StaticDropdown({
  displayName: 'Output Format',
  required: false,
  defaultValue: 'jpeg',
  options: {
    options: [
      { label: 'JPEG', value: 'jpeg' },
      { label: 'PNG', value: 'png' },
      { label: 'WebP', value: 'webp' },
    ],
  },
})

const referenceImageUrlsProp = Property.LongText({
  displayName: 'Reference Image URLs',
  description: 'Optional public image URLs, one per line or comma-separated.',
  required: false,
})

const imagesJsonProp = Property.Json({
  displayName: 'Images JSON',
  description: 'Optional full images array from the current getimg.ai API schema. Overrides convenience URL fields.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current getimg.ai API schema to merge into the request.',
  required: false,
})

const generateTextToImage = createAction({
  name: 'generate_text_to_image',
  displayName: 'Generate Text To Image',
  description: 'Generate an image from text and return the completed getimg.ai media response.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'seedream-5-lite', 'getimg.ai image model ID. Use List Models to load current model names dynamically.'),
    prompt: promptProp,
    aspectRatio: aspectRatioProp,
    resolution: resolutionProp,
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return getimgRequest(context.auth, '/v2/images/generations', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        output_format: props.outputFormat || 'jpeg',
      }, props.additionalFields),
    })
  },
})

const generateImageWithReferences = createAction({
  name: 'generate_image_with_references',
  displayName: 'Generate Image With References',
  description: 'Generate or edit an image using public reference image URLs.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'seedream-5-lite', 'getimg.ai image model ID. Use List Models to load current model names dynamically.'),
    prompt: promptProp,
    referenceImageUrls: referenceImageUrlsProp,
    imagesJson: imagesJsonProp,
    aspectRatio: aspectRatioProp,
    resolution: resolutionProp,
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const images = imageReferences(props)
    if (!images) throw new Error('Provide Reference Image URLs or Images JSON.')
    return getimgRequest(context.auth, '/v2/images/generations', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        images,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        output_format: props.outputFormat || 'jpeg',
      }, props.additionalFields),
    })
  },
})

const createTextToVideoGeneration = createAction({
  name: 'create_text_to_video_generation',
  displayName: 'Create Text To Video Generation',
  description: 'Submit an async getimg.ai text-to-video generation request.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'seedance-v1-pro', 'getimg.ai video model ID. Use List Models to load current model names dynamically.'),
    prompt: promptProp,
    aspectRatio: aspectRatioProp,
    resolution: resolutionProp,
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    sound: Property.Checkbox({ displayName: 'Generate Sound', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return getimgRequest(context.auth, '/v2/videos/generations', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        duration: props.duration,
        sound: props.sound,
      }, props.additionalFields),
    })
  },
})

const createVideoFromReferences = createAction({
  name: 'create_video_from_references',
  displayName: 'Create Video From References',
  description: 'Submit an async video generation request with reference, first-frame, or last-frame image URLs.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'seedance-v1-5-pro', 'getimg.ai video model ID. Use List Models to load current model names dynamically.'),
    prompt: promptProp,
    referenceImageUrls: Property.LongText({
      displayName: 'Reference Image URLs',
      description: 'Optional public reference image URLs, one per line or comma-separated. Sent with role reference_image.',
      required: false,
    }),
    firstFrameUrl: Property.LongText({ displayName: 'First Frame Image URL', required: false }),
    lastFrameUrl: Property.LongText({ displayName: 'Last Frame Image URL', required: false }),
    imagesJson: imagesJsonProp,
    aspectRatio: aspectRatioProp,
    resolution: resolutionProp,
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    sound: Property.Checkbox({ displayName: 'Generate Sound', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const images = videoReferences(props)
    if (!images) throw new Error('Provide Reference Image URLs, First Frame Image URL, Last Frame Image URL, or Images JSON.')
    return getimgRequest(context.auth, '/v2/videos/generations', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        images,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        duration: props.duration,
        sound: props.sound,
      }, props.additionalFields),
    })
  },
})

const createFirstLastFrameVideoGeneration = createAction({
  name: 'create_first_last_frame_video_generation',
  displayName: 'Create First Last Frame Video Generation',
  description: 'Submit an async video generation request with first and last frame image URLs.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'seedance-v1-5-pro', 'getimg.ai video model ID. Use List Models to load current model names dynamically.'),
    prompt: promptProp,
    firstFrameUrl: Property.LongText({ displayName: 'First Frame Image URL', required: true }),
    lastFrameUrl: Property.LongText({ displayName: 'Last Frame Image URL', required: true }),
    aspectRatio: aspectRatioProp,
    resolution: resolutionProp,
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    sound: Property.Checkbox({ displayName: 'Generate Sound', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return getimgRequest(context.auth, '/v2/videos/generations', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        images: videoReferences(props, 'first_last'),
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        duration: props.duration,
        sound: props.sound,
      }, props.additionalFields),
    })
  },
})

const retrieveVideoGenerationStatus = createAction({
  name: 'retrieve_video_generation_status',
  displayName: 'Retrieve Video Generation Status',
  description: 'Retrieve the current getimg.ai video generation status.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    return getimgRequest(context.auth, `/v2/videos/generations/${encodeURIComponent(generationId)}`)
  },
})

const retrieveCompletedVideo = createAction({
  name: 'retrieve_completed_video',
  displayName: 'Retrieve Completed Video',
  description: 'Retrieve a video generation and optionally download the first completed media item as base64.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    includeContent: Property.Checkbox({ displayName: 'Include Base64 Content', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { generationId: string; includeContent?: boolean }
    const status = await getimgRequest<JsonObject>(context.auth, `/v2/videos/generations/${encodeURIComponent(props.generationId)}`)
    const data = Array.isArray(status.data) ? status.data : []
    const first = data.find(isObject)
    const content = props.includeContent && isObject(first) && typeof first.url === 'string'
      ? await getimgRequest(context.auth, downloadPath(first.url), { binary: true })
      : null
    return { status, content }
  },
})

const downloadMediaUrl = createAction({
  name: 'download_media_url',
  displayName: 'Download Media URL',
  description: 'Download a signed getimg.ai /v2/downloads media URL and return base64 content.',
  requireAuth: true,
  props: {
    mediaUrl: Property.LongText({ displayName: 'Media URL', description: 'A relative or absolute getimg.ai /v2/downloads URL from an image or video generation response.', required: true }),
  },
  async run(context) {
    const { mediaUrl } = context.propsValue as { mediaUrl: string }
    return getimgRequest(context.auth, downloadPath(mediaUrl), { binary: true })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'Fetch the current getimg.ai developer model list dynamically from /v2/models.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Image', value: 'image' },
          { label: 'Video', value: 'video' },
        ],
      },
    }),
  },
  async run(context) {
    const { type } = context.propsValue as { type?: string }
    return getimgRequest(context.auth, '/v2/models', { query: type ? { type } : {} })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded getimg.ai API call to image, video, model, or signed download paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative getimg.ai path such as /v2/models or /v2/videos/generations/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    binary: Property.Checkbox({ displayName: 'Binary Response', description: 'Return base64 for signed /v2/downloads media responses.', required: false, defaultValue: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!CUSTOM_API_PREFIXES.some(prefix => path === prefix || path.startsWith(prefix))) {
      throw new Error(`getimg.ai custom API path must start with one of: ${CUSTOM_API_PREFIXES.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase() as GetimgMethod
    if (method !== 'GET' && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for POST custom API calls.')
    }
    return getimgRequest(context.auth, path, {
      method,
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
      binary: props.binary === true,
    })
  },
})

function videoStatusTrigger(name: string, displayName: string, targetStatus?: string) {
  return createTrigger({
    name,
    displayName,
    description: targetStatus
      ? `Triggers when a getimg.ai video generation reaches ${targetStatus}.`
      : 'Triggers when a getimg.ai video generation status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    },
    sampleData: {
      id: 'req-01HXYZVIDEO1234',
      status: targetStatus || 'pending',
      model: 'seedance-v1-pro',
      data: [{ url: '/v2/downloads/req-01HXYZVIDEO1234/0?exp=1760000000&sig=example', mime_type: 'video/mp4' }],
    },
    async onEnable(context) {
      const { generationId } = context.propsValue as { generationId: string }
      const current = await getimgRequest<JsonObject>(context.auth, `/v2/videos/generations/${encodeURIComponent(generationId)}`)
      await context.store.put(`getimg-ai:${name}:${generationId}`, String(current.status ?? ''))
    },
    async onDisable(context) {
      const { generationId } = context.propsValue as { generationId: string }
      await context.store.delete(`getimg-ai:${name}:${generationId}`)
    },
    async run(context) {
      const { generationId } = context.propsValue as { generationId: string }
      const current = await getimgRequest<JsonObject>(context.auth, `/v2/videos/generations/${encodeURIComponent(generationId)}`)
      const status = String(current.status ?? '')
      const key = `getimg-ai:${name}:${generationId}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      const matched = targetStatus
        ? status.toLowerCase() === targetStatus.toLowerCase() && previous?.toLowerCase() !== targetStatus.toLowerCase()
        : previous && previous !== status
      return matched ? [current] : []
    },
  })
}

const videoGenerationStatusChanged = videoStatusTrigger('video_generation_status_changed', 'Video Generation Status Changed')
const videoGenerationCompleted = videoStatusTrigger('video_generation_completed', 'Video Generation Completed', 'completed')
const videoGenerationFailed = videoStatusTrigger('video_generation_failed', 'Video Generation Failed', 'failed')

export const getimgAi = createPiece({
  displayName: 'getimg.ai',
  description: 'Generate getimg.ai images and videos, list current models dynamically, download signed media, and monitor video generation status.',
  logoUrl: 'https://weavz.io/integrations/getimg-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'getimg.ai API key from developer settings.',
    required: true,
  }),
  actions: [
    generateTextToImage,
    generateImageWithReferences,
    createTextToVideoGeneration,
    createVideoFromReferences,
    createFirstLastFrameVideoGeneration,
    retrieveVideoGenerationStatus,
    retrieveCompletedVideo,
    downloadMediaUrl,
    listModels,
    customApiCall,
  ],
  triggers: [videoGenerationStatusChanged, videoGenerationCompleted, videoGenerationFailed],
})
