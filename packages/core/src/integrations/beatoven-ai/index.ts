import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { assertSafePublicHttpsUrl, fetchSafePublicUrl } from '../url-safety'

const BASE_URL = 'https://public-api.beatoven.ai/api/v1'

type JsonRecord = Record<string, unknown>
type BeatovenMethod = 'GET' | 'POST'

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

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function beatovenToken(auth: unknown): string {
  return secretTextValue(auth, 'Beatoven.ai API token')
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Beatoven.ai API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`Beatoven.ai API path must be relative to ${BASE_URL}.`)
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const cleanPath = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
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

async function beatovenRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: BeatovenMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${beatovenToken(auth)}`,
      Accept: 'application/json',
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body === undefined || method === 'GET' ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`Beatoven.ai API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return (response.status === 204 ? { success: true } : parsed) as T
}

function promptBody(props: JsonRecord, textKey = 'prompt'): JsonRecord {
  const text = props[textKey]
  if (text === undefined || text === null || text === '') return {}
  return cleanObject({
    text,
    edit_context: props.editContext,
    video: jsonObject(props.video, 'Video'),
    audio: jsonObject(props.audio, 'Audio'),
    ...jsonObject(props.promptOverrides, 'Prompt Overrides'),
  })
}

function composeBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    format: props.format || 'mp3',
    looping: props.looping,
    prompt: promptBody(props),
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? '').toLowerCase() : ''
}

function arrayOf(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  for (const key of ['tracks', 'results', 'data', 'items']) {
    const nested = value[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  const id = value.id ?? value.track_id
  return id === undefined || id === null || id === '' ? [] : [value]
}

function stableTrackId(value: JsonRecord): string {
  return String(value.track_id ?? value.id ?? value.project_id ?? value.title ?? JSON.stringify(value))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function filenameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header)
  const value = match?.[1] || match?.[2]
  return value ? decodeURIComponent(value) : undefined
}

function assertDownloadUrl(value: unknown): string {
  return assertSafePublicHttpsUrl(value, { label: 'Beatoven.ai asset URL' }).toString()
}

async function downloadAsset(urlInput: unknown, filename?: unknown): Promise<JsonRecord> {
  const url = assertDownloadUrl(urlInput)
  const response = await fetchSafePublicUrl(url, { label: 'Beatoven.ai asset URL' })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Beatoven.ai asset download error (${response.status}): ${text}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const mimeType = response.headers.get('content-type') || 'application/octet-stream'
  const fileName = filename ? String(filename) : filenameFromDisposition(response.headers.get('content-disposition')) || new URL(url).pathname.split('/').filter(Boolean).pop() || 'beatoven-asset'
  const base64 = bytesToBase64(bytes)
  return {
    fileName,
    mimeType,
    byteLength: bytes.byteLength,
    base64,
    dataUri: `data:${mimeType};base64,${base64}`,
  }
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Beatoven.ai public API schema.',
  required: false,
})

const promptOverridesProp = Property.Json({
  displayName: 'Prompt Overrides',
  description: 'Optional extra prompt fields from the current Beatoven.ai Prompt schema.',
  required: false,
})

const formatProp = Property.StaticDropdown({
  displayName: 'Format',
  required: false,
  defaultValue: 'mp3',
  options: {
    options: [
      { label: 'MP3', value: 'mp3' },
      { label: 'WAV', value: 'wav' },
      { label: 'AAC', value: 'aac' },
    ],
  },
})

const promptProps = {
  prompt: Property.LongText({ displayName: 'Prompt', required: true }),
  editContext: Property.LongText({ displayName: 'Edit Context', required: false }),
  video: Property.Json({ displayName: 'Video Context', required: false }),
  audio: Property.Json({ displayName: 'Audio Context', description: 'Optional AudioFile object with path, tempo, and instrument_role.', required: false }),
  promptOverrides: promptOverridesProp,
}

const listTracks = createAction({
  name: 'list_tracks',
  displayName: 'List Tracks',
  description: 'List tracks for the authenticated Beatoven.ai user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return beatovenRequest(context.auth, '/tracks')
  },
})

const createTrack = createAction({
  name: 'create_track',
  displayName: 'Create Track',
  description: 'Create a Beatoven.ai track draft from a prompt.',
  requireAuth: true,
  props: {
    ...promptProps,
    version: Property.Number({ displayName: 'Version', required: false }),
    totalOptions: Property.Number({ displayName: 'Total Options', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    trackId: Property.ShortText({ displayName: 'Track ID', required: false }),
    externalApi: Property.Checkbox({ displayName: 'External API', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, '/tracks', {
      method: 'POST',
      body: cleanObject({
        prompt: promptBody(props),
        version: props.version,
        total_options: props.totalOptions,
        project_id: props.projectId,
        track_id: props.trackId,
        external_api: props.externalApi,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getTrack = createAction({
  name: 'get_track',
  displayName: 'Get Track',
  description: 'Get a Beatoven.ai track by ID and optional version.',
  requireAuth: true,
  props: {
    trackId: Property.ShortText({ displayName: 'Track ID', required: true }),
    version: Property.Number({ displayName: 'Version', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, `/tracks/${encodeURIComponent(String(props.trackId))}`, {
      query: cleanObject({ version: props.version }),
    })
  },
})

const composeTrack = createAction({
  name: 'compose_track',
  displayName: 'Compose Track',
  description: 'Create and compose a Beatoven.ai track asynchronously from a prompt.',
  requireAuth: true,
  props: {
    ...promptProps,
    format: formatProp,
    looping: Property.Checkbox({ displayName: 'Looping', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return beatovenRequest(context.auth, '/tracks/compose', {
      method: 'POST',
      body: composeBody(context.propsValue as JsonRecord),
    })
  },
})

const composeExistingTrack = createAction({
  name: 'compose_existing_track',
  displayName: 'Compose Existing Track',
  description: 'Compose a specific Beatoven.ai track ID asynchronously.',
  requireAuth: true,
  props: {
    trackId: Property.ShortText({ displayName: 'Track ID', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    editContext: Property.LongText({ displayName: 'Edit Context', required: false }),
    video: Property.Json({ displayName: 'Video Context', required: false }),
    audio: Property.Json({ displayName: 'Audio Context', required: false }),
    promptOverrides: promptOverridesProp,
    format: formatProp,
    looping: Property.Checkbox({ displayName: 'Looping', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, `/tracks/compose/${encodeURIComponent(String(props.trackId))}`, {
      method: 'POST',
      body: composeBody(props),
    })
  },
})

const editTrack = createAction({
  name: 'edit_track',
  displayName: 'Edit Track',
  description: 'Edit a Beatoven.ai track version using an edit prompt.',
  requireAuth: true,
  props: {
    trackId: Property.ShortText({ displayName: 'Track ID', required: true }),
    version: Property.Number({ displayName: 'Version', required: true, defaultValue: 1 }),
    editPrompt: Property.LongText({ displayName: 'Edit Prompt', required: true }),
    editContext: Property.LongText({ displayName: 'Edit Context', required: false }),
    video: Property.Json({ displayName: 'Video Context', required: false }),
    audio: Property.Json({ displayName: 'Audio Context', required: false }),
    promptOverrides: promptOverridesProp,
    format: formatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, `/tracks/edit/${encodeURIComponent(String(props.trackId))}`, {
      method: 'POST',
      body: cleanObject({
        track_id: props.trackId,
        version: props.version,
        edit_prompt: promptBody(props, 'editPrompt'),
        format: props.format || 'mp3',
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getTaskStatus = createAction({
  name: 'get_task_status',
  displayName: 'Get Task Status',
  description: 'Get the status and result metadata for a Beatoven.ai composition task.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`)
  },
})

const searchTracks = createAction({
  name: 'search_tracks',
  displayName: 'Search Tracks',
  description: 'Search Beatoven.ai track/music options using text, filters, and contextual business preferences.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    source: Property.ShortText({ displayName: 'Source', required: false, defaultValue: 'radiowalla' }),
    filterExpr: Property.LongText({ displayName: 'Filter Expression', required: false }),
    topK: Property.Number({ displayName: 'Top K', required: false, defaultValue: 5 }),
    extraContext: Property.Json({ displayName: 'Extra Context', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, '/search', {
      method: 'POST',
      body: cleanObject({
        source: props.source || 'radiowalla',
        query: props.query,
        filter_expr: props.filterExpr,
        top_k: props.topK,
        extra_context: jsonObject(props.extraContext, 'Extra Context'),
      }),
    })
  },
})

const getUser = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get Beatoven.ai user details for the current API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return beatovenRequest(context.auth, '/users/me')
  },
})

const getUsage = createAction({
  name: 'get_usage',
  displayName: 'Get Usage',
  description: 'Get Beatoven.ai API usage for the current user.',
  requireAuth: true,
  props: {
    grain: Property.ShortText({ displayName: 'Grain', description: 'Optional usage grain such as day.', required: false, defaultValue: 'day' }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return beatovenRequest(context.auth, '/users/usage', { query: cleanObject({ grain: props.grain }) })
  },
})

const addApiCredits = createAction({
  name: 'add_api_credits',
  displayName: 'Add API Credits',
  description: 'Admin-only Beatoven.ai endpoint to add API calls to a user. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    emailId: Property.ShortText({ displayName: 'Email ID', required: true }),
    extraApiCalls: Property.Number({ displayName: 'Extra API Calls', required: true }),
    purchaseMetadata: Property.Json({ displayName: 'Purchase Metadata', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type add credits to confirm.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmation, 'add credits')
    return beatovenRequest(context.auth, '/users/add_credits', {
      method: 'POST',
      body: cleanObject({
        email_id: props.emailId,
        extra_api_calls: props.extraApiCalls,
        purchase_metadata: jsonObject(props.purchaseMetadata, 'Purchase Metadata'),
      }),
    })
  },
})

const refreshApiKey = createAction({
  name: 'refresh_api_key',
  displayName: 'Refresh API Key',
  description: 'Refresh the Beatoven.ai API key. Requires explicit confirmation because it may invalidate the current token.',
  requireAuth: true,
  props: {
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type refresh api key to confirm.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmation, 'refresh api key')
    return beatovenRequest(context.auth, '/users/refresh_api_key', { method: 'POST' })
  },
})

const downloadAssetAction = createAction({
  name: 'download_asset',
  displayName: 'Download Asset',
  description: 'Download a Beatoven.ai composed track or stem URL and return base64 content.',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Asset URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return downloadAsset(props.url, props.filename)
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Beatoven.ai public API endpoint with the configured bearer token.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /tracks or /tasks/{task_id}.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    queryParams: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as BeatovenMethod
    return beatovenRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.queryParams, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

const taskStatusChanged = createTrigger({
  name: 'task_status_changed',
  displayName: 'Task Status Changed',
  description: 'Triggers when a selected Beatoven.ai task changes status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  sampleData: {
    task_id: 'ccb84650-7b4a-4d00-9f80-8a6427ca21aa_1',
    previousStatus: 'running',
    status: 'composed',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const task = await beatovenRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`)
    await context.store.put('lastStatus', statusOf(task))
  },
  async onDisable(context) {
    await context.store.delete('lastStatus')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const previousStatus = ((await context.store.get('lastStatus')) as string | null) ?? ''
    const task = await beatovenRequest<JsonRecord>(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`)
    const currentStatus = statusOf(task)
    await context.store.put('lastStatus', currentStatus)
    if (!currentStatus || currentStatus === previousStatus) return []
    return [{ ...task, previousStatus }]
  },
})

function terminalTaskTrigger(name: string, displayName: string, description: string, statuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    },
    sampleData: {
      task_id: 'ccb84650-7b4a-4d00-9f80-8a6427ca21aa_1',
      status: statuses[0],
    },
    async onEnable(context) {
      await context.store.put('delivered', false)
    },
    async onDisable(context) {
      await context.store.delete('delivered')
    },
    async run(context) {
      const delivered = Boolean(await context.store.get('delivered'))
      if (delivered) return []
      const props = context.propsValue as JsonRecord
      const task = await beatovenRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`)
      if (!statuses.includes(statusOf(task))) return []
      await context.store.put('delivered', true)
      return [task]
    },
  })
}

const newTrack = createTrigger({
  name: 'new_track',
  displayName: 'New Track',
  description: 'Triggers when a new Beatoven.ai track appears in the authenticated user track list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    track_id: 'ccb84650-7b4a-4d00-9f80-8a6427ca21aa',
    title: 'Peaceful lo-fi chill hop',
  },
  async onEnable(context) {
    const tracks = arrayOf(await beatovenRequest(context.auth, '/tracks'))
    await context.store.put('seenTrackIds', tracks.map(stableTrackId))
  },
  async onDisable(context) {
    await context.store.delete('seenTrackIds')
  },
  async run(context) {
    const tracks = arrayOf(await beatovenRequest(context.auth, '/tracks'))
    const previous = new Set(((await context.store.get('seenTrackIds')) as string[] | null) ?? [])
    const current = tracks.map(stableTrackId)
    await context.store.put('seenTrackIds', current)
    return tracks.filter(track => !previous.has(stableTrackId(track)))
  },
})

export const beatovenAi = createPiece({
  displayName: 'Beatoven.ai',
  description: 'Compose, edit, search, monitor, and download Beatoven.ai AI music tracks and stems.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/beatoven-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Beatoven.ai API token. Sent as Authorization: Bearer <token>.',
    required: true,
    validate: async ({ auth }) => {
      try {
        await beatovenRequest(auth, '/users/me')
        return { valid: true }
      } catch (error) {
        return {
          valid: false,
          error: error instanceof Error ? error.message : 'Invalid Beatoven.ai API token.',
        }
      }
    },
  }),
  actions: [
    listTracks,
    createTrack,
    getTrack,
    composeTrack,
    composeExistingTrack,
    editTrack,
    getTaskStatus,
    searchTracks,
    getUser,
    getUsage,
    addApiCredits,
    refreshApiKey,
    downloadAssetAction,
    customApiCall,
  ],
  triggers: [
    taskStatusChanged,
    terminalTaskTrigger('task_composed', 'Task Composed', 'Triggers once when a Beatoven.ai task reaches composed status.', ['composed']),
    terminalTaskTrigger('task_failed', 'Task Failed', 'Triggers once when a Beatoven.ai task fails or errors.', ['failed', 'error']),
    newTrack,
  ],
})
