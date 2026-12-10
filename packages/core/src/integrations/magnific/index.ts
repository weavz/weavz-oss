import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const API_BASE_URL = 'https://api.magnific.com'
const DOCS_INDEX_URL = 'https://docs.magnific.com/llms.txt'
const DOCS_FULL_URL = 'https://docs.magnific.com/llms-full.txt'
const DOCS_CACHE_TTL_MS = 60 * 60 * 1000

type JsonRecord = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type DocsEndpoint = {
  method: string
  path: string
  section?: string
}

const docsCache: { index?: { text: string; timestamp: number }; full?: { text: string; timestamp: number } } = {}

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

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return undefined
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function listValue(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label)?.map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function bodyWithAdditional(base: JsonRecord, additional: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(additional, 'Additional Fields') })
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value).trim())
}

function authApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isRecord(auth)) {
    if (typeof auth.secret_text === 'string' && auth.secret_text.trim()) return auth.secret_text.trim()
    if (typeof auth.apiKey === 'string' && auth.apiKey.trim()) return auth.apiKey.trim()
    if (isRecord(auth.props)) {
      if (typeof auth.props.apiKey === 'string' && auth.props.apiKey.trim()) return auth.props.apiKey.trim()
      if (typeof auth.props.secret_text === 'string' && auth.props.secret_text.trim()) return auth.props.secret_text.trim()
    }
  }
  throw new Error('Magnific API key is required.')
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function assertMagnificPath(path: string, label = 'Path'): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/v1/')) throw new Error(`${label} must start with /v1/.`)
  if (trimmed.includes('://') || trimmed.includes('..')) throw new Error(`${label} must be a relative Magnific API path.`)
  return trimmed
}

async function magnificRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'X-Magnific-API-Key': authApiKey(auth),
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(appendQuery(assertMagnificPath(path), options.query), init)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.error ?? parsed.errors ?? parsed.message ?? parsed : text || response.statusText
    throw new Error(`Magnific API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function mediaInput(file: unknown, direct: unknown, label: string): Promise<unknown> {
  if (file !== undefined && file !== null && file !== '') {
    const resolved = await resolveFileInput(file, { defaultFilename: label })
    return `data:${resolved.mimeType};base64,${resolved.base64}`
  }
  return direct
}

async function docsText(source: 'index' | 'full'): Promise<string> {
  const now = Date.now()
  const cached = docsCache[source]
  if (cached && now - cached.timestamp < DOCS_CACHE_TTL_MS) return cached.text

  const response = await fetch(source === 'full' ? DOCS_FULL_URL : DOCS_INDEX_URL, { headers: { Accept: 'text/plain' } })
  if (!response.ok) throw new Error(`Magnific docs fetch failed (${response.status}).`)
  const text = await response.text()
  docsCache[source] = { text, timestamp: now }
  return text
}

function parseDocsEndpoints(text: string): DocsEndpoint[] {
  const endpoints: DocsEndpoint[] = []
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^#+\s+(.+)$/)
    if (heading) section = heading[1].trim()
    const endpoint = line.match(/^(get|post|put|patch|delete)\s+(\/v1\/\S+)/i)
    if (endpoint) endpoints.push({ method: endpoint[1].toUpperCase(), path: endpoint[2], section })
  }
  return endpoints
}

function taskPath(basePath: unknown, taskId: unknown): string {
  const base = assertMagnificPath(String(basePath ?? '').replace(/\/\{task-id\}$/i, ''), 'Task path')
  return `${base}/${encodeSegment(String(taskId ?? ''))}`
}

function extractItems(response: unknown, key: string): JsonRecord[] {
  if (Array.isArray(response)) return response.filter(isRecord)
  if (isRecord(response) && Array.isArray(response[key])) return response[key].filter(isRecord)
  if (isRecord(response) && Array.isArray(response.data)) return response.data.filter(isRecord)
  if (isRecord(response) && isRecord(response.data) && Array.isArray(response.data[key])) return response.data[key].filter(isRecord)
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.reference ?? item.id ?? item.task_id ?? item.identifier
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function taskStatus(response: unknown): string {
  if (!isRecord(response)) return ''
  const candidates = [response.status, response.state, response.task_status]
  if (isRecord(response.data)) candidates.push(response.data.status, response.data.state, response.data.task_status)
  if (isRecord(response.task)) candidates.push(response.task.status, response.task.state)
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return ''
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional current Magnific API fields to merge into the JSON body.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional current Magnific API query parameters.',
  required: false,
})

const webhookUrlProp = Property.ShortText({
  displayName: 'Webhook URL',
  description: 'Optional Magnific callback URL for async completion notifications.',
  required: false,
})

const externalIdProp = Property.ShortText({
  displayName: 'External ID',
  description: 'Optional customer-side correlation ID when supported by the endpoint.',
  required: false,
})

const imageUrlProp = Property.ShortText({ displayName: 'Image URL Or Base64', required: false })
const imageFileProp = Property.Json({ displayName: 'Image File', description: 'Optional inline file object, data URL, base64, or HTTP(S) URL. Overrides Image URL Or Base64 when set.', required: false })
const videoUrlProp = Property.ShortText({ displayName: 'Video URL Or Base64', required: false })
const videoFileProp = Property.Json({ displayName: 'Video File', description: 'Optional inline file object, data URL, base64, or HTTP(S) URL. Overrides Video URL Or Base64 when set.', required: false })
const audioUrlProp = Property.ShortText({ displayName: 'Audio URL Or Base64', required: false })
const audioFileProp = Property.Json({ displayName: 'Audio File', description: 'Optional inline file object, data URL, base64, or HTTP(S) URL. Overrides Audio URL Or Base64 when set.', required: false })

const discoverApiEndpoints = createAction({
  name: 'discover_api_endpoints',
  displayName: 'Discover API Endpoints',
  description: 'Fetch and filter the current Magnific docs endpoint index so agents can use newly released model endpoints without hardcoded model lists.',
  requireAuth: true,
  props: {
    source: Property.StaticDropdown({
      displayName: 'Docs Source',
      required: false,
      defaultValue: 'index',
      options: { options: [{ label: 'Index', value: 'index' }, { label: 'Full', value: 'full' }] },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: false,
      options: { options: [{ label: 'Any', value: '' }, { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    pathContains: Property.ShortText({ displayName: 'Path Contains', description: 'Filter by substring, for example image-to-video or nano-banana.', required: false }),
    sectionContains: Property.ShortText({ displayName: 'Section Contains', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const text = await docsText(props.source === 'full' ? 'full' : 'index')
    const method = typeof props.method === 'string' ? props.method : ''
    const pathContains = typeof props.pathContains === 'string' ? props.pathContains.toLowerCase() : ''
    const sectionContains = typeof props.sectionContains === 'string' ? props.sectionContains.toLowerCase() : ''
    const limit = typeof props.limit === 'number' && props.limit > 0 ? props.limit : 100
    const endpoints = parseDocsEndpoints(text).filter(endpoint => {
      if (method && endpoint.method !== method) return false
      if (pathContains && !endpoint.path.toLowerCase().includes(pathContains)) return false
      if (sectionContains && !(endpoint.section ?? '').toLowerCase().includes(sectionContains)) return false
      return true
    })
    return { source: props.source === 'full' ? DOCS_FULL_URL : DOCS_INDEX_URL, cachedForMs: DOCS_CACHE_TTL_MS, endpoints: endpoints.slice(0, limit) }
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Magnific API for current /v1 endpoints.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://api.magnific.com, starting with /v1/.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, assertMagnificPath(String(props.path ?? '')), {
      method: props.method as HttpMethod,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

const submitAiTask = createAction({
  name: 'submit_ai_task',
  displayName: 'Submit AI Task',
  description: 'Submit any current Magnific async AI task endpoint with a JSON body.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'AI Endpoint Path', description: 'POST path under /v1/ai, for example /v1/ai/text-to-image/nano-banana-pro.', required: true }),
    body: Property.Json({ displayName: 'Task Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const path = assertMagnificPath(String(props.path ?? ''), 'AI endpoint path')
    if (!path.startsWith('/v1/ai/')) throw new Error('AI endpoint path must start with /v1/ai/.')
    return magnificRequest(context.auth, path, { method: 'POST', body: jsonObject(props.body, 'Task Body') })
  },
})

const listAiTasks = createAction({
  name: 'list_ai_tasks',
  displayName: 'List AI Tasks',
  description: 'List tasks for any current Magnific AI endpoint that supports GET collection polling.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Task Collection Path', description: 'GET path under /v1/ai, for example /v1/ai/mystic or /v1/ai/music-generation.', required: true }),
    query: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const path = assertMagnificPath(String(props.path ?? ''), 'Task collection path')
    if (!path.startsWith('/v1/ai/')) throw new Error('Task collection path must start with /v1/ai/.')
    return magnificRequest(context.auth, path, { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getAiTask = createAction({
  name: 'get_ai_task',
  displayName: 'Get AI Task',
  description: 'Get the status/result for any current Magnific async AI task.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Task Collection Path', description: 'Base GET path, for example /v1/ai/mystic.', required: true }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, taskPath(props.path, props.taskId))
  },
})

const listRecentCreations = createAction({
  name: 'list_recent_creations',
  displayName: 'List Recent Creations',
  description: 'List recent creations for the user associated with the Magnific API key.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 5 }),
    toolName: Property.ShortText({ displayName: 'Tool Name', description: 'Optional filter such as text-to-image.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/creations/recent', {
      query: cleanObject({ page: props.page, per_page: props.perPage, tool_name: props.toolName }),
    })
  },
})

const listTeamMembers = createAction({
  name: 'list_team_members',
  displayName: 'List Team Members',
  description: 'List Magnific team members for analytics filtering.',
  requireAuth: true,
  props: {},
  async run(context) {
    return magnificRequest(context.auth, '/v1/analytics/team-members')
  },
})

const listTeamApiKeys = createAction({
  name: 'list_team_api_keys',
  displayName: 'List Team API Keys',
  description: 'List Magnific team API keys for analytics filtering.',
  requireAuth: true,
  props: {},
  async run(context) {
    return magnificRequest(context.auth, '/v1/analytics/team-api-keys')
  },
})

const listTeamGroups = createAction({
  name: 'list_team_groups',
  displayName: 'List Team Groups',
  description: 'List Magnific team groups for analytics filtering.',
  requireAuth: true,
  props: {},
  async run(context) {
    return magnificRequest(context.auth, '/v1/analytics/team-groups')
  },
})

const listTeamProjects = createAction({
  name: 'list_team_projects',
  displayName: 'List Team Projects',
  description: 'List Magnific team projects for analytics filtering.',
  requireAuth: true,
  props: {},
  async run(context) {
    return magnificRequest(context.auth, '/v1/analytics/team-projects')
  },
})

const queryTeamCreditUsage = createAction({
  name: 'query_team_credit_usage',
  displayName: 'Query Team Credit Usage',
  description: 'Query Magnific AI credit consumption by date, group, project, or API key.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    granularity: Property.StaticDropdown({
      displayName: 'Granularity',
      required: false,
      options: { options: [{ label: 'Day', value: 'day' }, { label: 'Week', value: 'week' }, { label: 'Month', value: 'month' }, { label: 'Year', value: 'year' }] },
    }),
    groupIds: Property.ShortText({ displayName: 'Group IDs', description: 'Comma-separated IDs.', required: false }),
    projectReferences: Property.ShortText({ displayName: 'Project References', description: 'Comma-separated UUID references.', required: false }),
    apiKeyIds: Property.ShortText({ displayName: 'API Key IDs', description: 'Comma-separated IDs.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/analytics/team-credit-usage', {
      method: 'POST',
      body: bodyWithAdditional({
        start_date: props.startDate,
        end_date: props.endDate,
        granularity: props.granularity,
        group_ids: listValue(props.groupIds, 'Group IDs'),
        project_references: listValue(props.projectReferences, 'Project References'),
        api_key_ids: listValue(props.apiKeyIds, 'API Key IDs'),
      }, props.additionalFields),
    })
  },
})

const generateMysticImage = createAction({
  name: 'generate_mystic_image',
  displayName: 'Generate Mystic Image',
  description: 'Generate an ultra-realistic image with Magnific Mystic.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', description: 'For example 1:1, 16:9, or 9:16 when supported.', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    webhookUrl: webhookUrlProp,
    externalId: externalIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/mystic', {
      method: 'POST',
      body: bodyWithAdditional({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        aspect_ratio: props.aspectRatio,
        seed: props.seed,
        webhook_url: props.webhookUrl,
        external_id: props.externalId,
      }, props.additionalFields),
    })
  },
})

const listMysticTasks = createAction({
  name: 'list_mystic_tasks',
  displayName: 'List Mystic Tasks',
  description: 'List Magnific Mystic generation tasks.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/mystic', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getMysticTask = createAction({
  name: 'get_mystic_task',
  displayName: 'Get Mystic Task',
  description: 'Get a Magnific Mystic task status/result.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/ai/mystic/${encodeSegment(props.taskId as string)}`)
  },
})

const listLoras = createAction({
  name: 'list_loras',
  displayName: 'List LoRAs',
  description: 'List Magnific LoRA resources available for Mystic generation.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/loras', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const createCharacterLora = createAction({
  name: 'create_character_lora',
  displayName: 'Create Character LoRA',
  description: 'Create a character LoRA training task for Magnific Mystic.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    images: Property.Json({ displayName: 'Images', description: 'Array of image URLs/base64 values or provider objects.', required: true }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/loras/characters', {
      method: 'POST',
      body: bodyWithAdditional({ name: props.name, images: jsonArray(props.images, 'Images'), webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const createStyleLora = createAction({
  name: 'create_style_lora',
  displayName: 'Create Style LoRA',
  description: 'Create a style LoRA training task for Magnific Mystic.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    images: Property.Json({ displayName: 'Images', description: 'Array of image URLs/base64 values or provider objects.', required: true }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/loras/styles', {
      method: 'POST',
      body: bodyWithAdditional({ name: props.name, images: jsonArray(props.images, 'Images'), webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const generateImageWithEndpoint = createAction({
  name: 'generate_image_with_endpoint',
  displayName: 'Generate Image With Endpoint',
  description: 'Generate an image with any current Magnific text-to-image endpoint such as Flux, Seedream, Nano Banana Pro, Imagen, Runway, or Hyperflux.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Text-To-Image Path', description: 'Current endpoint path, for example /v1/ai/text-to-image/nano-banana-pro.', required: true, defaultValue: '/v1/ai/text-to-image/nano-banana-pro' }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    image: imageUrlProp,
    imageFile: imageFileProp,
    webhookUrl: webhookUrlProp,
    externalId: externalIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-image-input')
    return magnificRequest(context.auth, assertMagnificPath(String(props.path ?? '')), {
      method: 'POST',
      body: bodyWithAdditional({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        image,
        webhook_url: props.webhookUrl,
        external_id: props.externalId,
      }, props.additionalFields),
    })
  },
})

const editImageWithEndpoint = createAction({
  name: 'edit_image_with_endpoint',
  displayName: 'Edit Image With Endpoint',
  description: 'Run a current Magnific image-editing endpoint such as Ideogram edit, Seedream edit, image expand, relight, style transfer, or skin enhancer.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Image Editing Path', required: true, defaultValue: '/v1/ai/ideogram-image-edit' }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    image: imageUrlProp,
    imageFile: imageFileProp,
    mask: Property.ShortText({ displayName: 'Mask URL Or Base64', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-image-edit')
    return magnificRequest(context.auth, assertMagnificPath(String(props.path ?? '')), {
      method: 'POST',
      body: bodyWithAdditional({
        prompt: props.prompt,
        image,
        mask: props.mask,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const upscaleImageCreative = createAction({
  name: 'upscale_image_creative',
  displayName: 'Upscale Image Creative',
  description: 'Use Magnific creative upscaling to enhance detail and resolution.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    scale: Property.Number({ displayName: 'Scale', required: false }),
    creativity: Property.Number({ displayName: 'Creativity', required: false }),
    resemblance: Property.Number({ displayName: 'Resemblance', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-upscale')
    return magnificRequest(context.auth, '/v1/ai/image-upscaler', {
      method: 'POST',
      body: bodyWithAdditional({
        image,
        prompt: props.prompt,
        scale: props.scale,
        creativity: props.creativity,
        resemblance: props.resemblance,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const upscaleImagePrecision = createAction({
  name: 'upscale_image_precision',
  displayName: 'Upscale Image Precision',
  description: 'Use Magnific precision upscaling for faithful image enlargement.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    scale: Property.Number({ displayName: 'Scale', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-precision-upscale')
    return magnificRequest(context.auth, '/v1/ai/image-upscaler-precision-v2', {
      method: 'POST',
      body: bodyWithAdditional({ image, scale: props.scale, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const getUpscaleTask = createAction({
  name: 'get_upscale_task',
  displayName: 'Get Upscale Task',
  description: 'Get an image upscaler task from creative or precision upscaler endpoints.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Upscaler Collection Path', required: true, defaultValue: '/v1/ai/image-upscaler' }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, taskPath(props.path, props.taskId))
  },
})

const removeBackground = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Remove or replace the background from an image.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-background-remove')
    return magnificRequest(context.auth, '/v1/ai/beta/remove-background', {
      method: 'POST',
      body: bodyWithAdditional({ image, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const classifyImage = createAction({
  name: 'classify_image',
  displayName: 'Classify Image AI Probability',
  description: 'Analyze whether an image is likely AI-generated.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-classifier')
    return magnificRequest(context.auth, '/v1/ai/classifier/image', {
      method: 'POST',
      body: bodyWithAdditional({ image }, props.additionalFields),
    })
  },
})

const imageToPrompt = createAction({
  name: 'image_to_prompt',
  displayName: 'Image To Prompt',
  description: 'Generate a text prompt from an input image.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-image-to-prompt')
    return magnificRequest(context.auth, '/v1/ai/image-to-prompt', {
      method: 'POST',
      body: bodyWithAdditional({ image, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const generateVideoWithEndpoint = createAction({
  name: 'generate_video_with_endpoint',
  displayName: 'Generate Video With Endpoint',
  description: 'Generate video with any current Magnific video endpoint such as Kling, Veo, Wan, PixVerse, Runway, LTX, MiniMax, or Seedance.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Video Endpoint Path', required: true, defaultValue: '/v1/ai/image-to-video/kling-v2-6-pro' }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    image: imageUrlProp,
    imageFile: imageFileProp,
    video: videoUrlProp,
    videoFile: videoFileProp,
    audio: audioUrlProp,
    audioFile: audioFileProp,
    webhookUrl: webhookUrlProp,
    externalId: externalIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-video-image')
    const video = await mediaInput(props.videoFile, props.video, 'magnific-video-input')
    const audio = await mediaInput(props.audioFile, props.audio, 'magnific-video-audio')
    return magnificRequest(context.auth, assertMagnificPath(String(props.path ?? '')), {
      method: 'POST',
      body: bodyWithAdditional({
        prompt: props.prompt,
        image,
        video,
        audio,
        webhook_url: props.webhookUrl,
        external_id: props.externalId,
      }, props.additionalFields),
    })
  },
})

const lipSyncVideo = createAction({
  name: 'lip_sync_video',
  displayName: 'Lip Sync Video',
  description: 'Generate lip-synced video with a current Magnific lip-sync endpoint.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Lip Sync Path', required: true, defaultValue: '/v1/ai/lip-sync/veed-fabric-1-0-fast' }),
    video: videoUrlProp,
    videoFile: videoFileProp,
    audio: audioUrlProp,
    audioFile: audioFileProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const video = await mediaInput(props.videoFile, props.video, 'magnific-lip-sync-video')
    const audio = await mediaInput(props.audioFile, props.audio, 'magnific-lip-sync-audio')
    return magnificRequest(context.auth, assertMagnificPath(String(props.path ?? '')), {
      method: 'POST',
      body: bodyWithAdditional({ video, audio, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const changeCamera = createAction({
  name: 'change_camera',
  displayName: 'Change Camera',
  description: 'Transform an image by changing camera angle, tilt, and zoom.',
  requireAuth: true,
  props: {
    image: imageUrlProp,
    imageFile: imageFileProp,
    horizontalRotation: Property.Number({ displayName: 'Horizontal Rotation', required: false }),
    verticalTilt: Property.Number({ displayName: 'Vertical Tilt', required: false }),
    zoom: Property.Number({ displayName: 'Zoom', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaInput(props.imageFile, props.image, 'magnific-change-camera')
    return magnificRequest(context.auth, '/v1/ai/image-change-camera', {
      method: 'POST',
      body: bodyWithAdditional({
        image,
        horizontal_rotation: props.horizontalRotation,
        vertical_tilt: props.verticalTilt,
        zoom: props.zoom,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const generateMusic = createAction({
  name: 'generate_music',
  displayName: 'Generate Music',
  description: 'Generate music from a text description through Magnific.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    durationSeconds: Property.Number({ displayName: 'Duration Seconds', required: false }),
    webhookUrl: webhookUrlProp,
    externalId: externalIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/music-generation', {
      method: 'POST',
      body: bodyWithAdditional({
        prompt: props.prompt,
        duration_seconds: props.durationSeconds,
        webhook_url: props.webhookUrl,
        external_id: props.externalId,
      }, props.additionalFields),
    })
  },
})

const listMusicTasks = createAction({
  name: 'list_music_tasks',
  displayName: 'List Music Tasks',
  description: 'List Magnific music generation tasks.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/music-generation', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getMusicTask = createAction({
  name: 'get_music_task',
  displayName: 'Get Music Task',
  description: 'Get a Magnific music generation task status/result.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/ai/music-generation/${encodeSegment(props.taskId as string)}`)
  },
})

const listMusicAssets = createAction({
  name: 'list_music_assets',
  displayName: 'List Music Assets',
  description: 'List generated music assets.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/music', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getMusicAsset = createAction({
  name: 'get_music_asset',
  displayName: 'Get Music Asset',
  description: 'Get a generated music asset.',
  requireAuth: true,
  props: { musicId: Property.ShortText({ displayName: 'Music ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/music/${encodeSegment(props.musicId as string)}`)
  },
})

const downloadMusicAsset = createAction({
  name: 'download_music_asset',
  displayName: 'Download Music Asset',
  description: 'Get the download response for a generated music asset.',
  requireAuth: true,
  props: { musicId: Property.ShortText({ displayName: 'Music ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/music/${encodeSegment(props.musicId as string)}/download`)
  },
})

const generateSoundEffects = createAction({
  name: 'generate_sound_effects',
  displayName: 'Generate Sound Effects',
  description: 'Generate sound effects from a text description.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    durationSeconds: Property.Number({ displayName: 'Duration Seconds', required: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/sound-effects', {
      method: 'POST',
      body: bodyWithAdditional({ prompt: props.prompt, duration_seconds: props.durationSeconds, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const listSoundEffectTasks = createAction({
  name: 'list_sound_effect_tasks',
  displayName: 'List Sound Effect Tasks',
  description: 'List Magnific sound effect generation tasks.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/ai/sound-effects', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getSoundEffectTask = createAction({
  name: 'get_sound_effect_task',
  displayName: 'Get Sound Effect Task',
  description: 'Get a sound effect generation task status/result.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/ai/sound-effects/${encodeSegment(props.taskId as string)}`)
  },
})

const listSoundEffects = createAction({
  name: 'list_sound_effects',
  displayName: 'List Sound Effects',
  description: 'List generated sound effect assets.',
  requireAuth: true,
  props: { query: additionalQueryProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/sound-effects', { query: jsonObject(props.query, 'Additional Query Params') })
  },
})

const getSoundEffect = createAction({
  name: 'get_sound_effect',
  displayName: 'Get Sound Effect',
  description: 'Get a generated sound effect asset.',
  requireAuth: true,
  props: { soundEffectId: Property.ShortText({ displayName: 'Sound Effect ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/sound-effects/${encodeSegment(props.soundEffectId as string)}`)
  },
})

const downloadSoundEffect = createAction({
  name: 'download_sound_effect',
  displayName: 'Download Sound Effect',
  description: 'Get the download response for a generated sound effect asset.',
  requireAuth: true,
  props: { soundEffectId: Property.ShortText({ displayName: 'Sound Effect ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/sound-effects/${encodeSegment(props.soundEffectId as string)}/download`)
  },
})

const isolateAudio = createAction({
  name: 'isolate_audio',
  displayName: 'Isolate Audio',
  description: 'Extract a described sound from audio or video using SAM Audio.',
  requireAuth: true,
  props: {
    description: Property.LongText({ displayName: 'Sound Description', required: true }),
    audio: audioUrlProp,
    audioFile: audioFileProp,
    video: videoUrlProp,
    videoFile: videoFileProp,
    predictSpans: Property.Checkbox({ displayName: 'Predict Spans', required: false, defaultValue: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const audio = await mediaInput(props.audioFile, props.audio, 'magnific-audio-isolation-audio')
    const video = await mediaInput(props.videoFile, props.video, 'magnific-audio-isolation-video')
    return magnificRequest(context.auth, '/v1/ai/audio-isolation', {
      method: 'POST',
      body: bodyWithAdditional({
        description: props.description,
        audio,
        video,
        predict_spans: props.predictSpans,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const searchResources = createAction({
  name: 'search_resources',
  displayName: 'Search Resources',
  description: 'Search Magnific stock images, templates, and other resources.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: false }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/resources', {
      query: cleanObject({
        query: props.query,
        page: props.page,
        per_page: props.perPage,
        resource_type: props.resourceType,
        ...jsonObject(props.additionalQuery, 'Additional Query Params'),
      }),
    })
  },
})

const getResource = createAction({
  name: 'get_resource',
  displayName: 'Get Resource',
  description: 'Get a Magnific stock resource by ID.',
  requireAuth: true,
  props: { resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/resources/${encodeSegment(props.resourceId as string)}`)
  },
})

const downloadResource = createAction({
  name: 'download_resource',
  displayName: 'Download Resource',
  description: 'Get a download response for a Magnific stock resource.',
  requireAuth: true,
  props: {
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    format: Property.ShortText({ displayName: 'Format', description: 'Optional resource format path segment.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const suffix = typeof props.format === 'string' && props.format.trim() ? `/${encodeSegment(props.format)}` : ''
    return magnificRequest(context.auth, `/v1/resources/${encodeSegment(props.resourceId as string)}/download${suffix}`)
  },
})

const listIcons = createAction({
  name: 'list_icons',
  displayName: 'List Icons',
  description: 'Search or list Magnific vector icons.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
    additionalQuery: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, '/v1/icons', {
      query: cleanObject({ query: props.query, page: props.page, per_page: props.perPage, ...jsonObject(props.additionalQuery, 'Additional Query Params') }),
    })
  },
})

const getIcon = createAction({
  name: 'get_icon',
  displayName: 'Get Icon',
  description: 'Get a Magnific icon by ID.',
  requireAuth: true,
  props: { iconId: Property.ShortText({ displayName: 'Icon ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/icons/${encodeSegment(props.iconId as string)}`)
  },
})

const downloadIcon = createAction({
  name: 'download_icon',
  displayName: 'Download Icon',
  description: 'Get a download response for a Magnific icon.',
  requireAuth: true,
  props: { iconId: Property.ShortText({ displayName: 'Icon ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/icons/${encodeSegment(props.iconId as string)}/download`)
  },
})

const generateIcon = createAction({
  name: 'generate_icon',
  displayName: 'Generate Icon',
  description: 'Generate a production icon from a text prompt.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    style: Property.ShortText({ displayName: 'Style', description: 'For example solid, outline, color, flat, or sticker.', required: false }),
    format: Property.ShortText({ displayName: 'Format', description: 'png or svg when supported.', required: false }),
    preview: Property.Checkbox({ displayName: 'Preview', required: false, defaultValue: false }),
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, props.preview === true ? '/v1/ai/text-to-icon/preview' : '/v1/ai/text-to-icon', {
      method: 'POST',
      body: bodyWithAdditional({ prompt: props.prompt, style: props.style, format: props.format, webhook_url: props.webhookUrl }, props.additionalFields),
    })
  },
})

const renderIconTask = createAction({
  name: 'render_icon_task',
  displayName: 'Render Icon Task',
  description: 'Render a generated icon task to a selected output format.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    format: Property.ShortText({ displayName: 'Format', required: true, defaultValue: 'png' }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return magnificRequest(context.auth, `/v1/ai/text-to-icon/${encodeSegment(props.taskId as string)}/render/${encodeSegment(props.format as string)}`, { method: 'POST' })
  },
})

const newRecentCreation = createTrigger({
  name: 'new_recent_creation',
  displayName: 'New Recent Creation',
  description: 'Triggers when a new Magnific creation appears for the API key user.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', description: 'Optional filter such as text-to-image.', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  sampleData: {
    reference: '4fef9987-75d0-44d1-b336-65f42f883bff',
    name: 'My awesome creation',
    tool_name: 'text-to-image',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const response = await magnificRequest(context.auth, '/v1/creations/recent', {
      query: cleanObject({ per_page: props.perPage, tool_name: props.toolName }),
    })
    await context.store.put('seenCreationIds', extractItems(response, 'data').map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenCreationIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const response = await magnificRequest(context.auth, '/v1/creations/recent', {
      query: cleanObject({ per_page: props.perPage, tool_name: props.toolName }),
    })
    const items = extractItems(response, 'data')
    const previous = new Set(((await context.store.get('seenCreationIds')) as string[] | null) ?? [])
    await context.store.put('seenCreationIds', items.map(itemId).filter(Boolean))
    return items.filter(item => {
      const id = itemId(item)
      return id && !previous.has(id)
    })
  },
})

const aiTaskCompleted = createTrigger({
  name: 'ai_task_completed',
  displayName: 'AI Task Completed',
  description: 'Triggers once when a Magnific async task reaches a terminal status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Task Collection Path', required: true, defaultValue: '/v1/ai/mystic' }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    terminalStatuses: Property.ShortText({ displayName: 'Terminal Statuses', description: 'Comma-separated statuses.', required: false, defaultValue: 'COMPLETED,FAILED,ERROR,completed,failed,error' }),
  },
  sampleData: {
    task_id: 'task_123',
    status: 'COMPLETED',
  },
  async onEnable(context) {
    await context.store.put('lastTaskStatus', '')
  },
  async onDisable(context) {
    await context.store.delete('lastTaskStatus')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const response = await magnificRequest(context.auth, taskPath(props.path, props.taskId))
    const status = taskStatus(response)
    const previous = ((await context.store.get('lastTaskStatus')) as string | null) ?? ''
    await context.store.put('lastTaskStatus', status)
    const terminals = new Set((listValue(props.terminalStatuses, 'Terminal Statuses') ?? ['COMPLETED', 'FAILED', 'ERROR']).map(value => value.toLowerCase()))
    return status && status !== previous && terminals.has(status.toLowerCase()) ? [response] : []
  },
})

export const magnific = createPiece({
  displayName: 'Magnific',
  description: 'Generate and edit images, videos, music, sound effects, icons, stock assets, and analytics with the Magnific API.',
  logoUrl: 'https://weavz.io/integrations/magnific.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'Magnific API Key',
    description: 'API key sent as the X-Magnific-API-Key header.',
    required: true,
  }),
  actions: [
    discoverApiEndpoints,
    customApiCall,
    submitAiTask,
    listAiTasks,
    getAiTask,
    listRecentCreations,
    listTeamMembers,
    listTeamApiKeys,
    listTeamGroups,
    listTeamProjects,
    queryTeamCreditUsage,
    generateMysticImage,
    listMysticTasks,
    getMysticTask,
    listLoras,
    createCharacterLora,
    createStyleLora,
    generateImageWithEndpoint,
    editImageWithEndpoint,
    upscaleImageCreative,
    upscaleImagePrecision,
    getUpscaleTask,
    removeBackground,
    classifyImage,
    imageToPrompt,
    generateVideoWithEndpoint,
    lipSyncVideo,
    changeCamera,
    generateMusic,
    listMusicTasks,
    getMusicTask,
    listMusicAssets,
    getMusicAsset,
    downloadMusicAsset,
    generateSoundEffects,
    listSoundEffectTasks,
    getSoundEffectTask,
    listSoundEffects,
    getSoundEffect,
    downloadSoundEffect,
    isolateAudio,
    searchResources,
    getResource,
    downloadResource,
    listIcons,
    getIcon,
    downloadIcon,
    generateIcon,
    renderIconTask,
  ],
  triggers: [newRecentCreation, aiTaskCompleted],
})
