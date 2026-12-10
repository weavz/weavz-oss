import { legacyMinimax } from './legacy-main'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type MiniMaxMethod = 'GET' | 'POST' | 'DELETE'

const API_BASE_URL = 'https://api.minimax.io'
const CUSTOM_API_PREFIXES = [
  '/v1/video_generation',
  '/v1/query/video_generation',
  '/v1/files/',
  '/v1/image_generation',
  '/v1/music_generation',
  '/v1/music_cover/preprocess',
  '/v1/models',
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

function clean(input: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    output[key] = value
  }
  return output
}

function mergeExtra(base: JsonObject, extra: unknown, label = 'Additional Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(extra, label) })
}

function token(auth: unknown): string {
  return secretTextValue(auth, 'MiniMax API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('MiniMax API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`MiniMax API path must be relative to ${API_BASE_URL}.`)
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

async function minimaxRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: MiniMaxMethod; query?: JsonObject; body?: JsonObject; binary?: boolean } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(urlFor(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${token(auth)}`,
      Accept: options.binary ? '*/*' : 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  }).catch(() => { throw new Error('Minimax request outcome unknown; check provider before retrying.') })
  if (!response.ok) throw new Error(`Minimax request failed (${response.status}); check provider before retrying.`)

  if (options.binary) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`MiniMax API error (${response.status}): ${text || response.statusText}`)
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
    throw new Error(`MiniMax API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (isObject(parsed)) {
    const baseResp = parsed.base_resp
    if (isObject(baseResp) && baseResp.status_code !== undefined && Number(baseResp.status_code) !== 0) {
      throw new Error(`MiniMax API error: ${JSON.stringify(baseResp)}`)
    }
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

async function dataUrlFromFile(file: unknown, fallbackName: string, fallbackMimeType = 'image/png'): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename: fallbackName, defaultMimeType: fallbackMimeType })
  return `data:${resolved.mimeType};base64,${resolved.base64}`
}

async function base64FromFile(file: unknown, fallbackName: string, fallbackMimeType = 'audio/mpeg'): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename: fallbackName, defaultMimeType: fallbackMimeType })
  return resolved.base64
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

const modelProp = (displayName: string, defaultValue: string, description: string) => Property.ShortText({
  displayName,
  description,
  required: false,
  defaultValue,
})

const durationProp = Property.Number({
  displayName: 'Duration Seconds',
  description: 'Video duration in seconds. Supported values depend on model and resolution.',
  required: false,
  defaultValue: 6,
})

const resolutionProp = Property.ShortText({
  displayName: 'Resolution',
  description: 'MiniMax video resolution such as 512P, 720P, 768P, or 1080P. Kept free text for current model compatibility.',
  required: false,
  defaultValue: '1080P',
})

const promptOptimizerProp = Property.Checkbox({
  displayName: 'Prompt Optimizer',
  description: 'Let MiniMax optimize the prompt when the selected model supports it.',
  required: false,
})

const fastPretreatmentProp = Property.Checkbox({
  displayName: 'Fast Pretreatment',
  description: 'Reduce optimization time for supported Hailuo video models.',
  required: false,
})

const callbackUrlProp = Property.ShortText({
  displayName: 'Callback URL',
  description: 'Optional MiniMax callback URL. MiniMax sends challenge validation and task status updates.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current MiniMax API schema to merge into the request.',
  required: false,
})

async function videoBody(props: JsonObject, extra: JsonObject = {}): Promise<JsonObject> {
  return mergeExtra({
    model: props.model,
    prompt: props.prompt,
    prompt_optimizer: props.promptOptimizer,
    fast_pretreatment: props.fastPretreatment,
    duration: props.duration,
    resolution: props.resolution,
    callback_url: props.callbackUrl,
    ...extra,
  }, props.additionalFields)
}

const createTextToVideoTask = createAction({
  name: 'create_text_to_video_task',
  displayName: 'Create Text To Video Task',
  description: 'Create a MiniMax Hailuo text-to-video generation task.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'MiniMax-Hailuo-2.3', 'MiniMax video model ID. Free text so new Hailuo model names can be used immediately.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    promptOptimizer: promptOptimizerProp,
    fastPretreatment: fastPretreatmentProp,
    duration: durationProp,
    resolution: resolutionProp,
    callbackUrl: callbackUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return minimaxRequest(context.auth, '/v1/video_generation', {
      method: 'POST',
      body: await videoBody(context.propsValue as JsonObject),
    })
  },
})

const createImageToVideoTask = createAction({
  name: 'create_image_to_video_task',
  displayName: 'Create Image To Video Task',
  description: 'Create a MiniMax Hailuo image-to-video task from a public image URL, data URL, or file input.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'MiniMax-Hailuo-2.3', 'MiniMax image-to-video model ID. Free text so new Hailuo model names can be used immediately.'),
    firstFrameImageUrl: Property.LongText({ displayName: 'First Frame Image URL or Data URL', required: false }),
    firstFrameImageFile: Property.File({ displayName: 'First Frame Image File', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    promptOptimizer: promptOptimizerProp,
    fastPretreatment: fastPretreatmentProp,
    duration: durationProp,
    resolution: resolutionProp,
    callbackUrl: callbackUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const firstFrameImage = await dataUrlFromFile(props.firstFrameImageFile, 'minimax-first-frame.png') || props.firstFrameImageUrl
    if (!firstFrameImage) throw new Error('Provide First Frame Image URL/Data URL or First Frame Image File.')
    return minimaxRequest(context.auth, '/v1/video_generation', {
      method: 'POST',
      body: await videoBody(props, { first_frame_image: firstFrameImage }),
    })
  },
})

const createFirstLastFrameVideoTask = createAction({
  name: 'create_first_last_frame_video_task',
  displayName: 'Create First Last Frame Video Task',
  description: 'Create a MiniMax video generation task from first and last frame images.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'MiniMax-Hailuo-02', 'MiniMax first/last-frame video model ID. Kept free text for future model names.'),
    firstFrameImageUrl: Property.LongText({ displayName: 'First Frame Image URL or Data URL', required: false }),
    firstFrameImageFile: Property.File({ displayName: 'First Frame Image File', required: false }),
    lastFrameImageUrl: Property.LongText({ displayName: 'Last Frame Image URL or Data URL', required: false }),
    lastFrameImageFile: Property.File({ displayName: 'Last Frame Image File', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    promptOptimizer: promptOptimizerProp,
    duration: durationProp,
    resolution: resolutionProp,
    callbackUrl: callbackUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const firstFrameImage = await dataUrlFromFile(props.firstFrameImageFile, 'minimax-first-frame.png') || props.firstFrameImageUrl
    const lastFrameImage = await dataUrlFromFile(props.lastFrameImageFile, 'minimax-last-frame.png') || props.lastFrameImageUrl
    if (!lastFrameImage) throw new Error('Provide Last Frame Image URL/Data URL or Last Frame Image File.')
    return minimaxRequest(context.auth, '/v1/video_generation', {
      method: 'POST',
      body: await videoBody(props, {
        first_frame_image: firstFrameImage,
        last_frame_image: lastFrameImage,
        fast_pretreatment: undefined,
      }),
    })
  },
})

const createSubjectReferenceVideoTask = createAction({
  name: 'create_subject_reference_video_task',
  displayName: 'Create Subject Reference Video Task',
  description: 'Create a MiniMax subject-reference video task using a character image reference.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'S2V-01', 'MiniMax subject-reference video model ID. Kept free text for future model names.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    subjectImageUrl: Property.LongText({ displayName: 'Subject Image URL or Data URL', required: false }),
    subjectImageFile: Property.File({ displayName: 'Subject Image File', required: false }),
    subjectReference: Property.Json({
      displayName: 'Subject Reference JSON',
      description: 'Optional full MiniMax subject_reference array. Overrides the convenience subject image fields.',
      required: false,
    }),
    promptOptimizer: promptOptimizerProp,
    callbackUrl: callbackUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const subjectImage = await dataUrlFromFile(props.subjectImageFile, 'minimax-subject.png') || props.subjectImageUrl
    if (!props.subjectReference && !subjectImage) {
      throw new Error('Provide Subject Reference JSON, Subject Image URL/Data URL, or Subject Image File.')
    }
    const subjectReference = props.subjectReference || [{
      type: 'character',
      image: [subjectImage].filter(Boolean),
    }]
    return minimaxRequest(context.auth, '/v1/video_generation', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        prompt_optimizer: props.promptOptimizer,
        subject_reference: subjectReference,
        callback_url: props.callbackUrl,
      }, props.additionalFields),
    })
  },
})

const queryVideoGenerationTask = createAction({
  name: 'query_video_generation_task',
  displayName: 'Query Video Generation Task',
  description: 'Query a MiniMax video generation task status and resulting file ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return minimaxRequest(context.auth, '/v1/query/video_generation', { query: { task_id: taskId } })
  },
})

const retrieveGeneratedVideo = createAction({
  name: 'retrieve_generated_video',
  displayName: 'Retrieve Generated Video',
  description: 'Query a completed video task, retrieve the generated file metadata, and optionally download binary content as base64.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    includeContent: Property.Checkbox({ displayName: 'Include Base64 Content', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { taskId: string; includeContent?: boolean }
    const status = await minimaxRequest<JsonObject>(context.auth, '/v1/query/video_generation', { query: { task_id: props.taskId } })
    if (String(status.status ?? '').toLowerCase() !== 'success') return { status, file: null, content: null }
    const fileId = status.file_id
    if (fileId === undefined || fileId === null || fileId === '') return { status, file: null, content: null }
    const file = await minimaxRequest<JsonObject>(context.auth, '/v1/files/retrieve', { query: { file_id: fileId } })
    const content = props.includeContent
      ? await minimaxRequest(context.auth, '/v1/files/retrieve_content', { query: { file_id: fileId }, binary: true })
      : null
    return { status, file, content }
  },
})

const generateTextToImage = createAction({
  name: 'generate_text_to_image',
  displayName: 'Generate Text To Image',
  description: 'Generate images from text with the MiniMax image generation API.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'image-01', 'MiniMax image model ID. Free text so new image model names can be used immediately.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '1:1' }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    responseFormat: Property.StaticDropdown({
      displayName: 'Response Format',
      required: false,
      defaultValue: 'url',
      options: { options: [{ label: 'URL', value: 'url' }, { label: 'Base64', value: 'base64' }] },
    }),
    count: Property.Number({ displayName: 'Count', description: 'Number of images to generate. MiniMax currently documents 1 to 9.', required: false, defaultValue: 1 }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    promptOptimizer: promptOptimizerProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return minimaxRequest(context.auth, '/v1/image_generation', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        width: props.width,
        height: props.height,
        response_format: props.responseFormat || 'url',
        n: props.count,
        seed: props.seed,
        prompt_optimizer: props.promptOptimizer,
      }, props.additionalFields),
    })
  },
})

const generateImageToImage = createAction({
  name: 'generate_image_to_image',
  displayName: 'Generate Image To Image',
  description: 'Generate images from a prompt plus a character image reference.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'image-01', 'MiniMax image-to-image model ID. Free text so new image model names can be used immediately.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    subjectImageUrl: Property.LongText({ displayName: 'Subject Image URL or Data URL', required: false }),
    subjectImageFile: Property.File({ displayName: 'Subject Image File', required: false }),
    subjectReference: Property.Json({
      displayName: 'Subject Reference JSON',
      description: 'Optional full MiniMax subject_reference array. Overrides the convenience subject image fields.',
      required: false,
    }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '1:1' }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    responseFormat: Property.StaticDropdown({
      displayName: 'Response Format',
      required: false,
      defaultValue: 'url',
      options: { options: [{ label: 'URL', value: 'url' }, { label: 'Base64', value: 'base64' }] },
    }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 1 }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    promptOptimizer: promptOptimizerProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const imageFile = await dataUrlFromFile(props.subjectImageFile, 'minimax-image-reference.png')
    const subjectReference = props.subjectReference || (imageFile || props.subjectImageUrl ? [{
      type: 'character',
      image_file: imageFile || props.subjectImageUrl,
    }] : undefined)
    return minimaxRequest(context.auth, '/v1/image_generation', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        subject_reference: subjectReference,
        aspect_ratio: props.aspectRatio,
        width: props.width,
        height: props.height,
        response_format: props.responseFormat || 'url',
        n: props.count,
        seed: props.seed,
        prompt_optimizer: props.promptOptimizer,
      }, props.additionalFields),
    })
  },
})

const generateMusic = createAction({
  name: 'generate_music',
  displayName: 'Generate Music',
  description: 'Generate a song, instrumental track, or cover with MiniMax music generation.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'music-2.6', 'MiniMax music model ID. Free text so new music model names can be used immediately.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    lyrics: Property.LongText({ displayName: 'Lyrics', required: false }),
    stream: Property.Checkbox({ displayName: 'Stream', required: false, defaultValue: false }),
    outputFormat: Property.StaticDropdown({
      displayName: 'Output Format',
      required: false,
      defaultValue: 'url',
      options: { options: [{ label: 'URL', value: 'url' }, { label: 'Hex', value: 'hex' }] },
    }),
    audioUrl: Property.LongText({ displayName: 'Reference Audio URL', required: false }),
    audioFile: Property.File({ displayName: 'Reference Audio File', required: false }),
    coverFeatureId: Property.ShortText({ displayName: 'Cover Feature ID', required: false }),
    isInstrumental: Property.Checkbox({ displayName: 'Instrumental', required: false, defaultValue: false }),
    lyricsOptimizer: Property.Checkbox({ displayName: 'Lyrics Optimizer', required: false, defaultValue: false }),
    audioSetting: Property.Json({ displayName: 'Audio Setting JSON', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return minimaxRequest(context.auth, '/v1/music_generation', {
      method: 'POST',
      body: mergeExtra({
        model: props.model,
        prompt: props.prompt,
        lyrics: props.lyrics,
        stream: props.stream,
        output_format: props.outputFormat || 'url',
        audio_url: props.audioUrl,
        audio_base64: await base64FromFile(props.audioFile, 'minimax-reference-audio.mp3'),
        cover_feature_id: props.coverFeatureId,
        is_instrumental: props.isInstrumental,
        lyrics_optimizer: props.lyricsOptimizer,
        audio_setting: jsonObject(props.audioSetting, 'Audio Setting JSON'),
      }, props.additionalFields),
    })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'Fetch the current MiniMax OpenAI-compatible model list dynamically from /v1/models.',
  requireAuth: true,
  props: {},
  async run(context) {
    return minimaxRequest(context.auth, '/v1/models')
  },
})

const retrieveFile = createAction({
  name: 'retrieve_file',
  displayName: 'Retrieve File',
  description: 'Retrieve MiniMax file metadata, including generated video download URLs where available.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as { fileId: string }
    return minimaxRequest(context.auth, '/v1/files/retrieve', { query: { file_id: fileId } })
  },
})

const retrieveFileContent = createAction({
  name: 'retrieve_file_content',
  displayName: 'Retrieve File Content',
  description: 'Download MiniMax generated file content and return it as base64.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as { fileId: string }
    return minimaxRequest(context.auth, '/v1/files/retrieve_content', { query: { file_id: fileId }, binary: true })
  },
})

const listFiles = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List MiniMax managed files for supported file purposes.',
  requireAuth: true,
  props: {
    purpose: Property.ShortText({
      displayName: 'Purpose',
      description: 'MiniMax file purpose such as voice_clone, prompt_audio, or t2a_async_input.',
      required: true,
    }),
  },
  async run(context) {
    const { purpose } = context.propsValue as { purpose: string }
    return minimaxRequest(context.auth, '/v1/files/list', { query: { purpose } })
  },
})

const deleteFile = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a MiniMax managed file for a specific purpose.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    purpose: Property.ShortText({
      displayName: 'Purpose',
      description: 'MiniMax file purpose such as voice_clone, prompt_audio, t2a_async, t2a_async_input, or video_generation.',
      required: true,
    }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a MiniMax file.')
    return minimaxRequest(context.auth, '/v1/files/delete', {
      method: 'POST',
      body: { file_id: props.fileId, purpose: props.purpose },
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded MiniMax API call to documented creative generation, file, and model-list paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative MiniMax path such as /v1/video_generation, /v1/image_generation, or /v1/files/retrieve.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!CUSTOM_API_PREFIXES.some(prefix => path === prefix || path.startsWith(prefix))) {
      throw new Error(`MiniMax custom API path must start with one of: ${CUSTOM_API_PREFIXES.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase() as MiniMaxMethod
    if (method !== 'GET' && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for POST or DELETE custom API calls.')
    }
    return minimaxRequest(context.auth, path, {
      method,
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
    })
  },
})

function videoStatusTrigger(name: string, displayName: string, targetStatus?: string) {
  return createTrigger({
    name,
    displayName,
    description: targetStatus
      ? `Triggers when a MiniMax video generation task reaches ${targetStatus}.`
      : 'Triggers when a MiniMax video generation task status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
      includeFileMetadata: Property.Checkbox({ displayName: 'Include File Metadata On Success', required: false, defaultValue: true }),
    },
    sampleData: {
      task_id: '176843862716480',
      status: targetStatus || 'Processing',
      file_id: '176844028768320',
      video_width: 1920,
      video_height: 1080,
    },
    async onEnable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      const current = await minimaxRequest<JsonObject>(context.auth, '/v1/query/video_generation', { query: { task_id: taskId } })
      await context.store.put(`minimax:${name}:${taskId}`, String(current.status ?? ''))
    },
    async onDisable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      await context.store.delete(`minimax:${name}:${taskId}`)
    },
    async run(context) {
      const props = context.propsValue as { taskId: string; includeFileMetadata?: boolean }
      const current = await minimaxRequest<JsonObject>(context.auth, '/v1/query/video_generation', { query: { task_id: props.taskId } })
      const status = String(current.status ?? '')
      const key = `minimax:${name}:${props.taskId}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      const matched = targetStatus ? status.toLowerCase() === targetStatus.toLowerCase() && previous?.toLowerCase() !== targetStatus.toLowerCase() : previous && previous !== status
      if (!matched) return []
      if (props.includeFileMetadata !== false && status.toLowerCase() === 'success' && current.file_id) {
        const file = await minimaxRequest(context.auth, '/v1/files/retrieve', { query: { file_id: current.file_id } })
        return [{ ...current, file }]
      }
      return [current]
    },
  })
}

const videoTaskStatusChanged = videoStatusTrigger('video_task_status_changed', 'Video Task Status Changed')
const videoTaskCompleted = videoStatusTrigger('video_task_completed', 'Video Task Completed', 'Success')
const videoTaskFailed = videoStatusTrigger('video_task_failed', 'Video Task Failed', 'Fail')

const videoCallbackReceived = createTrigger({
  name: 'video_callback_received',
  displayName: 'Video Callback Received',
  description: 'Receive parsed MiniMax video callback payloads. MiniMax challenge echo response and signature verification are not handled by this parsed-body trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    task_id: '115334141465231360',
    status: 'success',
    file_id: '205258526306433',
    base_resp: { status_code: 0, status_msg: 'success' },
  },
  async onEnable(context) {
    await context.store.put('minimax:videoCallbackUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('minimax:videoCallbackUrl')
  },
  async run(context) {
    return [webhookPayload(context)]
  },
})

export const minimax = createPiece({
  displayName: 'MiniMax',
  description: 'Generate MiniMax Hailuo videos, images, music, retrieve files, list current models, and monitor creative generation tasks.',
  logoUrl: 'https://weavz.io/integrations/minimax.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'MiniMax API key from Account Management > API Keys.',
    required: true,
  }),
  actions: [
    legacyMinimax.getAction('generate_text')!,
    createTextToVideoTask,
    createImageToVideoTask,
    createFirstLastFrameVideoTask,
    createSubjectReferenceVideoTask,
    queryVideoGenerationTask,
    retrieveGeneratedVideo,
    generateTextToImage,
    generateImageToImage,
    generateMusic,
    listModels,
    retrieveFile,
    retrieveFileContent,
    listFiles,
    deleteFile,
    customApiCall,
  ],
  triggers: [videoTaskStatusChanged, videoTaskCompleted, videoTaskFailed],
})
