import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type ViduMethod = 'GET' | 'POST' | 'PUT'

const API_BASE_URL = 'https://api.vidu.com'
const CUSTOM_API_PREFIXES = [
  '/ent/v2/text2video',
  '/ent/v2/img2video',
  '/ent/v2/reference2video',
  '/ent/v2/start-end2video',
  '/ent/v2/tasks',
  '/ent/v2/credits',
  '/tools/v2/files/uploads',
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
  return secretTextValue(auth, 'Vidu API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Vidu API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Vidu API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function urlFor(path: string, query?: JsonObject): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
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

async function viduRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: ViduMethod; query?: JsonObject; body?: JsonObject } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(urlFor(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Token ${apiKey(auth)}`,
      Accept: 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })

  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    const message = isObject(parsed) && typeof parsed.message === 'string'
      ? parsed.message
      : typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
    throw new Error(`Vidu API error (${response.status}): ${message}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function lines(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value
    .split(/\r?\n|,/)
    .map(item => item.trim())
    .filter(Boolean)
}

function arrayOrLines(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label)
    return lines(trimmed)
  }
  return jsonArray(value, label)
}

function baseGenerationBody(props: JsonObject): JsonObject {
  return {
    model: props.model,
    prompt: props.prompt,
    duration: props.duration,
    seed: props.seed,
    aspect_ratio: props.aspectRatio,
    resolution: props.resolution,
    movement_amplitude: props.movementAmplitude,
    bgm: props.bgm,
    audio: props.audio,
    audio_type: props.audioType,
    voice_id: props.voiceId,
    is_rec: props.recommendPrompt,
    payload: props.payload,
    off_peak: props.offPeak,
    callback_url: props.callbackUrl,
  }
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

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes.buffer as ArrayBuffer
}

const modelProp = (displayName: string, defaultValue: string, description: string) => Property.ShortText({
  displayName,
  description,
  required: false,
  defaultValue,
})

const promptProp = Property.LongText({
  displayName: 'Prompt',
  description: 'Text prompt for Vidu generation.',
  required: false,
})

const commonGenerationProps = {
  duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
  seed: Property.Number({ displayName: 'Seed', required: false }),
  aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '16:9' }),
  resolution: Property.ShortText({ displayName: 'Resolution', required: false, defaultValue: '720p' }),
  movementAmplitude: Property.StaticDropdown({
    displayName: 'Movement Amplitude',
    required: false,
    options: { options: [
      { label: 'Auto', value: 'auto' },
      { label: 'Small', value: 'small' },
      { label: 'Medium', value: 'medium' },
      { label: 'Large', value: 'large' },
    ] },
  }),
  bgm: Property.Checkbox({ displayName: 'Add Background Music', required: false, defaultValue: false }),
  audio: Property.Checkbox({ displayName: 'Generate Audio', required: false }),
  audioType: Property.ShortText({
    displayName: 'Audio Type',
    description: 'Optional Vidu audio_type value for models that support generated audio, for example All, Speech_only, or Sound-effect_only.',
    required: false,
  }),
  voiceId: Property.ShortText({ displayName: 'Voice ID', required: false }),
  recommendPrompt: Property.Checkbox({ displayName: 'Recommended Prompt', required: false, defaultValue: false }),
  payload: Property.LongText({ displayName: 'Payload', description: 'Transparent payload echoed by Vidu.', required: false }),
  offPeak: Property.Checkbox({ displayName: 'Off Peak', required: false, defaultValue: false }),
  callbackUrl: Property.LongText({ displayName: 'Callback URL', description: 'Optional Vidu callback URL. Signature verification requires raw headers and URL outside this parsed trigger surface.', required: false }),
  additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional extra fields from the current Vidu API schema to merge into the request.', required: false }),
}

const createTextToVideoTask = createAction({
  name: 'create_text_to_video_task',
  displayName: 'Create Text To Video Task',
  description: 'Submit a Vidu text-to-video generation task.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'viduq3-pro', 'Vidu model ID from the current Model Map. Free text because Vidu does not document a model-list API.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    style: Property.StaticDropdown({
      displayName: 'Style',
      required: false,
      options: { options: [{ label: 'General', value: 'general' }, { label: 'Anime', value: 'anime' }] },
    }),
    ...commonGenerationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return viduRequest(context.auth, '/ent/v2/text2video', {
      method: 'POST',
      body: mergeExtra({
        ...baseGenerationBody(props),
        style: props.style,
      }, props.additionalFields),
    })
  },
})

const createImageToVideoTask = createAction({
  name: 'create_image_to_video_task',
  displayName: 'Create Image To Video Task',
  description: 'Submit a Vidu image-to-video generation task from one public URL, base64 data URL, or Vidu uploaded-image URI.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'viduq3-pro', 'Vidu image-to-video model ID from the current Model Map.'),
    image: Property.LongText({ displayName: 'Image URL, Data URL, or Vidu URI', required: true }),
    prompt: promptProp,
    ...commonGenerationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return viduRequest(context.auth, '/ent/v2/img2video', {
      method: 'POST',
      body: mergeExtra({
        ...baseGenerationBody(props),
        images: [props.image],
      }, props.additionalFields),
    })
  },
})

const createReferenceToVideoTask = createAction({
  name: 'create_reference_to_video_task',
  displayName: 'Create Reference To Video Task',
  description: 'Submit a Vidu reference-to-video task using image/video references or explicit subjects JSON.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'viduq3-mix', 'Vidu reference-to-video model ID from the current Model Map.'),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    imageUrls: Property.LongText({ displayName: 'Image URLs or Data URLs', description: 'Optional image references, one per line or comma-separated.', required: false }),
    videoUrls: Property.LongText({ displayName: 'Video URLs or Data URLs', description: 'Optional video references, one per line or comma-separated.', required: false }),
    subjectsJson: Property.Json({ displayName: 'Subjects JSON', description: 'Optional subjects array for subject-reference generation. Overrides plain image/video references.', required: false }),
    autoSubjects: Property.Checkbox({ displayName: 'Auto Subjects', required: false, defaultValue: false }),
    ...commonGenerationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const subjects = jsonArray(props.subjectsJson, 'Subjects JSON')
    const images = arrayOrLines(props.imageUrls, 'Image URLs')
    const videos = arrayOrLines(props.videoUrls, 'Video URLs')
    if (!subjects && !images && !videos) throw new Error('Provide Image URLs, Video URLs, or Subjects JSON.')
    return viduRequest(context.auth, '/ent/v2/reference2video', {
      method: 'POST',
      body: mergeExtra({
        ...baseGenerationBody(props),
        subjects,
        images,
        videos,
        auto_subjects: props.autoSubjects,
      }, props.additionalFields),
    })
  },
})

const createStartEndVideoTask = createAction({
  name: 'create_start_end_video_task',
  displayName: 'Create Start End Video Task',
  description: 'Submit a Vidu start/end-frame video generation task.',
  requireAuth: true,
  props: {
    model: modelProp('Model', 'viduq3-pro', 'Vidu start/end-frame model ID from the current Model Map.'),
    startImage: Property.LongText({ displayName: 'Start Image URL, Data URL, or Vidu URI', required: true }),
    endImage: Property.LongText({ displayName: 'End Image URL, Data URL, or Vidu URI', required: true }),
    prompt: promptProp,
    ...commonGenerationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return viduRequest(context.auth, '/ent/v2/start-end2video', {
      method: 'POST',
      body: mergeExtra({
        ...baseGenerationBody(props),
        images: [props.startImage, props.endImage],
      }, props.additionalFields),
    })
  },
})

const getCreation = createAction({
  name: 'get_creation',
  displayName: 'Get Creation',
  description: 'Retrieve a Vidu task state and generated creation URLs.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return viduRequest(context.auth, `/ent/v2/tasks/${encodeURIComponent(taskId)}/creations`)
  },
})

const listTasks = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Vidu tasks with optional filters and pagination.',
  requireAuth: true,
  props: {
    createdFrom: Property.ShortText({ displayName: 'Created From', description: 'Optional ISO timestamp for created_at.from.', required: false }),
    createdTo: Property.ShortText({ displayName: 'Created To', description: 'Optional ISO timestamp for created_at.to.', required: false }),
    taskIds: Property.LongText({ displayName: 'Task IDs', description: 'Optional task IDs, one per line or comma-separated.', required: false }),
    states: Property.LongText({ displayName: 'States', description: 'Optional states such as processing, success, failed.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    additionalQuery: Property.Json({ displayName: 'Additional Query JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return viduRequest(context.auth, '/ent/v2/tasks', {
      query: clean({
        'created_at.from': props.createdFrom,
        'created_at.to': props.createdTo,
        task_ids: lines(props.taskIds),
        states: lines(props.states),
        'pager.page': props.page,
        'pager.pagesz': props.pageSize,
        'pager.page_token': props.pageToken,
        ...jsonObject(props.additionalQuery, 'Additional Query JSON'),
      }),
    })
  },
})

const cancelTask = createAction({
  name: 'cancel_task',
  displayName: 'Cancel Task',
  description: 'Cancel a Vidu generation task, primarily for eligible off-peak tasks.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCancel !== true) throw new Error('Confirm Cancel must be checked before canceling a Vidu task.')
    return viduRequest(context.auth, `/ent/v2/tasks/${encodeURIComponent(String(props.taskId))}/cancel`, {
      method: 'POST',
      body: { id: props.taskId },
    })
  },
})

const getAccountCredits = createAction({
  name: 'get_account_credits',
  displayName: 'Get Account Credits',
  description: 'Retrieve Vidu remaining credits, queue counts, and optional package detail.',
  requireAuth: true,
  props: {
    showDetail: Property.Checkbox({ displayName: 'Show Package Detail', required: false, defaultValue: false }),
  },
  async run(context) {
    const { showDetail } = context.propsValue as { showDetail?: boolean }
    return viduRequest(context.auth, '/ent/v2/credits', { query: { show_detail: showDetail } })
  },
})

const createUploadLink = createAction({
  name: 'create_upload_link',
  displayName: 'Create Upload Link',
  description: 'Create a Vidu image upload session and return the expiring PUT URL.',
  requireAuth: true,
  props: {
    scene: Property.ShortText({ displayName: 'Scene', required: false, defaultValue: 'vidu' }),
  },
  async run(context) {
    const { scene } = context.propsValue as { scene?: string }
    return viduRequest(context.auth, '/tools/v2/files/uploads', {
      method: 'POST',
      body: { scene: scene || 'vidu' },
    })
  },
})

const completeUpload = createAction({
  name: 'complete_upload',
  displayName: 'Complete Upload',
  description: 'Finish a Vidu upload session using the ETag returned by the upload PUT request.',
  requireAuth: true,
  props: {
    uploadId: Property.ShortText({ displayName: 'Upload ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { uploadId: string; etag: string }
    return viduRequest(context.auth, `/tools/v2/files/uploads/${encodeURIComponent(props.uploadId)}/finish`, {
      method: 'PUT',
      body: { etag: props.etag },
    })
  },
})

const uploadImageFile = createAction({
  name: 'upload_image_file',
  displayName: 'Upload Image File',
  description: 'Create a Vidu upload session, upload an image file to the signed PUT URL, and finish the upload.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Image File', required: true }),
    scene: Property.ShortText({ displayName: 'Scene', required: false, defaultValue: 'vidu' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: 'vidu-upload.png', defaultMimeType: 'image/png' })
    const session = await viduRequest<JsonObject>(context.auth, '/tools/v2/files/uploads', {
      method: 'POST',
      body: { scene: props.scene || 'vidu' },
    })
    const putUrl = session.put_url
    const uploadId = session.id
    if (typeof putUrl !== 'string' || typeof uploadId !== 'string') {
      throw new Error('Vidu upload session response did not include id and put_url.')
    }
    const uploadResponse = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': resolved.mimeType },
      body: base64ToArrayBuffer(resolved.base64),
    })
    if (!uploadResponse.ok) {
      throw new Error(`Vidu upload PUT failed (${uploadResponse.status}): ${await uploadResponse.text()}`)
    }
    const etag = uploadResponse.headers.get('etag') || uploadResponse.headers.get('ETag')
    if (!etag) throw new Error('Vidu upload PUT response did not include an ETag header.')
    const finished = await viduRequest(context.auth, `/tools/v2/files/uploads/${encodeURIComponent(uploadId)}/finish`, {
      method: 'PUT',
      body: { etag },
    })
    return { upload: session, etag, finished }
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Vidu API call to documented generation, task, credits, or upload paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Vidu path such as /ent/v2/tasks or /ent/v2/text2video.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!CUSTOM_API_PREFIXES.some(prefix => path === prefix || path.startsWith(prefix))) {
      throw new Error(`Vidu custom API path must start with one of: ${CUSTOM_API_PREFIXES.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase() as ViduMethod
    if (method !== 'GET' && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for POST or PUT custom API calls.')
    }
    return viduRequest(context.auth, path, {
      method,
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
    })
  },
})

function taskStateTrigger(name: string, displayName: string, targetState?: string) {
  return createTrigger({
    name,
    displayName,
    description: targetState
      ? `Triggers when a Vidu task reaches ${targetState}.`
      : 'Triggers when a Vidu task state changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    },
    sampleData: {
      state: targetState || 'processing',
      credits: 4,
      creations: [{ id: 'creation_id', url: 'https://example.com/video.mp4', cover_url: 'https://example.com/cover.jpg' }],
    },
    async onEnable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      const current = await viduRequest<JsonObject>(context.auth, `/ent/v2/tasks/${encodeURIComponent(taskId)}/creations`)
      await context.store.put(`vidu-ai:${name}:${taskId}`, String(current.state ?? ''))
    },
    async onDisable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      await context.store.delete(`vidu-ai:${name}:${taskId}`)
    },
    async run(context) {
      const { taskId } = context.propsValue as { taskId: string }
      const current = await viduRequest<JsonObject>(context.auth, `/ent/v2/tasks/${encodeURIComponent(taskId)}/creations`)
      const state = String(current.state ?? '')
      const key = `vidu-ai:${name}:${taskId}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, state)
      const matched = targetState
        ? state.toLowerCase() === targetState.toLowerCase() && previous?.toLowerCase() !== targetState.toLowerCase()
        : previous && previous !== state
      return matched ? [current] : []
    },
  })
}

const taskStateChanged = taskStateTrigger('task_state_changed', 'Task State Changed')
const taskCompleted = taskStateTrigger('task_completed', 'Task Completed', 'success')
const taskFailed = taskStateTrigger('task_failed', 'Task Failed', 'failed')

const callbackReceived = createTrigger({
  name: 'callback_received',
  displayName: 'Callback Received',
  description: 'Receive parsed Vidu callback payloads. Vidu HMAC signature verification requires raw URL and headers and is not handled by this parsed-body trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    state: 'success',
    err_code: '',
    creations: [{ id: 'creation_id', url: 'https://example.com/video.mp4', cover_url: 'https://example.com/cover.jpg' }],
  },
  async onEnable(context) {
    await context.store.put('vidu-ai:callbackUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('vidu-ai:callbackUrl')
  },
  async run(context) {
    return [webhookPayload(context)]
  },
})

export const viduAi = createPiece({
  displayName: 'Vidu AI',
  description: 'Generate Vidu AI text, image, reference, and start/end-frame videos, upload image assets, manage tasks, credits, and polling callbacks.',
  logoUrl: 'https://weavz.io/integrations/vidu-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Vidu API key used as Authorization: Token <key>.',
    required: true,
  }),
  actions: [
    createTextToVideoTask,
    createImageToVideoTask,
    createReferenceToVideoTask,
    createStartEndVideoTask,
    getCreation,
    listTasks,
    cancelTask,
    getAccountCredits,
    createUploadLink,
    completeUpload,
    uploadImageFile,
    customApiCall,
  ],
  triggers: [taskStateChanged, taskCompleted, taskFailed, callbackReceived],
})
