import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.lumalabs.ai/dream-machine/v1'

type JsonRecord = Record<string, unknown>

function lumaToken(auth: unknown): string {
  return secretTextValue(auth, 'Luma API key')
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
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

function bodyWithExtra(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Advanced Fields') })
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

async function lumaRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${lumaToken(auth)}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Luma Dream Machine API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const aspectRatio = Property.StaticDropdown({
  displayName: 'Aspect Ratio',
  required: false,
  defaultValue: '16:9',
  options: {
    options: [
      { label: '16:9', value: '16:9' },
      { label: '9:16', value: '9:16' },
      { label: '1:1', value: '1:1' },
      { label: '4:3', value: '4:3' },
      { label: '3:4', value: '3:4' },
      { label: '21:9', value: '21:9' },
      { label: '9:21', value: '9:21' },
    ],
  },
})

const callbackUrl = Property.ShortText({
  displayName: 'Callback URL',
  description: 'Optional callback URL. Luma posts generation updates without documented signature verification.',
  required: false,
})

const advancedFields = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra request fields from the current Luma API schema.',
  required: false,
})

const createVideoGeneration = createAction({
  name: 'create_video_generation',
  displayName: 'Create Video Generation',
  description: 'Create a Dream Machine video generation from text, image keyframes, generation keyframes, or concepts.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Luma video model ID. Free text so new model names can be used as Luma updates the API.',
      required: false,
      defaultValue: 'ray-2',
    }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    aspectRatio,
    loop: Property.Checkbox({ displayName: 'Loop Video', required: false, defaultValue: false }),
    keyframes: Property.Json({
      displayName: 'Keyframes',
      description: 'Optional keyframes object, for example {"frame0":{"type":"image","url":"https://..."}} or generation references.',
      required: false,
    }),
    resolution: Property.ShortText({ displayName: 'Resolution', description: 'Optional resolution such as 540p, 720p, 1080p, or 4k.', required: false }),
    duration: Property.ShortText({ displayName: 'Duration', description: 'Optional duration such as 5s or 9s.', required: false }),
    concepts: Property.Json({ displayName: 'Concepts', description: 'Optional concepts array from Get Concepts.', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, '/generations/video', {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'video',
        model: props.model || 'ray-2',
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        loop: props.loop,
        keyframes: props.keyframes,
        resolution: props.resolution,
        duration: props.duration,
        concepts: props.concepts,
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const generateImage = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate an image with Luma Photon, including image, style, character, and modify references.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Luma image model ID. Free text so new image model names can be used immediately.',
      required: false,
      defaultValue: 'photon-1',
    }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    aspectRatio,
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jpg',
      options: { options: [{ label: 'JPG', value: 'jpg' }, { label: 'PNG', value: 'png' }] },
    }),
    imageRef: Property.Json({ displayName: 'Image References', description: 'Optional image_ref array.', required: false }),
    styleRef: Property.Json({ displayName: 'Style References', description: 'Optional style_ref array.', required: false }),
    characterRef: Property.Json({ displayName: 'Character Reference', description: 'Optional character_ref object.', required: false }),
    modifyImageRef: Property.Json({ displayName: 'Modify Image Reference', description: 'Optional modify_image_ref object.', required: false }),
    sync: Property.Checkbox({ displayName: 'Synchronous', required: false, defaultValue: false }),
    syncTimeout: Property.Number({ displayName: 'Sync Timeout Seconds', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, '/generations/image', {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'image',
        model: props.model || 'photon-1',
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        format: props.format,
        image_ref: props.imageRef,
        style_ref: props.styleRef,
        character_ref: props.characterRef,
        modify_image_ref: props.modifyImageRef,
        sync: props.sync,
        sync_timeout: props.syncTimeout,
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const getGeneration = createAction({
  name: 'get_generation',
  displayName: 'Get Generation',
  description: 'Retrieve a Luma generation by ID, including state, assets, failure reason, and original request.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    return lumaRequest(context.auth, `/generations/${encodeURIComponent(generationId)}`)
  },
})

const listGenerations = createAction({
  name: 'list_generations',
  displayName: 'List Generations',
  description: 'List recent Luma generations with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    return lumaRequest(context.auth, '/generations', { query: { limit, offset } })
  },
})

const deleteGeneration = createAction({
  name: 'delete_generation',
  displayName: 'Delete Generation',
  description: 'Delete a Luma generation.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the generation ID.', required: true }),
  },
  async run(context) {
    const { generationId, confirmation } = context.propsValue as { generationId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${generationId}`)
    return lumaRequest(context.auth, `/generations/${encodeURIComponent(generationId)}`, { method: 'DELETE' })
  },
})

const addAudioToGeneration = createAction({
  name: 'add_audio_to_generation',
  displayName: 'Add Audio to Generation',
  description: 'Generate and attach audio for an existing Luma video generation.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    prompt: Property.LongText({ displayName: 'Audio Prompt', required: false }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, `/generations/${encodeURIComponent(props.generationId)}/audio`, {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'add_audio',
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const upscaleGeneration = createAction({
  name: 'upscale_generation',
  displayName: 'Upscale Generation',
  description: 'Upscale an existing Luma video generation.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false, defaultValue: '4k' }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, `/generations/${encodeURIComponent(props.generationId)}/upscale`, {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'upscale_video',
        resolution: props.resolution,
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const modifyVideo = createAction({
  name: 'modify_video',
  displayName: 'Modify Video',
  description: 'Modify a video with prompt-based editing and style transfer.',
  requireAuth: true,
  props: {
    model: Property.ShortText({ displayName: 'Model', required: false, defaultValue: 'ray-2' }),
    mode: Property.ShortText({ displayName: 'Mode', description: 'Luma modify mode from the current API schema.', required: true }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', description: 'Source video URL. Luma requires media URLs; no upload endpoint is documented.', required: false }),
    firstFrameUrl: Property.ShortText({ displayName: 'First Frame URL', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, '/generations/video/modify', {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'modify_video',
        media: props.mediaUrl ? { url: props.mediaUrl } : undefined,
        first_frame: props.firstFrameUrl ? { url: props.firstFrameUrl } : undefined,
        model: props.model || 'ray-2',
        mode: props.mode,
        prompt: props.prompt,
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const reframeVideo = createAction({
  name: 'reframe_video',
  displayName: 'Reframe Video',
  description: 'Reframe a video to a new aspect ratio and crop/framing configuration.',
  requireAuth: true,
  props: {
    model: Property.ShortText({ displayName: 'Model', required: false, defaultValue: 'ray-2' }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', description: 'Source video URL.', required: false }),
    firstFrameUrl: Property.ShortText({ displayName: 'First Frame URL', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    aspectRatio,
    gridPositionX: Property.Number({ displayName: 'Grid Position X', required: false }),
    gridPositionY: Property.Number({ displayName: 'Grid Position Y', required: false }),
    cropBounds: Property.Json({ displayName: 'Crop/Resize Bounds', description: 'Optional x_start, x_end, y_start, y_end, resized_width, and resized_height.', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, '/generations/video/reframe', {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'reframe_video',
        media: props.mediaUrl ? { url: props.mediaUrl } : undefined,
        first_frame: props.firstFrameUrl ? { url: props.firstFrameUrl } : undefined,
        model: props.model || 'ray-2',
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        grid_position_x: props.gridPositionX,
        grid_position_y: props.gridPositionY,
        ...jsonObject(props.cropBounds, 'Crop/Resize Bounds'),
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const reframeImage = createAction({
  name: 'reframe_image',
  displayName: 'Reframe Image',
  description: 'Reframe an image to a new aspect ratio and crop/framing configuration.',
  requireAuth: true,
  props: {
    model: Property.ShortText({ displayName: 'Model', required: false, defaultValue: 'photon-1' }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', description: 'Source image URL.', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    aspectRatio,
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jpg',
      options: { options: [{ label: 'JPG', value: 'jpg' }, { label: 'PNG', value: 'png' }] },
    }),
    gridPositionX: Property.Number({ displayName: 'Grid Position X', required: false }),
    gridPositionY: Property.Number({ displayName: 'Grid Position Y', required: false }),
    cropBounds: Property.Json({ displayName: 'Crop/Resize Bounds', description: 'Optional x_start, x_end, y_start, y_end, resized_width, and resized_height.', required: false }),
    callbackUrl,
    advancedFields,
  },
  async run(context) {
    const props = context.propsValue as any
    return lumaRequest(context.auth, '/generations/image/reframe', {
      method: 'POST',
      body: bodyWithExtra({
        generation_type: 'reframe_image',
        media: props.mediaUrl ? { url: props.mediaUrl } : undefined,
        model: props.model || 'photon-1',
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        format: props.format,
        grid_position_x: props.gridPositionX,
        grid_position_y: props.gridPositionY,
        ...jsonObject(props.cropBounds, 'Crop/Resize Bounds'),
        callback_url: props.callbackUrl,
      }, props.advancedFields),
    })
  },
})

const getConcepts = createAction({
  name: 'get_concepts',
  displayName: 'Get Concepts',
  description: 'List Luma camera/concept options for video generation.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lumaRequest(context.auth, '/generations/concepts/list')
  },
})

const getCredits = createAction({
  name: 'get_credits',
  displayName: 'Get Credits',
  description: 'Get the Luma API credit balance.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lumaRequest(context.auth, '/credits')
  },
})

const ping = createAction({
  name: 'ping',
  displayName: 'Ping',
  description: 'Check whether the Luma Dream Machine API is reachable.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lumaRequest(context.auth, '/ping')
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Luma Dream Machine API. Non-GET calls require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /dream-machine/v1, for example /generations/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return lumaRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function generationArray(value: unknown): JsonRecord[] {
  if (isRecord(value) && Array.isArray(value.generations)) return value.generations.filter(isRecord)
  return []
}

async function currentGenerationIds(auth: unknown, limit: number): Promise<string[]> {
  const result = await lumaRequest(auth, '/generations', { query: { limit } })
  return generationArray(result).map(item => String(item.id ?? '')).filter(Boolean)
}

function generationStateTrigger(name: string, displayName: string, state: 'completed' | 'failed') {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a specific Luma generation reaches ${state}, or when a recent listed generation reaches ${state}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      generationId: Property.ShortText({ displayName: 'Generation ID', description: 'Optional. If omitted, polls recent generations.', required: false }),
      limit: Property.Number({ displayName: 'Recent Generation Limit', required: false, defaultValue: 25 }),
    },
    sampleData: {
      id: '123e4567-e89b-12d3-a456-426614174000',
      state,
      assets: { video: 'https://example.com/video.mp4' },
      created_at: '2026-06-30T00:00:00Z',
    },
    async onEnable(context) {
      const { generationId, limit } = context.propsValue as { generationId?: string; limit?: number }
      if (generationId) {
        const generation = await lumaRequest<JsonRecord>(context.auth, `/generations/${encodeURIComponent(generationId)}`)
        await context.store.put(`${name}:state:${generationId}`, String(generation.state ?? ''))
        return
      }
      await context.store.put(`${name}:seen`, JSON.stringify(await currentGenerationIds(context.auth, limit ?? 25)))
    },
    async onDisable(context) {
      const { generationId } = context.propsValue as { generationId?: string }
      await context.store.delete(generationId ? `${name}:state:${generationId}` : `${name}:seen`)
    },
    async run(context) {
      const { generationId, limit } = context.propsValue as { generationId?: string; limit?: number }
      if (generationId) {
        const generation = await lumaRequest<JsonRecord>(context.auth, `/generations/${encodeURIComponent(generationId)}`)
        const previous = await context.store.get(`${name}:state:${generationId}`) as string | null
        const current = String(generation.state ?? '')
        await context.store.put(`${name}:state:${generationId}`, current)
        return current === state && previous !== state ? [generation] : []
      }

      const result = await lumaRequest(context.auth, '/generations', { query: { limit: limit ?? 25 } })
      const generations = generationArray(result)
      const seen = new Set(JSON.parse(String(await context.store.get(`${name}:seen`) ?? '[]')) as string[])
      const matching = generations.filter(item => String(item.state ?? '') === state && !seen.has(String(item.id ?? '')))
      for (const item of generations) {
        if (item.id) seen.add(String(item.id))
      }
      await context.store.put(`${name}:seen`, JSON.stringify([...seen].slice(-200)))
      return matching
    },
  })
}

const generationStatusChanged = createTrigger({
  name: 'generation_status_changed',
  displayName: 'Generation Status Changed',
  description: 'Triggers when a specific Luma generation changes state.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  sampleData: {
    id: '123e4567-e89b-12d3-a456-426614174000',
    state: 'dreaming',
    assets: { progress_video: 'https://example.com/progress.mp4' },
  },
  async onEnable(context) {
    const { generationId } = context.propsValue as { generationId: string }
    const generation = await lumaRequest<JsonRecord>(context.auth, `/generations/${encodeURIComponent(generationId)}`)
    await context.store.put(`generation_status_changed:${generationId}`, String(generation.state ?? ''))
  },
  async onDisable(context) {
    const { generationId } = context.propsValue as { generationId: string }
    await context.store.delete(`generation_status_changed:${generationId}`)
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    const generation = await lumaRequest<JsonRecord>(context.auth, `/generations/${encodeURIComponent(generationId)}`)
    const current = String(generation.state ?? '')
    const previous = await context.store.get(`generation_status_changed:${generationId}`) as string | null
    await context.store.put(`generation_status_changed:${generationId}`, current)
    return previous && previous !== current ? [generation] : []
  },
})

const generationCompleted = generationStateTrigger('generation_completed', 'Generation Completed', 'completed')
const generationFailed = generationStateTrigger('generation_failed', 'Generation Failed', 'failed')

export const lumaDreamMachine = createPiece({
  displayName: 'Luma Dream Machine',
  description: 'Generate and transform videos and images with Luma Dream Machine, Ray, and Photon.',
  logoUrl: 'https://weavz.io/integrations/luma-dream-machine.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Luma API key from your Luma account.',
    required: true,
  }),
  actions: [
    createVideoGeneration,
    generateImage,
    getGeneration,
    listGenerations,
    deleteGeneration,
    addAudioToGeneration,
    upscaleGeneration,
    modifyVideo,
    reframeVideo,
    reframeImage,
    getConcepts,
    getCredits,
    ping,
    customApiCall,
  ],
  triggers: [generationStatusChanged, generationCompleted, generationFailed],
})
