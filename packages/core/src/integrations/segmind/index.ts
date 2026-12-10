import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput, stripDataUrlPrefix } from '../file-inputs'
import { assertSafePublicHttpsUrl, fetchSafePublicUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type SegmindMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api.segmind.com'
const WORKFLOWS_BASE_URL = 'https://workflows-api.segmind.com'
const MODEL_CATALOG_URL = 'https://www.segmind.com/models'
const CACHE_TTL_MS = 60 * 60 * 1000
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

const CUSTOM_API_PREFIXES = [
  '/v1/',
  '/v2/',
  '/upload-asset',
]

interface CatalogModel {
  slug: string
  title?: string
  description?: string
  type?: string
  partner?: string
  provider?: string
  deprecated?: boolean
  visible?: boolean
  latency?: number
  averageCost?: number
}

const catalogCache: { fetchedAt: number; models: CatalogModel[] } = {
  fetchedAt: 0,
  models: [],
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

function jsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
  }
  if (isObject(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? parseJson(value) : value
  if (Array.isArray(parsed)) return parsed
  throw new Error(`${label} must be a JSON array.`)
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
  return secretTextValue(auth, 'Segmind API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Segmind API path is required.')
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed)
    if (![new URL(API_BASE_URL).hostname, new URL(WORKFLOWS_BASE_URL).hostname].includes(url.hostname)) {
      throw new Error(`Segmind API URL must be on api.segmind.com or workflows-api.segmind.com.`)
    }
    return `${url.pathname}${url.search}`
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function baseUrlFor(value?: unknown): string {
  return value === 'workflows' ? WORKFLOWS_BASE_URL : API_BASE_URL
}

function assertAllowedPath(baseUrl: string, path: string): void {
  const normalized = normalizePath(path)
  const allowed = CUSTOM_API_PREFIXES.some(prefix => normalized === prefix || normalized.startsWith(prefix))
  if (!allowed) throw new Error('Segmind custom API path must start with /v1/, /v2/, or /upload-asset.')
  if (baseUrl === WORKFLOWS_BASE_URL && !normalized.startsWith('/upload-asset')) {
    throw new Error('Segmind workflow base is limited to /upload-asset unless a published workflow URL is passed directly.')
  }
}

function urlFor(baseUrl: string, path: string, query?: JsonObject): URL {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

function extractError(parsed: unknown): string {
  if (isObject(parsed)) {
    if (typeof parsed.error === 'string') return parsed.error
    if (isObject(parsed.error)) return JSON.stringify(parsed.error)
    if (typeof parsed.message === 'string') return parsed.message
    if (typeof parsed.detail === 'string') return parsed.detail
  }
  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
}

async function segmindFetchUrl<T = unknown>(
  auth: unknown,
  url: URL,
  options: { method?: SegmindMethod; body?: JsonObject; binary?: boolean } = {},
): Promise<T> {
  if (url.protocol !== 'https:') throw new Error('Segmind API URL must use HTTPS.')
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      'x-api-key': apiKey(auth),
      Accept: options.binary ? '*/*' : 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  if (REDIRECT_STATUSES.has(response.status)) {
    throw new Error('Segmind API redirects are not followed for credentialed requests.')
  }

  if (options.binary) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`Segmind API error (${response.status}): ${text || response.statusText}`)
    }
    return {
      base64: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      bytes: bytes.byteLength,
    } as T
  }

  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`Segmind API error (${response.status}): ${extractError(parsed) || response.statusText}`)
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function segmindRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: SegmindMethod; query?: JsonObject; body?: JsonObject; binary?: boolean; base?: 'api' | 'workflows' } = {},
): Promise<T> {
  return segmindFetchUrl(auth, urlFor(baseUrlFor(options.base), path, options.query), options)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function dataUrl(mimeType: string, base64: string): string {
  return `data:${mimeType};base64,${stripDataUrlPrefix(base64)}`
}

async function dataUrlFromFile(file: unknown, fallbackName: string, fallbackMimeType = 'image/png'): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename: fallbackName, defaultMimeType: fallbackMimeType })
  return dataUrl(resolved.mimeType, resolved.base64)
}

async function dataUrlFromPublicUrl(url: string): Promise<string> {
  const response = await fetchSafePublicUrl(url, { label: 'Public Source URL' })
  if (!response.ok) throw new Error(`Could not fetch source asset (${response.status}): ${response.statusText}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  return dataUrl(response.headers.get('content-type') || 'application/octet-stream', bytesToBase64(bytes))
}

function lines(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value.split(/\r?\n|,/).map(item => item.trim()).filter(Boolean)
}

function modelPath(version: 'v1' | 'v2', modelSlug: unknown): string {
  const slug = String(modelSlug || '').trim()
  if (!slug || slug.includes('/') || slug.includes('?')) throw new Error('Segmind model slug is required and must not contain / or ?.')
  return `/${version}/${encodeURIComponent(slug)}`
}

function statusPathFromProps(props: JsonObject): string {
  if (typeof props.statusUrl === 'string' && props.statusUrl.trim()) return normalizePath(props.statusUrl)
  const requestId = String(props.requestId || '').trim()
  if (!requestId) throw new Error('Provide Request ID or Status URL.')
  return `/v2/requests/${encodeURIComponent(requestId)}/status`
}

function resultPathFromProps(props: JsonObject): string {
  if (typeof props.responseUrl === 'string' && props.responseUrl.trim()) return normalizePath(props.responseUrl)
  const requestId = String(props.requestId || '').trim()
  if (!requestId) throw new Error('Provide Request ID or Response URL.')
  return `/v2/requests/${encodeURIComponent(requestId)}`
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

function statusFromPayload(payload: JsonObject): string {
  const candidates = [
    payload.status,
    payload.event,
    payload.type,
    isObject(payload.body) ? payload.body.status : undefined,
    isObject(payload.data) ? payload.data.status : undefined,
  ]
  const value = candidates.find(item => typeof item === 'string')
  return typeof value === 'string' ? value.toUpperCase() : ''
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function normalizeCatalogModel(value: JsonObject): CatalogModel | undefined {
  const id = typeof value['@id'] === 'string' ? value['@id'] : undefined
  const slug = typeof value.slug === 'string'
    ? value.slug
    : id?.match(/\/models\/([^/?#"]+)/)?.[1]
  if (!slug) return undefined
  return clean({
    slug,
    title: typeof value.name === 'string' ? value.name : value.title,
    description: value.description,
    type: value.applicationSubCategory || value.type,
    partner: value.partner,
    provider: value.inference_provider,
    deprecated: value.is_depreciated,
    visible: value.is_visible,
    latency: value.latency,
    averageCost: value.average_cost,
  }) as unknown as CatalogModel
}

function parseCatalogModels(html: string): CatalogModel[] {
  const models = new Map<string, CatalogModel>()

  for (const match of html.matchAll(/<meta[^>]+name=["']application\/ld\+json["'][^>]+content=["']([^"']+)["'][^>]*>/gi)) {
    const parsed = parseJson(unescapeHtml(match[1]))
    if (!isObject(parsed)) continue
    const elements = isObject(parsed.mainEntity) && Array.isArray(parsed.mainEntity.itemListElement)
      ? parsed.mainEntity.itemListElement
      : []
    for (const item of elements) {
      if (!isObject(item)) continue
      const model = normalizeCatalogModel(item)
      if (model) models.set(model.slug, model)
    }
  }

  const embeddedStarts = [...html.matchAll(/\{\\\"title\\\":\\\"/g)]
  for (let index = 0; index < embeddedStarts.length; index += 1) {
    const start = embeddedStarts[index].index ?? 0
    const end = embeddedStarts[index + 1]?.index ?? html.indexOf('}],\\\"totalHits\\\"', start)
    const segment = html.slice(start, end > start ? end : undefined)
    const model = clean({
      title: escapedField(segment, 'title'),
      type: escapedField(segment, 'type'),
      slug: escapedField(segment, 'slug'),
      description: escapedField(segment, 'description'),
      partner: escapedField(segment, 'partner'),
      provider: escapedField(segment, 'inference_provider'),
      deprecated: escapedBooleanField(segment, 'is_depreciated'),
      visible: escapedBooleanField(segment, 'is_visible'),
      latency: escapedNumberField(segment, 'latency'),
      averageCost: escapedNumberField(segment, 'average_cost'),
    }) as unknown as CatalogModel
    if (model.slug) models.set(model.slug, { ...models.get(model.slug), ...model })
  }

  for (const match of html.matchAll(/https:\/\/(?:www\.)?segmind\.com\/models\/([a-zA-Z0-9._-]+)/g)) {
    if (!models.has(match[1])) models.set(match[1], { slug: match[1] })
  }

  return [...models.values()].sort((a, b) => (a.title || a.slug).localeCompare(b.title || b.slug))
}

function escapedField(segment: string, field: string): string | undefined {
  const match = segment.match(new RegExp(`\\\\\\\"${field}\\\\\\\":\\\\\\\"((?:[^\\\\\\\\]|\\\\\\\\.)*?)\\\\\\\"`))
  return match?.[1]
    ?.replace(/\\\\r/g, '')
    .replace(/\\\\n/g, ' ')
    .replace(/\\\\\\"/g, '"')
    .replace(/\\\\\\\\/g, '\\')
}

function escapedBooleanField(segment: string, field: string): boolean | undefined {
  const match = segment.match(new RegExp(`\\\\\\\"${field}\\\\\\\":(true|false)`))
  return match ? match[1] === 'true' : undefined
}

function escapedNumberField(segment: string, field: string): number | undefined {
  const match = segment.match(new RegExp(`\\\\\\\"${field}\\\\\\\":(-?\\d+(?:\\.\\d+)?)`))
  return match ? Number(match[1]) : undefined
}

async function loadCatalog(forceRefresh = false): Promise<CatalogModel[]> {
  const now = Date.now()
  if (!forceRefresh && catalogCache.models.length && now - catalogCache.fetchedAt < CACHE_TTL_MS) return catalogCache.models
  const response = await fetch(MODEL_CATALOG_URL)
  if (!response.ok) throw new Error(`Could not load Segmind model catalog (${response.status}): ${response.statusText}`)
  const html = await response.text()
  const models = parseCatalogModels(html)
  catalogCache.models = models
  catalogCache.fetchedAt = now
  return models
}

function filterModels(models: CatalogModel[], props: JsonObject): CatalogModel[] {
  const search = String(props.search || '').toLowerCase().trim()
  const type = String(props.type || '').toLowerCase().trim()
  const partner = String(props.partner || '').toLowerCase().trim()
  const includeDeprecated = props.includeDeprecated === true
  return models.filter(model => {
    if (!includeDeprecated && model.deprecated) return false
    if (type && String(model.type || '').toLowerCase() !== type) return false
    if (partner && String(model.partner || '').toLowerCase() !== partner) return false
    if (!search) return true
    return [model.slug, model.title, model.description, model.type, model.partner]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(search))
  })
}

const modelSlugProp = (defaultValue: string, description: string) => Property.ShortText({
  displayName: 'Model Slug',
  description,
  required: true,
  defaultValue,
})

const promptProp = Property.LongText({
  displayName: 'Prompt',
  description: 'Prompt or instruction sent to the selected Segmind model.',
  required: true,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Segmind model schema to merge into the request.',
  required: false,
})

const payloadProp = Property.Json({
  displayName: 'Payload',
  description: 'Full JSON payload for the selected Segmind model or published workflow.',
  required: false,
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'Load current Segmind model names and slugs from the live public model catalog.',
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'Optional model type such as textToImage, imageToVideo, textToAudio, or imageToImage.', required: false }),
    partner: Property.ShortText({ displayName: 'Partner Filter', description: 'Optional partner/provider filter such as GOOGLE, OPENAI, BRIA, or TOPAZ LABS.', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    includeDeprecated: Property.Checkbox({ displayName: 'Include Deprecated', required: false, defaultValue: false }),
    forceRefresh: Property.Checkbox({ displayName: 'Force Refresh', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const models = filterModels(await loadCatalog(props.forceRefresh === true), props)
    const limit = Math.max(1, Math.min(Number(props.limit || 100), 500))
    return {
      count: models.length,
      returned: models.slice(0, limit).length,
      models: models.slice(0, limit),
      source: MODEL_CATALOG_URL,
      cached: Date.now() - catalogCache.fetchedAt < CACHE_TTL_MS,
    }
  },
})

const getModelDetails = createAction({
  name: 'get_model_details',
  displayName: 'Get Model Details',
  description: 'Get a current Segmind model catalog record and API documentation URL for a model slug.',
  requireAuth: false,
  props: {
    modelSlug: modelSlugProp('seedance-2.0', 'Segmind model slug to look up.'),
    forceRefresh: Property.Checkbox({ displayName: 'Force Refresh', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const slug = String(props.modelSlug || '').trim()
    const model = (await loadCatalog(props.forceRefresh === true)).find(item => item.slug === slug)
    return {
      model: model || { slug },
      apiDocsUrl: `https://www.segmind.com/models/${encodeURIComponent(slug)}/api`,
      syncEndpoint: `${API_BASE_URL}/v1/${slug}`,
      asyncEndpoint: `${API_BASE_URL}/v2/${slug}`,
    }
  },
})

const runModelSync = createAction({
  name: 'run_model_sync',
  displayName: 'Run Model Sync',
  description: 'Run any Segmind model through the synchronous V1 endpoint using a free-text model slug.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedream-5.0-lite', 'Use List Models to load current model slugs dynamically.'),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v1', props.modelSlug), {
      method: 'POST',
      body: jsonObject(props.payload, 'Payload'),
    })
  },
})

const submitModelAsync = createAction({
  name: 'submit_model_async',
  displayName: 'Submit Model Async',
  description: 'Submit any Segmind model to the asynchronous V2 endpoint and return request/status/result URLs.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedance-2.0', 'Use List Models to load current model slugs dynamically.'),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v2', props.modelSlug), {
      method: 'POST',
      body: jsonObject(props.payload, 'Payload'),
    })
  },
})

const generateImage = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Run a Segmind text-to-image or multimodal image model with common prompt controls.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedream-5.0-lite', 'Image model slug. Use List Models with type textToImage or imageToImage to load current choices.'),
    prompt: promptProp,
    imageUrl: Property.LongText({ displayName: 'Reference Image URL', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '1:1' }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    base64: Property.Checkbox({ displayName: 'Return Base64', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v1', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        image: props.imageUrl,
        aspect_ratio: props.aspectRatio,
        seed: props.seed,
        base64: props.base64,
      }, props.additionalFields),
    })
  },
})

const submitImageGeneration = createAction({
  name: 'submit_image_generation',
  displayName: 'Submit Image Generation',
  description: 'Submit a Segmind image generation/editing model through async V2.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedream-5.0-lite', 'Image model slug. Use List Models to load current choices.'),
    prompt: promptProp,
    imageUrl: Property.LongText({ displayName: 'Reference Image URL', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '1:1' }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v2', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        image: props.imageUrl,
        aspect_ratio: props.aspectRatio,
        seed: props.seed,
      }, props.additionalFields),
    })
  },
})

const submitTextToVideo = createAction({
  name: 'submit_text_to_video',
  displayName: 'Submit Text To Video',
  description: 'Submit a Segmind text-to-video model through async V2.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedance-2.0', 'Video model slug. Use List Models with type textToVideo to load current choices.'),
    prompt: promptProp,
    duration: Property.Number({ displayName: 'Duration Seconds', required: false, defaultValue: 5 }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '16:9' }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    generateAudio: Property.Checkbox({ displayName: 'Generate Audio', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v2', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        duration: props.duration,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        generate_audio: props.generateAudio,
      }, props.additionalFields),
    })
  },
})

const submitImageToVideo = createAction({
  name: 'submit_image_to_video',
  displayName: 'Submit Image To Video',
  description: 'Submit a Segmind image-to-video model through async V2.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('seedance-2.0', 'Image-to-video model slug. Use List Models with type imageToVideo to load current choices.'),
    prompt: promptProp,
    firstFrameUrl: Property.LongText({ displayName: 'First Frame URL', required: false }),
    referenceImageUrls: Property.LongText({ displayName: 'Reference Image URLs', description: 'Optional public image URLs, one per line or comma-separated.', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false, defaultValue: 5 }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '16:9' }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    generateAudio: Property.Checkbox({ displayName: 'Generate Audio', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v2', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        first_frame_url: props.firstFrameUrl,
        reference_images: lines(props.referenceImageUrls),
        duration: props.duration,
        aspect_ratio: props.aspectRatio,
        resolution: props.resolution,
        generate_audio: props.generateAudio,
      }, props.additionalFields),
    })
  },
})

const generateVoiceOrAudio = createAction({
  name: 'generate_voice_or_audio',
  displayName: 'Generate Voice Or Audio',
  description: 'Run a Segmind text-to-audio, text-to-speech, or music model with a free-text model slug.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('grok-tts', 'Audio model slug. Use List Models with type textToAudio to load current choices.'),
    prompt: Property.LongText({ displayName: 'Text Or Prompt', required: true }),
    voice: Property.ShortText({ displayName: 'Voice', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, modelPath('v1', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        text: props.prompt,
        voice: props.voice,
      }, props.additionalFields),
    })
  },
})

const removeBackground = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Run Segmind background removal or another compatible image-to-image model.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('bg-removal', 'Background-removal model slug. Kept editable for new compatible models.'),
    imageUrl: Property.LongText({ displayName: 'Image URL', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await dataUrlFromFile(props.imageFile, 'segmind-image.png') || props.imageUrl
    if (!image) throw new Error('Provide Image URL or Image File.')
    return segmindRequest(context.auth, modelPath('v1', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({ image }, props.additionalFields),
    })
  },
})

const upscaleImage = createAction({
  name: 'upscale_image',
  displayName: 'Upscale Image',
  description: 'Run Segmind ESRGAN or another compatible upscaling/enhancement model.',
  requireAuth: true,
  props: {
    modelSlug: modelSlugProp('esrgan', 'Upscale/enhancement model slug. Kept editable for current Segmind catalog compatibility.'),
    imageUrl: Property.LongText({ displayName: 'Image URL', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    scale: Property.Number({ displayName: 'Scale', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const image = await dataUrlFromFile(props.imageFile, 'segmind-image.png') || props.imageUrl
    if (!image) throw new Error('Provide Image URL or Image File.')
    return segmindRequest(context.auth, modelPath('v1', props.modelSlug), {
      method: 'POST',
      body: mergeExtra({ image, scale: props.scale }, props.additionalFields),
    })
  },
})

const uploadAssets = createAction({
  name: 'upload_assets',
  displayName: 'Upload Assets',
  description: 'Upload data URLs, public asset URLs, or one local file to Segmind Storage and return reusable asset URLs.',
  requireAuth: true,
  props: {
    dataUrls: Property.LongText({ displayName: 'Data URLs', description: 'Optional data URLs, one per line. Segmind Storage expects data:<mime>;base64,... values.', required: false }),
    sourceUrls: Property.LongText({ displayName: 'Public Source URLs', description: 'Optional public files to fetch and upload, one per line.', required: false }),
    file: Property.File({ displayName: 'File', required: false }),
    mimeType: Property.ShortText({ displayName: 'Fallback MIME Type', required: false, defaultValue: 'image/png' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const dataUrls = [...lines(props.dataUrls)]
    const fileDataUrl = await dataUrlFromFile(props.file, 'segmind-asset', String(props.mimeType || 'image/png'))
    if (fileDataUrl) dataUrls.push(fileDataUrl)
    for (const sourceUrl of lines(props.sourceUrls)) dataUrls.push(await dataUrlFromPublicUrl(sourceUrl))
    if (!dataUrls.length) throw new Error('Provide Data URLs, Public Source URLs, or File.')
    return segmindRequest(context.auth, '/upload-asset', {
      base: 'workflows',
      method: 'POST',
      body: { data_urls: dataUrls },
    })
  },
})

const getRequestStatus = createAction({
  name: 'get_request_status',
  displayName: 'Get Request Status',
  description: 'Check a Segmind V2 async request status by request_id or status_url.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: false }),
    statusUrl: Property.LongText({ displayName: 'Status URL', required: false }),
  },
  async run(context) {
    return segmindRequest(context.auth, statusPathFromProps(context.propsValue as JsonObject))
  },
})

const getRequestResult = createAction({
  name: 'get_request_result',
  displayName: 'Get Request Result',
  description: 'Fetch a completed Segmind V2 async request result by request_id or response_url.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: false }),
    responseUrl: Property.LongText({ displayName: 'Response URL', required: false }),
  },
  async run(context) {
    return segmindRequest(context.auth, resultPathFromProps(context.propsValue as JsonObject))
  },
})

const getLegacyRequest = createAction({
  name: 'get_legacy_request',
  displayName: 'Get Legacy Request',
  description: 'Fetch the backward-compatible Segmind V1 request/polling response.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return segmindRequest(context.auth, `/v1/requests/${encodeURIComponent(String(props.requestId))}`)
  },
})

const downloadAsset = createAction({
  name: 'download_asset',
  displayName: 'Download Asset',
  description: 'Download a Segmind result asset URL and return base64 content.',
  requireAuth: false,
  props: {
    assetUrl: Property.LongText({ displayName: 'Asset URL', required: true }),
  },
  async run(context) {
    const assetUrl = String((context.propsValue as JsonObject).assetUrl || '').trim()
    const response = await fetchSafePublicUrl(assetUrl, { label: 'Asset URL' })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`Asset download failed (${response.status}): ${text || response.statusText}`)
    }
    return {
      base64: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      bytes: bytes.byteLength,
    }
  },
})

const runPublishedWorkflow = createAction({
  name: 'run_published_workflow',
  displayName: 'Run Published Workflow',
  description: 'Call a published Segmind PixelFlow/workflow API URL with x-api-key auth.',
  requireAuth: true,
  props: {
    endpointUrl: Property.LongText({ displayName: 'Published Workflow Endpoint URL', description: 'Full Segmind workflow endpoint URL from a published PixelFlow/workflow API.', required: true }),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const url = assertSafePublicHttpsUrl(props.endpointUrl, {
      label: 'Published workflow URL',
      allowedHosts: ['api.segmind.com', 'workflows-api.segmind.com'],
    })
    return segmindFetchUrl(context.auth, url, { method: 'POST', body: jsonObject(props.payload, 'Payload') })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Segmind API call to current V1/V2 model, request, storage, or published workflow endpoints.',
  requireAuth: true,
  props: {
    base: Property.StaticDropdown({
      displayName: 'Base',
      required: true,
      defaultValue: 'api',
      options: {
        options: [
          { label: 'API Gateway', value: 'api' },
          { label: 'Workflows API', value: 'workflows' },
        ],
      },
    }),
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
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path or full Segmind URL. Must stay on api.segmind.com or workflows-api.segmind.com.', required: true }),
    query: Property.Json({ displayName: 'Query', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for non-GET calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET') as SegmindMethod
    const baseUrl = baseUrlFor(props.base)
    assertAllowedPath(baseUrl, String(props.path || ''))
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Set Confirm Mutation for non-GET custom API calls.')
    return segmindRequest(context.auth, String(props.path), {
      base: props.base === 'workflows' ? 'workflows' : 'api',
      method,
      query: jsonObject(props.query, 'Query'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function pollingTrigger(name: string, displayName: string, targetStatuses?: string[]) {
  return createTrigger({
    name,
    displayName,
    description: targetStatuses?.length ? `Triggers when a Segmind async request status is ${targetStatuses.join(' or ')}.` : 'Triggers when a Segmind async request status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      requestId: Property.ShortText({ displayName: 'Request ID', required: false }),
      statusUrl: Property.LongText({ displayName: 'Status URL', required: false }),
    },
    sampleData: { request_id: 'req_123', status: targetStatuses?.[0] || 'COMPLETED' },
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const props = context.propsValue as JsonObject
      const current = await segmindRequest<JsonObject>(context.auth, statusPathFromProps(props))
      const status = statusFromPayload(current)
      const key = `segmind:${props.requestId || props.statusUrl}:status`
      const previous = await context.store.get<string>(key)
      await context.store.put(key, status)
      const targetMatches = targetStatuses?.length ? targetStatuses.includes(status) : Boolean(previous && previous !== status)
      return targetMatches && previous !== status ? [current] : []
    },
  })
}

function webhookTrigger(name: string, displayName: string, targetStatuses?: string[]) {
  return createTrigger({
    name,
    displayName,
    description: targetStatuses?.length ? `Receives parsed Segmind webhook payloads whose status is ${targetStatuses.join(' or ')}.` : 'Receives parsed Segmind webhook payloads from async, PixelFlow, or finetuning events.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: { event: 'job.succeeded', status: targetStatuses?.[0] || 'COMPLETED', output_url: 'https://example.com/result.mp4' },
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const payload = webhookPayload(context)
      const status = statusFromPayload(payload)
      if (!targetStatuses?.length) return [payload]
      return targetStatuses.includes(status) || targetStatuses.includes(String(payload.event || '').toUpperCase()) ? [payload] : []
    },
  })
}

export const segmind = createPiece({
  displayName: 'Segmind',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Segmind API key used as the x-api-key request header.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.0',
  logoUrl: 'https://www.segmind.com/favicon.ico',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  actions: [
    listModels,
    getModelDetails,
    runModelSync,
    submitModelAsync,
    generateImage,
    submitImageGeneration,
    submitTextToVideo,
    submitImageToVideo,
    generateVoiceOrAudio,
    removeBackground,
    upscaleImage,
    uploadAssets,
    getRequestStatus,
    getRequestResult,
    getLegacyRequest,
    downloadAsset,
    runPublishedWorkflow,
    customApiCall,
  ],
  triggers: [
    pollingTrigger('request_status_changed', 'Request Status Changed'),
    pollingTrigger('request_completed', 'Request Completed', ['COMPLETED']),
    pollingTrigger('request_failed', 'Request Failed', ['FAILED', 'ERROR']),
    webhookTrigger('webhook_received', 'Webhook Received'),
    webhookTrigger('webhook_completed', 'Webhook Completed', ['COMPLETED', 'JOB.SUCCEEDED', 'GRAPH_RUN']),
    webhookTrigger('webhook_failed', 'Webhook Failed', ['FAILED', 'ERROR', 'JOB.FAILED']),
  ],
})
