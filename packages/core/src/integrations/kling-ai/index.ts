import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>
type KlingMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api-singapore.klingai.com'
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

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

function klingToken(auth: unknown): string {
  return secretTextValue(auth, 'Kling AI API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Kling API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Kling API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return url
}

async function klingRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: KlingMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${klingToken(auth)}`,
      Accept: 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Kling AI API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (isRecord(parsed) && (parsed.code || parsed.error) && parsed.code !== 0 && parsed.code !== '0') {
    throw new Error(`Kling AI API error: ${JSON.stringify(parsed)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function mergeExtra(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Additional Fields') })
}

function requireMutationConfirmation(value: unknown): void {
  if (value !== true) throw new Error('Confirm Mutation must be checked for non-GET Kling API calls.')
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Kling API fields to merge into the request body.',
  required: false,
})

const callbackUrlProp = Property.ShortText({
  displayName: 'Callback URL',
  description: 'Optional callback URL. Verify and authorize incoming callbacks in your own receiver.',
  required: false,
})

const externalTaskIdProp = Property.ShortText({
  displayName: 'External Task ID',
  description: 'Optional customer task ID for reconciliation.',
  required: false,
})

const modelPathProp = Property.ShortText({
  displayName: 'Model Path',
  description: 'Kling API model path. Defaults use current Kling 3.0 Turbo endpoints; update freely as Kling releases new paths.',
  required: false,
})

const textToVideoAction = createAction({
  name: 'create_text_to_video',
  displayName: 'Create Text To Video',
  description: 'Create a Kling text-to-video task on the current Kling video API.',
  requireAuth: true,
  props: {
    modelPath: modelPathProp,
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    watermarkEnabled: Property.Checkbox({ displayName: 'Watermark Enabled', required: false }),
    callbackUrl: callbackUrlProp,
    externalTaskId: externalTaskIdProp,
    settings: Property.Json({ displayName: 'Settings JSON', required: false }),
    options: Property.Json({ displayName: 'Options JSON', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, String(props.modelPath || '/text-to-video/kling-3.0-turbo'), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        settings: cleanObject({
          resolution: props.resolution,
          aspect_ratio: props.aspectRatio,
          duration: props.duration,
          ...jsonObject(props.settings, 'Settings JSON'),
        }),
        options: cleanObject({
          callback_url: props.callbackUrl,
          external_task_id: props.externalTaskId,
          watermark_info: props.watermarkEnabled === undefined ? undefined : { enabled: props.watermarkEnabled },
          ...jsonObject(props.options, 'Options JSON'),
        }),
      }, props.additionalFields),
    })
  },
})

const imageToVideoAction = createAction({
  name: 'create_image_to_video',
  displayName: 'Create Image To Video',
  description: 'Create a Kling image-to-video task from a first-frame image URL and prompt.',
  requireAuth: true,
  props: {
    modelPath: modelPathProp,
    firstFrameUrl: Property.LongText({ displayName: 'First Frame URL', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    contents: Property.Json({ displayName: 'Contents JSON', description: 'Optional official contents array/object. Overrides first frame and prompt convenience fields when provided.', required: false }),
    callbackUrl: callbackUrlProp,
    externalTaskId: externalTaskIdProp,
    settings: Property.Json({ displayName: 'Settings JSON', required: false }),
    options: Property.Json({ displayName: 'Options JSON', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const contents = props.contents || [
      props.firstFrameUrl ? { type: 'image', role: 'first_frame', url: props.firstFrameUrl } : undefined,
      props.prompt ? { type: 'text', text: props.prompt } : undefined,
    ].filter(Boolean)
    return klingRequest(context.auth, String(props.modelPath || '/image-to-video/kling-3.0-turbo'), {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        contents,
        settings: cleanObject({
          resolution: props.resolution,
          aspect_ratio: props.aspectRatio,
          duration: props.duration,
          ...jsonObject(props.settings, 'Settings JSON'),
        }),
        options: cleanObject({
          callback_url: props.callbackUrl,
          external_task_id: props.externalTaskId,
          ...jsonObject(props.options, 'Options JSON'),
        }),
      }, props.additionalFields),
    })
  },
})

const createCustomTaskAction = createAction({
  name: 'create_custom_task',
  displayName: 'Create Custom Task',
  description: 'Submit a JSON body to any current Kling task creation path.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'For example /text-to-video/kling-3.0-turbo or a newer Kling task path.', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, String(props.path), { method: 'POST', body: jsonObject(props.body, 'Body') })
  },
})

const getTasksAction = createAction({
  name: 'get_tasks',
  displayName: 'Get Tasks',
  description: 'Get Kling tasks by task IDs or external task IDs.',
  requireAuth: true,
  props: {
    taskIds: Property.ShortText({ displayName: 'Task IDs', description: 'Comma-separated task IDs.', required: false }),
    externalTaskIds: Property.ShortText({ displayName: 'External Task IDs', description: 'Comma-separated external task IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, '/tasks', {
      query: cleanObject({
        task_ids: props.taskIds,
        external_task_ids: props.externalTaskIds,
      }),
    })
  },
})

const searchTasksAction = createAction({
  name: 'search_tasks',
  displayName: 'Search Tasks',
  description: 'Query Kling tasks with cursor, status, or provider-supported filters.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Search Body', description: 'Official Kling task query body.', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return klingRequest(context.auth, '/tasks', { method: 'POST', body: jsonObject(body, 'Search Body') })
  },
})

const avatarImageToVideoAction = createAction({
  name: 'create_avatar_image_video',
  displayName: 'Create Avatar Image Video',
  description: 'Create a Kling avatar image-to-video task.',
  requireAuth: true,
  props: {
    imageUrl: Property.LongText({ displayName: 'Image URL', required: false }),
    audioUrl: Property.LongText({ displayName: 'Audio URL', required: false }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: false }),
    callbackUrl: callbackUrlProp,
    externalTaskId: externalTaskIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, '/v1/videos/avatar/image2video', {
      method: 'POST',
      body: mergeExtra({
        image_url: props.imageUrl,
        audio_url: props.audioUrl,
        text: props.text,
        voice_id: props.voiceId,
        callback_url: props.callbackUrl,
        external_task_id: props.externalTaskId,
      }, props.additionalFields),
    })
  },
})

const textToAudioAction = createAction({
  name: 'create_text_to_audio',
  displayName: 'Create Text To Audio',
  description: 'Create a Kling text-to-audio task.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: false }),
    model: Property.ShortText({ displayName: 'Model', required: false }),
    callbackUrl: callbackUrlProp,
    externalTaskId: externalTaskIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, '/v1/audio/text-to-audio', {
      method: 'POST',
      body: mergeExtra({
        text: props.text,
        voice_id: props.voiceId,
        model: props.model,
        callback_url: props.callbackUrl,
        external_task_id: props.externalTaskId,
      }, props.additionalFields),
    })
  },
})

const getAccountCostsAction = createAction({
  name: 'get_account_costs',
  displayName: 'Get Account Costs',
  description: 'Get Kling account cost and usage information.',
  requireAuth: true,
  props: {
    startTime: Property.ShortText({ displayName: 'Start Time', required: false }),
    endTime: Property.ShortText({ displayName: 'End Time', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return klingRequest(context.auth, '/account/costs', {
      query: cleanObject({
        start_time: props.startTime,
        end_time: props.endTime,
        page: props.page,
        page_size: props.pageSize,
      }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Kling API endpoint. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as KlingMethod
    if (MUTATION_METHODS.has(method)) requireMutationConfirmation(props.confirmMutation)
    return klingRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function extractTasks(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  if (Array.isArray(value.tasks)) return value.tasks.filter(isRecord)
  if (Array.isArray(value.data)) return value.data.filter(isRecord)
  if (isRecord(value.data) && Array.isArray(value.data.tasks)) return value.data.tasks.filter(isRecord)
  if (isRecord(value.data) && Array.isArray(value.data.items)) return value.data.items.filter(isRecord)
  return []
}

function fingerprint(value: unknown): string {
  return JSON.stringify(value)
}

const taskStatusChangedTrigger = createTrigger({
  name: 'task_status_changed',
  displayName: 'Task Status Changed',
  description: 'Triggers when a Kling task payload changes for selected task IDs or external task IDs.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskIds: Property.ShortText({ displayName: 'Task IDs', description: 'Comma-separated task IDs.', required: false }),
    externalTaskIds: Property.ShortText({ displayName: 'External Task IDs', description: 'Comma-separated external task IDs.', required: false }),
  },
  sampleData: {
    task_id: 'task-id',
    status: 'succeed',
    external_task_id: 'customer-id',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const result = await klingRequest(context.auth, '/tasks', {
      query: cleanObject({ task_ids: props.taskIds, external_task_ids: props.externalTaskIds }),
    })
    await context.store.put(`kling:tasks:${props.taskIds || props.externalTaskIds}`, fingerprint(result))
  },
  async onDisable(context) {
    const props = context.propsValue as JsonRecord
    await context.store.delete(`kling:tasks:${props.taskIds || props.externalTaskIds}`)
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await klingRequest(context.auth, '/tasks', {
      query: cleanObject({ task_ids: props.taskIds, external_task_ids: props.externalTaskIds }),
    })
    const key = `kling:tasks:${props.taskIds || props.externalTaskIds}`
    const current = fingerprint(result)
    const previous = await context.store.get<string>(key)
    await context.store.put(key, current)
    return previous && previous !== current ? extractTasks(result) : []
  },
})

export const klingAi = createPiece({
  displayName: 'Kling AI',
  description: 'Create and monitor Kling video, avatar, audio, and task workflows through the current Open Platform API.',
  logoUrl: 'https://weavz.io/integrations/kling-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Kling API key sent as a Bearer token. The default base URL is the Singapore Open Platform API.',
    required: true,
  }),
  actions: [
    textToVideoAction,
    imageToVideoAction,
    createCustomTaskAction,
    getTasksAction,
    searchTasksAction,
    avatarImageToVideoAction,
    textToAudioAction,
    getAccountCostsAction,
    customApiCallAction,
  ],
  triggers: [taskStatusChangedTrigger],
})
