import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>
type LeonardoMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const V1_BASE_URL = 'https://cloud.leonardo.ai/api/rest/v1'
const V2_BASE_URL = 'https://cloud.leonardo.ai/api/rest/v2'
const MUTATION_METHODS = new Set<LeonardoMethod>(['POST', 'PATCH', 'PUT', 'DELETE'])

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
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function stringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const parsed = trimmed.startsWith('[') ? parseJson(trimmed) : undefined
    if (Array.isArray(parsed)) return parsed.map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  return undefined
}

function cleanPath(path: string, baseUrl: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Leonardo AI API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(baseUrl)) {
    throw new Error(`Leonardo AI API path must be relative to ${baseUrl}.`)
  }
  const withoutBase = trimmed.startsWith(baseUrl) ? trimmed.slice(baseUrl.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function appendQuery(baseUrl: string, path: string, query?: JsonRecord): string {
  const url = new URL(`${baseUrl}${cleanPath(path, baseUrl)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) url.searchParams.set(key, value.map(String).join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

async function leonardoRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: LeonardoMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(appendQuery(baseUrl, path, options.query), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Leonardo AI API key')}`,
      Accept: 'application/json',
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    body: method === 'GET' || options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`Leonardo AI request redirected (${response.status}).`)
  const text = await response.text()
  const parsed = text ? parseJson(text) : undefined
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.message || parsed.error || parsed.detail || parsed : text || response.statusText
    throw new Error(`Leonardo AI API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Leonardo AI API fields to merge into the request body.',
  required: false,
})

function paginationProps() {
  return {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  }
}

function generationStatus(value: unknown): string {
  if (!isRecord(value)) return ''
  const direct = value.status ?? value.state
  if (typeof direct === 'string' || typeof direct === 'number') return String(direct)
  for (const key of ['generation', 'data', 'object', 'result']) {
    const nested = value[key]
    if (isRecord(nested)) {
      const status = generationStatus(nested)
      if (status) return status
    }
  }
  return ''
}

function generationList(value: unknown): Array<JsonRecord> {
  if (!isRecord(value)) return []
  const candidates = [value.generations, value.user_generations, value.data, value.results]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter(isRecord)
  }
  return []
}

const createGeneration = createAction({
  name: 'create_generation',
  displayName: 'Create Generation',
  description: 'Create an image, video, 3D, or upscaling generation using the current Leonardo AI v2 model catalog.',
  requireAuth: true,
  props: {
    model: Property.ShortText({ displayName: 'Model', description: 'Current v2 model identifier. Use List Models to discover live model IDs and parameter schemas.', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    parameters: Property.Json({ displayName: 'Model Parameters', description: 'Model-specific request fields from the live model parameter schema.', required: false }),
    public: Property.Checkbox({ displayName: 'Public', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const parameters = cleanObject({ prompt: props.prompt, ...jsonObject(props.parameters, 'Model Parameters') })
    return leonardoRequest(context.auth, V2_BASE_URL, '/generations', {
      method: 'POST',
      body: cleanObject({
        model: props.model,
        public: props.public,
        parameters: Object.keys(parameters).length ? parameters : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const generateImage = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Create a legacy Leonardo AI image generation job with common image controls.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    modelId: Property.ShortText({ displayName: 'Model ID', description: 'Use List Models for current v2 models; legacy v1 image generation still accepts model IDs.', required: false }),
    width: Property.Number({ displayName: 'Width', required: false, defaultValue: 1024 }),
    height: Property.Number({ displayName: 'Height', required: false, defaultValue: 1024 }),
    numImages: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    scheduler: Property.ShortText({ displayName: 'Scheduler', required: false }),
    presetStyle: Property.ShortText({ displayName: 'Preset Style', required: false }),
    styleUuid: Property.ShortText({ displayName: 'Style UUID', required: false }),
    alchemy: Property.Checkbox({ displayName: 'Alchemy', required: false, defaultValue: false }),
    ultra: Property.Checkbox({ displayName: 'Ultra', required: false, defaultValue: false }),
    promptMagic: Property.Checkbox({ displayName: 'Prompt Magic', required: false, defaultValue: false }),
    photoReal: Property.Checkbox({ displayName: 'PhotoReal', required: false, defaultValue: false }),
    public: Property.Checkbox({ displayName: 'Public', required: false, defaultValue: false }),
    initImageId: Property.ShortText({ displayName: 'Init Image ID', required: false }),
    initStrength: Property.Number({ displayName: 'Init Strength', required: false }),
    imagePrompts: Property.LongText({ displayName: 'Image Prompt IDs', description: 'Comma-separated or JSON array of Leonardo image IDs for image prompt guidance.', required: false }),
    imagePromptStrength: Property.Number({ displayName: 'Image Prompt Strength', required: false }),
    guidanceScale: Property.Number({ displayName: 'Guidance Scale', required: false }),
    inferenceSteps: Property.Number({ displayName: 'Inference Steps', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leonardoRequest(context.auth, V1_BASE_URL, '/generations', {
      method: 'POST',
      body: cleanObject({
        prompt: props.prompt,
        modelId: props.modelId,
        width: props.width ?? 1024,
        height: props.height ?? 1024,
        num_images: props.numImages ?? 1,
        negative_prompt: props.negativePrompt,
        seed: props.seed,
        scheduler: props.scheduler,
        presetStyle: props.presetStyle,
        styleUUID: props.styleUuid,
        alchemy: props.alchemy,
        ultra: props.ultra,
        promptMagic: props.promptMagic,
        photoReal: props.photoReal,
        public: props.public,
        init_image_id: props.initImageId,
        init_strength: props.initStrength,
        imagePrompts: stringList(props.imagePrompts),
        imagePromptStrength: props.imagePromptStrength,
        guidance_scale: props.guidanceScale,
        inference_steps: props.inferenceSteps,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getGeneration = createAction({
  name: 'get_generation',
  displayName: 'Get Generation',
  description: 'Get the status and result assets for a Leonardo AI generation by ID.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    return leonardoRequest(context.auth, V1_BASE_URL, `/generations/${encodeURIComponent(generationId)}`)
  },
})

const deleteGeneration = createAction({
  name: 'delete_generation',
  displayName: 'Delete Generation',
  description: 'Delete a Leonardo AI generation.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the generation ID.', required: true }),
  },
  async run(context) {
    const { generationId, confirmation } = context.propsValue as { generationId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${generationId}`)
    return leonardoRequest(context.auth, V1_BASE_URL, `/generations/${encodeURIComponent(generationId)}`, { method: 'DELETE' })
  },
})

const listUserGenerations = createAction({
  name: 'list_user_generations',
  displayName: 'List User Generations',
  description: 'List recent Leonardo AI generations for a user. Use "me" for the API-key owner when supported.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false, defaultValue: 'me' }),
    ...paginationProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const userId = typeof props.userId === 'string' && props.userId.trim() ? props.userId.trim() : 'me'
    return leonardoRequest(context.auth, V1_BASE_URL, `/generations/user/${encodeURIComponent(userId)}`, {
      query: cleanObject({ limit: props.limit, offset: props.offset }),
    })
  },
})

const createInitImageUpload = createAction({
  name: 'create_init_image_upload',
  displayName: 'Create Init Image Upload',
  description: 'Create a Leonardo AI init-image upload slot and return the presigned upload details.',
  requireAuth: true,
  props: {
    extension: Property.StaticDropdown({
      displayName: 'Extension',
      required: true,
      defaultValue: 'jpg',
      options: {
        options: [
          { label: 'JPG', value: 'jpg' },
          { label: 'PNG', value: 'png' },
          { label: 'WEBP', value: 'webp' },
        ],
      },
    }),
  },
  async run(context) {
    const { extension } = context.propsValue as { extension: string }
    return leonardoRequest(context.auth, V1_BASE_URL, '/init-image', { method: 'POST', body: { extension } })
  },
})

const getInitImage = createAction({
  name: 'get_init_image',
  displayName: 'Get Init Image',
  description: 'Get a Leonardo AI init image by ID.',
  requireAuth: true,
  props: {
    initImageId: Property.ShortText({ displayName: 'Init Image ID', required: true }),
  },
  async run(context) {
    const { initImageId } = context.propsValue as { initImageId: string }
    return leonardoRequest(context.auth, V1_BASE_URL, `/init-image/${encodeURIComponent(initImageId)}`)
  },
})

const deleteInitImage = createAction({
  name: 'delete_init_image',
  displayName: 'Delete Init Image',
  description: 'Delete a Leonardo AI init image.',
  requireAuth: true,
  props: {
    initImageId: Property.ShortText({ displayName: 'Init Image ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the init image ID.', required: true }),
  },
  async run(context) {
    const { initImageId, confirmation } = context.propsValue as { initImageId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${initImageId}`)
    return leonardoRequest(context.auth, V1_BASE_URL, `/init-image/${encodeURIComponent(initImageId)}`, { method: 'DELETE' })
  },
})

const createUpscaleVariation = createAction({
  name: 'create_upscale_variation',
  displayName: 'Create Upscale Variation',
  description: 'Create an upscale variation for a Leonardo AI generated image.',
  requireAuth: true,
  props: {
    imageId: Property.ShortText({ displayName: 'Generated Image ID', required: true }),
  },
  async run(context) {
    const { imageId } = context.propsValue as { imageId: string }
    return leonardoRequest(context.auth, V1_BASE_URL, '/variations/upscale', { method: 'POST', body: { id: imageId } })
  },
})

const createNoBackgroundVariation = createAction({
  name: 'create_no_background_variation',
  displayName: 'Create No-Background Variation',
  description: 'Create a background-removal variation for a Leonardo AI image.',
  requireAuth: true,
  props: {
    imageId: Property.ShortText({ displayName: 'Image ID', required: true }),
    isVariation: Property.Checkbox({ displayName: 'Image Is Variation', required: false, defaultValue: false }),
  },
  async run(context) {
    const { imageId, isVariation } = context.propsValue as { imageId: string; isVariation?: boolean }
    return leonardoRequest(context.auth, V1_BASE_URL, '/variations/nobg', { method: 'POST', body: { id: imageId, isVariation } })
  },
})

const createUniversalUpscalerJob = createAction({
  name: 'create_universal_upscaler_job',
  displayName: 'Create Universal Upscaler Job',
  description: 'Create a Leonardo AI Universal Upscaler job for a generated or init image.',
  requireAuth: true,
  props: {
    generatedImageId: Property.ShortText({ displayName: 'Generated Image ID', required: false }),
    initImageId: Property.ShortText({ displayName: 'Init Image ID', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    upscaleMultiplier: Property.Number({ displayName: 'Upscale Multiplier', required: false }),
    ultraUpscaleStyle: Property.ShortText({ displayName: 'Ultra Upscale Style', required: false }),
    upscalerStyle: Property.ShortText({ displayName: 'Upscaler Style', required: false }),
    creativityStrength: Property.Number({ displayName: 'Creativity Strength', required: false }),
    detailContrast: Property.Number({ displayName: 'Detail Contrast', required: false }),
    similarity: Property.Number({ displayName: 'Similarity', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.generatedImageId && !props.initImageId) throw new Error('Provide Generated Image ID or Init Image ID.')
    return leonardoRequest(context.auth, V1_BASE_URL, '/variations/universal-upscaler', {
      method: 'POST',
      body: cleanObject({
        generatedImageId: props.generatedImageId,
        initImageId: props.initImageId,
        prompt: props.prompt,
        upscaleMultiplier: props.upscaleMultiplier,
        ultraUpscaleStyle: props.ultraUpscaleStyle,
        upscalerStyle: props.upscalerStyle,
        creativityStrength: props.creativityStrength,
        detailContrast: props.detailContrast,
        similarity: props.similarity,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const improvePrompt = createAction({
  name: 'improve_prompt',
  displayName: 'Improve Prompt',
  description: 'Ask Leonardo AI to improve an image or video prompt.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    promptInstructions: Property.LongText({ displayName: 'Prompt Instructions', required: false }),
    isVideo: Property.Checkbox({ displayName: 'Video Prompt', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leonardoRequest(context.auth, V1_BASE_URL, '/prompt/improve', {
      method: 'POST',
      body: cleanObject({ prompt: props.prompt, promptInstructions: props.promptInstructions, isVideo: props.isVideo }),
    })
  },
})

const generateRandomPrompt = createAction({
  name: 'generate_random_prompt',
  displayName: 'Generate Random Prompt',
  description: 'Generate a random Leonardo AI prompt.',
  requireAuth: true,
  props: {},
  async run(context) {
    return leonardoRequest(context.auth, V1_BASE_URL, '/prompt/random', { method: 'POST', body: {} })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'Fetch the live Leonardo AI v2 production model catalog and model-specific parameter schemas.',
  requireAuth: true,
  props: {},
  async run(context) {
    return leonardoRequest(context.auth, V2_BASE_URL, '/models')
  },
})

const listLegacyPlatformModels = createAction({
  name: 'list_legacy_platform_models',
  displayName: 'List Legacy Platform Models',
  description: 'List legacy v1 Leonardo platform models for older image-generation workflows.',
  requireAuth: true,
  props: {},
  async run(context) {
    return leonardoRequest(context.auth, V1_BASE_URL, '/platformModels')
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Leonardo AI v1 or v2 API endpoint. Mutations require explicit confirmation.',
  requireAuth: true,
  props: {
    apiVersion: Property.StaticDropdown({
      displayName: 'API Version',
      required: true,
      defaultValue: 'v2',
      options: { options: [{ label: 'v2', value: 'v2' }, { label: 'v1', value: 'v1' }] },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /models or /generations.', required: true }),
    query: Property.Json({ displayName: 'Query', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    mutationConfirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'For POST/PATCH/PUT/DELETE, type RUN followed by the method, API version, and path, for example RUN POST v2 /generations.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as LeonardoMethod
    const baseUrl = props.apiVersion === 'v1' ? V1_BASE_URL : V2_BASE_URL
    const path = cleanPath(String(props.path), baseUrl)
    if (MUTATION_METHODS.has(method)) requireConfirmation(props.mutationConfirmation, `RUN ${method} ${props.apiVersion} ${path}`)
    return leonardoRequest(context.auth, baseUrl, path, {
      method,
      query: jsonObject(props.query, 'Query'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function generationTrigger(name: string, displayName: string, description: string, filter?: 'completed' | 'failed') {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      userId: Property.ShortText({ displayName: 'User ID', required: false, defaultValue: 'me' }),
    },
    sampleData: {
      id: 'generation_123',
      status: filter === 'failed' ? 'FAILED' : 'COMPLETE',
      prompt: 'A cinematic product shot',
      images: [{ id: 'image_123', url: 'https://cdn.leonardo.ai/example.jpg' }],
      createdAt: '2026-06-30T00:00:00Z',
    },
    async onEnable(context) {
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${name}:lastPoll`)
    },
    async run(context) {
      const props = context.propsValue as { userId?: string }
      const userId = props.userId?.trim() || 'me'
      const lastPoll = (await context.store.get(`${name}:lastPoll`)) as string | null
      const result = await leonardoRequest(context.auth, V1_BASE_URL, `/generations/user/${encodeURIComponent(userId)}`)
      const generations = generationList(result)
      const previous = lastPoll ? new Date(lastPoll) : null
      const events = generations.filter(generation => {
        const createdAt = typeof generation.createdAt === 'string' ? generation.createdAt : typeof generation.created_at === 'string' ? generation.created_at : ''
        if (previous && createdAt && new Date(createdAt) <= previous) return false
        const status = generationStatus(generation).toUpperCase()
        if (filter === 'completed') return status === 'COMPLETE' || status === 'COMPLETED' || status === 'DONE'
        if (filter === 'failed') return status === 'FAILED' || status === 'ERROR' || status === 'CANCELED' || status === 'CANCELLED'
        return true
      })
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
      return events
    },
  })
}

const generationStatusChanged = generationTrigger('generation_status_changed', 'Generation Status Changed', 'Triggers when a recent Leonardo AI generation appears or changes in the user generation feed.')
const generationCompleted = generationTrigger('generation_completed', 'Generation Completed', 'Triggers when a Leonardo AI generation completes.', 'completed')
const generationFailed = generationTrigger('generation_failed', 'Generation Failed', 'Triggers when a Leonardo AI generation fails or is canceled.', 'failed')

export const leonardoAi = createPiece({
  displayName: 'Leonardo AI',
  description: 'Generate images, videos, 3D assets, and other creative outputs with Leonardo AI production models.',
  logoUrl: 'https://weavz.io/integrations/leonardo-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Leonardo AI production API key. Calls use Authorization: Bearer <api_key>.',
    required: true,
  }),
  actions: [
    createGeneration,
    generateImage,
    getGeneration,
    deleteGeneration,
    listUserGenerations,
    createInitImageUpload,
    getInitImage,
    deleteInitImage,
    createUpscaleVariation,
    createNoBackgroundVariation,
    createUniversalUpscalerJob,
    improvePrompt,
    generateRandomPrompt,
    listModels,
    listLegacyPlatformModels,
    customApiCall,
  ],
  triggers: [
    generationStatusChanged,
    generationCompleted,
    generationFailed,
  ],
})
