import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>
// The pieces framework uses a broad property-map type internally, and local integrations commonly rely on inference.
type PropertyMap = Record<string, any>

const API_BASE_URL = 'https://api.jasper.ai'
const MUTATION_METHODS = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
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

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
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

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Jasper API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Jasper API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (!normalized.startsWith('/v1/') && !normalized.startsWith('/beta/')) {
    throw new Error('Jasper API path must start with /v1/ or /beta/.')
  }
  if (normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Jasper API path must be a relative path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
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

function jasperApiKey(auth: unknown): string {
  return secretTextValue(auth, 'Jasper API key')
}

function responseError(prefix: string, status: number, parsed: unknown, fallback: string): Error {
  const detail = isRecord(parsed) ? parsed.error ?? parsed.errors ?? parsed.message ?? parsed : parsed ?? fallback
  return new Error(`${prefix} (${status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}

async function appendFile(form: FormData, field: string, file: unknown, defaultFilename: string): Promise<void> {
  if (file === undefined || file === null || file === '') return
  const resolved = await resolveFileInput(file, { defaultFilename })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename || defaultFilename)
}

function appendFormValue(form: FormData, field: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return
  if (Array.isArray(value)) {
    for (const item of value) appendFormValue(form, field, item)
    return
  }
  if (isRecord(value)) {
    form.append(field, JSON.stringify(value))
    return
  }
  form.append(field, String(value))
}

function appendFormFields(form: FormData, fields: JsonRecord): void {
  for (const [field, value] of Object.entries(fields)) appendFormValue(form, field, value)
}

async function appendDynamicFileFields(form: FormData, fileFields: unknown, label = 'File Fields'): Promise<void> {
  const fields = jsonObject(fileFields, label)
  for (const [field, value] of Object.entries(fields)) {
    if (Array.isArray(value)) {
      for (const [index, file] of value.entries()) await appendFile(form, field, file, `${field}-${index}`)
      continue
    }
    await appendFile(form, field, value, field)
  }
}

async function multipartForm(fields: JsonRecord, files: Array<{ field: string; file: unknown; defaultFilename: string }> = []): Promise<FormData> {
  const form = new FormData()
  appendFormFields(form, cleanObject(fields))
  for (const file of files) await appendFile(form, file.field, file.file, file.defaultFilename)
  return form
}

async function jasperRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: JsonRecord | FormData; accept?: string } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const headers: Record<string, string> = {
    'X-API-Key': jasperApiKey(auth),
    Accept: options.accept || 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    if (isFormData) {
      init.body = options.body as FormData
    } else {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(options.body)
    }
  }

  const response = await fetch(requestUrl(path, options.query), init)
  const contentType = response.headers.get('content-type') || 'application/octet-stream'

  if (contentType.includes('application/json')) {
    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok) throw responseError('Jasper API error', response.status, parsed, response.statusText)
    if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
    return parsed as T
  }

  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) {
    const text = new TextDecoder().decode(bytes)
    throw responseError('Jasper API error', response.status, parseJson(text), response.statusText)
  }
  const base64 = bytesToBase64(bytes)
  return cleanObject({
    contentType,
    sizeBytes: bytes.byteLength,
    base64,
    dataUrl: `data:${contentType};base64,${base64}`,
  }) as T
}

function extractItems(response: unknown): JsonRecord[] {
  if (Array.isArray(response)) return response.filter(isRecord)
  if (!isRecord(response)) return []
  const candidateKeys = ['data', 'items', 'results', 'documents', 'knowledge', 'tones', 'tasks', 'projects', 'templates', 'users', 'audiences', 'styles']
  for (const key of candidateKeys) {
    const value = response[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.items)) return value.items.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.results)) return value.results.filter(isRecord)
  }
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const candidate = item.id ?? item._id ?? item.uuid ?? item.externalId ?? item.documentId ?? item.knowledgeId ?? item.toneId ?? item.taskId ?? item.projectId ?? item.templateId
  return typeof candidate === 'string' || typeof candidate === 'number' ? String(candidate) : undefined
}

function requireBooleanConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional current Jasper API fields to merge into the request body.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional current Jasper API query parameters.',
  required: false,
})

const bodyProp = Property.Json({
  displayName: 'Body',
  description: 'Raw JSON body. When supplied on create/update/run actions, it is merged with the named fields.',
  required: false,
})

const queryProp = Property.Json({ displayName: 'Query Params', required: false })
const pageProp = Property.Number({ displayName: 'Page', required: false })
const limitProp = Property.Number({ displayName: 'Limit', required: false })
const idProp = (displayName: string) => Property.ShortText({ displayName, required: true })
const optionalJsonProp = (displayName: string, description?: string) => Property.Json({ displayName, description, required: false })

const acceptImageProp = Property.StaticDropdown({
  displayName: 'Accept',
  required: false,
  defaultValue: 'image/png',
  options: {
    options: [
      { label: 'PNG', value: 'image/png' },
      { label: 'JPEG', value: 'image/jpeg' },
      { label: 'WebP', value: 'image/webp' },
    ],
  },
})

const imageFileProp = Property.File({
  displayName: 'Image File',
  description: 'Image file, data URL, base64 payload, inline file object, or HTTP(S) download URL.',
  required: true,
})

const workspaceIdProp = Property.ShortText({
  displayName: 'Workspace ID',
  description: 'Optional Jasper workspace ID when the endpoint supports workspace scoping.',
  required: false,
})

function collectionQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    page: props.page,
    limit: props.limit,
    size: props.size,
    skip: props.skip,
    sort: props.sort,
    q: props.q,
    searchTerm: props.searchTerm,
    userId: props.userId,
    name: props.name,
    status: props.status,
    statuses: props.statuses,
    createdAtFrom: props.createdAtFrom,
    createdAtTo: props.createdAtTo,
    includeContextItems: props.includeContextItems,
    includeCategories: props.includeCategories,
    scope: props.scope,
    access: props.access,
    ...jsonObject(props.query, 'Query Params'),
    ...jsonObject(props.additionalQuery, 'Additional Query Params'),
  })
}

function createListAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: PropertyMap
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      page: pageProp,
      limit: limitProp,
      query: queryProp,
      ...config.props,
    },
    async run(context) {
      return jasperRequest(context.auth, config.path, { query: collectionQuery(context.propsValue as JsonRecord) })
    },
  })
}

function createGetAction(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  idName: string
  idLabel: string
  props?: PropertyMap
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idName]: idProp(config.idLabel),
      query: queryProp,
      ...config.props,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return jasperRequest(context.auth, config.path(props), { query: jsonObject(props.query, 'Query Params') })
    },
  })
}

function createJsonAction(config: {
  name: string
  displayName: string
  description: string
  method: HttpMethod
  path: (props: JsonRecord) => string
  props: PropertyMap
  body: (props: JsonRecord) => JsonRecord
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props,
    async run(context) {
      const props = context.propsValue as JsonRecord
      return jasperRequest(context.auth, config.path(props), {
        method: config.method,
        body: cleanObject({
          ...config.body(props),
          ...jsonObject(props.body, 'Body'),
          ...jsonObject(props.additionalFields, 'Additional Fields'),
        }),
      })
    },
  })
}

function createDeleteAction(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  idName: string
  idLabel: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idName]: idProp(config.idLabel),
      confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      requireBooleanConfirmation(props.confirmDelete, `Confirm Delete must be checked before deleting this Jasper ${config.idLabel.toLowerCase()}.`)
      return jasperRequest(context.auth, config.path(props), { method: 'DELETE' })
    },
  })
}

const runCommand = createAction({
  name: 'run_command',
  displayName: 'Run Command',
  description: 'Generate Jasper content with the Commands API, including optional retrieval and web-search options.',
  requireAuth: true,
  props: {
    command: Property.LongText({ displayName: 'Command', description: 'Instruction to Jasper. Merged into inputs.command.', required: true }),
    context: Property.LongText({ displayName: 'Context', description: 'Optional content or brand context. Merged into inputs.context.', required: false }),
    inputs: Property.Json({ displayName: 'Inputs', description: 'Additional command inputs object.', required: false }),
    options: optionalJsonProp('Options', 'Optional Jasper command options such as webSearch or webScraper.'),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return jasperRequest(context.auth, '/v1/command', {
      method: 'POST',
      body: cleanObject({
        inputs: cleanObject({
          command: props.command,
          context: props.context,
          ...jsonObject(props.inputs, 'Inputs'),
        }),
        options: jsonObject(props.options, 'Options'),
        ...jsonObject(props.body, 'Body'),
      }),
    })
  },
})

const listTemplates = createListAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Jasper templates available to the workspace.',
  path: '/v1/templates',
})

const getTemplate = createGetAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Retrieve one Jasper template by ID.',
  path: props => `/v1/templates/${encodeSegment(props.templateId, 'Template ID')}`,
  idName: 'templateId',
  idLabel: 'Template ID',
})

const runTemplate = createAction({
  name: 'run_template',
  displayName: 'Run Template',
  description: 'Run a Jasper template with dynamic inputs and options.',
  requireAuth: true,
  props: {
    templateId: idProp('Template ID'),
    inputs: Property.Json({ displayName: 'Inputs', required: true }),
    options: optionalJsonProp('Options'),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return jasperRequest(context.auth, `/v1/templates/${encodeSegment(props.templateId, 'Template ID')}/run`, {
      method: 'POST',
      body: cleanObject({
        inputs: jsonObject(props.inputs, 'Inputs'),
        options: jsonObject(props.options, 'Options'),
        ...jsonObject(props.body, 'Body'),
      }),
    })
  },
})

const listAgentTasks = createListAction({
  name: 'list_agent_tasks',
  displayName: 'List Agent Tasks',
  description: 'List Jasper agent tasks, with scope, search, and include flags.',
  path: '/v1/tasks',
  props: {
    size: Property.Number({ displayName: 'Size', required: false }),
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      options: { options: [{ label: 'Public', value: 'PUBLIC' }, { label: 'Workspace', value: 'WORKSPACE' }] },
    }),
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    includeContextItems: Property.Checkbox({ displayName: 'Include Context Items', required: false, defaultValue: false }),
    includeCategories: Property.Checkbox({ displayName: 'Include Categories', required: false, defaultValue: false }),
  },
})

const getAgentTask = createGetAction({
  name: 'get_agent_task',
  displayName: 'Get Agent Task',
  description: 'Retrieve a Jasper agent task definition by ID.',
  path: props => `/v1/tasks/${encodeSegment(props.taskId, 'Task ID')}`,
  idName: 'taskId',
  idLabel: 'Task ID',
  props: { version: Property.ShortText({ displayName: 'Version', required: false }) },
})

const runAgentTask = createAction({
  name: 'run_agent_task',
  displayName: 'Run Agent Task',
  description: 'Run a Jasper agent task with context items and task options.',
  requireAuth: true,
  props: {
    taskId: idProp('Task ID'),
    contextItems: optionalJsonProp('Context Items', 'JSON array of Jasper context item objects, usually with id and value fields.'),
    options: optionalJsonProp('Options'),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return jasperRequest(context.auth, `/v1/tasks/${encodeSegment(props.taskId, 'Task ID')}/run`, {
      method: 'POST',
      body: cleanObject({
        contextItems: jsonArray(props.contextItems, 'Context Items'),
        options: jsonObject(props.options, 'Options'),
        ...jsonObject(props.body, 'Body'),
      }),
    })
  },
})

const listKnowledgeItems = createListAction({
  name: 'list_knowledge_items',
  displayName: 'List Knowledge Items',
  description: 'List Jasper knowledge assets in the workspace.',
  path: '/v1/knowledge',
  props: { q: Property.ShortText({ displayName: 'Search Query', required: false }) },
})

const searchKnowledge = createAction({
  name: 'search_knowledge',
  displayName: 'Search Knowledge',
  description: 'Search Jasper knowledge items semantically.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return jasperRequest(context.auth, '/v1/knowledge/search', {
      method: 'POST',
      body: cleanObject({ query: props.query, ...jsonObject(props.body, 'Body') }),
    })
  },
})

const getKnowledgeItem = createGetAction({
  name: 'get_knowledge_item',
  displayName: 'Get Knowledge Item',
  description: 'Retrieve one Jasper knowledge item by ID.',
  path: props => `/v1/knowledge/${encodeSegment(props.knowledgeId, 'Knowledge ID')}`,
  idName: 'knowledgeId',
  idLabel: 'Knowledge ID',
})

const createKnowledgeItem = createAction({
  name: 'create_knowledge_item',
  displayName: 'Create Knowledge Item',
  description: 'Upload a file into Jasper Knowledge with optional metadata, settings, summary, and tags.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    file: Property.File({ displayName: 'File', description: 'Supported by Jasper: docs, slides, audio, video, spreadsheets, images, and Markdown.', required: true }),
    metadata: optionalJsonProp('Metadata'),
    settings: optionalJsonProp('Settings'),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    tags: optionalJsonProp('Tags', 'JSON array or object accepted by Jasper.'),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      name: props.name,
      metadata: Object.keys(jsonObject(props.metadata, 'Metadata')).length ? JSON.stringify(jsonObject(props.metadata, 'Metadata')) : undefined,
      settings: Object.keys(jsonObject(props.settings, 'Settings')).length ? JSON.stringify(jsonObject(props.settings, 'Settings')) : undefined,
      summary: props.summary,
      tags: Object.keys(jsonObject(props.tags, 'Tags')).length ? JSON.stringify(jsonObject(props.tags, 'Tags')) : undefined,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }, [{ field: 'file', file: props.file, defaultFilename: 'knowledge-file' }])
    return jasperRequest(context.auth, '/v1/knowledge', { method: 'POST', body: form })
  },
})

const updateKnowledgeItem = createAction({
  name: 'update_knowledge_item',
  displayName: 'Update Knowledge Item',
  description: 'Update metadata and optionally replace the file for a Jasper knowledge item.',
  requireAuth: true,
  props: {
    knowledgeId: idProp('Knowledge ID'),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    file: Property.File({ displayName: 'File', required: false }),
    metadata: optionalJsonProp('Metadata'),
    settings: optionalJsonProp('Settings'),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    tags: optionalJsonProp('Tags'),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      name: props.name,
      metadata: Object.keys(jsonObject(props.metadata, 'Metadata')).length ? JSON.stringify(jsonObject(props.metadata, 'Metadata')) : undefined,
      settings: Object.keys(jsonObject(props.settings, 'Settings')).length ? JSON.stringify(jsonObject(props.settings, 'Settings')) : undefined,
      summary: props.summary,
      tags: Object.keys(jsonObject(props.tags, 'Tags')).length ? JSON.stringify(jsonObject(props.tags, 'Tags')) : undefined,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }, [{ field: 'file', file: props.file, defaultFilename: 'knowledge-file' }])
    return jasperRequest(context.auth, `/v1/knowledge/${encodeSegment(props.knowledgeId, 'Knowledge ID')}`, { method: 'PATCH', body: form })
  },
})

const deleteKnowledgeItem = createDeleteAction({
  name: 'delete_knowledge_item',
  displayName: 'Delete Knowledge Item',
  description: 'Delete a Jasper knowledge item.',
  path: props => `/v1/knowledge/${encodeSegment(props.knowledgeId, 'Knowledge ID')}`,
  idName: 'knowledgeId',
  idLabel: 'Knowledge ID',
})

const listVoices = createListAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List Jasper brand voices/tones.',
  path: '/v1/tones',
  props: { q: Property.ShortText({ displayName: 'Search Query', required: false }) },
})

const getVoice = createGetAction({
  name: 'get_voice',
  displayName: 'Get Voice',
  description: 'Retrieve one Jasper voice by ID.',
  path: props => `/v1/tones/${encodeSegment(props.toneId, 'Tone ID')}`,
  idName: 'toneId',
  idLabel: 'Tone ID',
})

const createVoice = createJsonAction({
  name: 'create_voice',
  displayName: 'Create Voice',
  description: 'Create a Jasper brand voice/tone.',
  method: 'POST',
  path: () => '/v1/tones',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    value: Property.LongText({ displayName: 'Voice Value', description: 'Representative writing sample or instructions.', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    metadata: optionalJsonProp('Metadata'),
    settings: optionalJsonProp('Settings'),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, value: props.value, description: props.description, metadata: jsonObject(props.metadata, 'Metadata'), settings: jsonObject(props.settings, 'Settings') }),
})

const updateVoice = createJsonAction({
  name: 'update_voice',
  displayName: 'Update Voice',
  description: 'Update a Jasper brand voice/tone.',
  method: 'PATCH',
  path: props => `/v1/tones/${encodeSegment(props.toneId, 'Tone ID')}`,
  props: {
    toneId: idProp('Tone ID'),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    value: Property.LongText({ displayName: 'Voice Value', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    metadata: optionalJsonProp('Metadata'),
    settings: optionalJsonProp('Settings'),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, value: props.value, description: props.description, metadata: jsonObject(props.metadata, 'Metadata'), settings: jsonObject(props.settings, 'Settings') }),
})

const deleteVoice = createDeleteAction({
  name: 'delete_voice',
  displayName: 'Delete Voice',
  description: 'Delete a Jasper brand voice/tone.',
  path: props => `/v1/tones/${encodeSegment(props.toneId, 'Tone ID')}`,
  idName: 'toneId',
  idLabel: 'Tone ID',
})

const listAudiences = createListAction({
  name: 'list_audiences',
  displayName: 'List Audiences',
  description: 'List Jasper audiences/personas available to the workspace.',
  path: '/v1/audiences',
})

const getAudience = createGetAction({
  name: 'get_audience',
  displayName: 'Get Audience',
  description: 'Retrieve one Jasper audience by ID.',
  path: props => `/v1/audiences/${encodeSegment(props.audienceId, 'Audience ID')}`,
  idName: 'audienceId',
  idLabel: 'Audience ID',
})

const listStyleGuides = createListAction({
  name: 'list_style_guides',
  displayName: 'List Style Guides',
  description: 'List Jasper style guides available to the workspace.',
  path: '/v1/styles',
})

const getStyleGuide = createGetAction({
  name: 'get_style_guide',
  displayName: 'Get Style Guide',
  description: 'Retrieve one Jasper style guide by ID.',
  path: props => `/v1/styles/${encodeSegment(props.styleId, 'Style ID')}`,
  idName: 'styleId',
  idLabel: 'Style ID',
})

const listProjects = createListAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Jasper projects with optional user, name, access, sort, and date filters.',
  path: '/v1/projects',
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    skip: Property.Number({ displayName: 'Skip', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    access: Property.StaticDropdown({
      displayName: 'Access',
      required: false,
      options: { options: [{ label: 'Workspace', value: 'WORKSPACE' }, { label: 'Private', value: 'PRIVATE' }] },
    }),
    createdAtFrom: Property.ShortText({ displayName: 'Created At From', required: false }),
    createdAtTo: Property.ShortText({ displayName: 'Created At To', required: false }),
  },
})

const createProject = createJsonAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a Jasper project.',
  method: 'POST',
  path: () => '/v1/projects',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    access: Property.StaticDropdown({
      displayName: 'Access',
      required: false,
      options: { options: [{ label: 'Workspace', value: 'WORKSPACE' }, { label: 'Private', value: 'PRIVATE' }] },
    }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, access: props.access }),
})

const getProject = createGetAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Retrieve a Jasper project by ID.',
  path: props => `/v1/projects/${encodeSegment(props.projectId, 'Project ID')}`,
  idName: 'projectId',
  idLabel: 'Project ID',
})

const updateProject = createJsonAction({
  name: 'update_project',
  displayName: 'Update Project',
  description: 'Update a Jasper project.',
  method: 'PATCH',
  path: props => `/v1/projects/${encodeSegment(props.projectId, 'Project ID')}`,
  props: {
    projectId: idProp('Project ID'),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    access: Property.StaticDropdown({
      displayName: 'Access',
      required: false,
      options: { options: [{ label: 'Workspace', value: 'WORKSPACE' }, { label: 'Private', value: 'PRIVATE' }] },
    }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, access: props.access }),
})

const deleteProject = createDeleteAction({
  name: 'delete_project',
  displayName: 'Delete Project',
  description: 'Delete a Jasper project.',
  path: props => `/v1/projects/${encodeSegment(props.projectId, 'Project ID')}`,
  idName: 'projectId',
  idLabel: 'Project ID',
})

const listDocuments = createListAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List Jasper documents with optional user, status, sort, and date filters.',
  path: '/v1/documents',
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated or provider-supported status filter string.', required: false }),
    skip: Property.Number({ displayName: 'Skip', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    createdAtFrom: Property.ShortText({ displayName: 'Created At From', required: false }),
    createdAtTo: Property.ShortText({ displayName: 'Created At To', required: false }),
  },
})

const createDocument = createJsonAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a Jasper document.',
  method: 'POST',
  path: () => '/v1/documents',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, content: props.content, projectId: props.projectId }),
})

const getDocument = createGetAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Retrieve a Jasper document by ID.',
  path: props => `/v1/documents/${encodeSegment(props.documentId, 'Document ID')}`,
  idName: 'documentId',
  idLabel: 'Document ID',
})

const updateDocument = createJsonAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Update a Jasper document.',
  method: 'PATCH',
  path: props => `/v1/documents/${encodeSegment(props.documentId, 'Document ID')}`,
  props: {
    documentId: idProp('Document ID'),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ name: props.name, content: props.content, status: props.status, projectId: props.projectId }),
})

const deleteDocument = createDeleteAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete a Jasper document.',
  path: props => `/v1/documents/${encodeSegment(props.documentId, 'Document ID')}`,
  idName: 'documentId',
  idLabel: 'Document ID',
})

const listUsers = createListAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Jasper workspace users.',
  path: '/v1/users',
})

const getUser = createGetAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one Jasper user by ID.',
  path: props => `/v1/users/${encodeSegment(props.userId, 'User ID')}`,
  idName: 'userId',
  idLabel: 'User ID',
})

const getUsage = createAction({
  name: 'get_usage',
  displayName: 'Get Usage',
  description: 'Get Jasper usage buckets for a date range.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date or datetime accepted by Jasper.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date or datetime accepted by Jasper.', required: true }),
    bucketSize: Property.ShortText({ displayName: 'Bucket Size', description: 'Provider-supported bucket size, such as daily or monthly.', required: true }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return jasperRequest(context.auth, '/v1/usage', {
      query: cleanObject({ startDate: props.startDate, endDate: props.endDate, bucketSize: props.bucketSize, ...jsonObject(props.query, 'Query Params') }),
    })
  },
})

const generateAltText = createJsonAction({
  name: 'generate_alt_text',
  displayName: 'Generate Alt Text',
  description: 'Generate alt text for an image URL using Jasper Image API.',
  method: 'POST',
  path: () => '/v1/image/alt-text',
  props: {
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: true }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ imageUrl: props.imageUrl }),
})

const analyzeImage = createJsonAction({
  name: 'analyze_image',
  displayName: 'Analyze Image',
  description: 'Ask a question about an image URL using Jasper Image API.',
  method: 'POST',
  path: () => '/v1/image/analysis',
  props: {
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: true }),
    question: Property.LongText({ displayName: 'Question', required: true }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  body: props => ({ imageUrl: props.imageUrl, question: props.question }),
})

function createImageFileAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  files?: Array<{ prop: string; field: string; defaultFilename: string }>
  props?: JsonRecord
  fields?: (props: JsonRecord) => JsonRecord
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      image: imageFileProp,
      ...(config.files ?? []).reduce<JsonRecord>((acc, file) => {
        if (file.prop === 'image') return acc
        acc[file.prop] = Property.File({ displayName: file.prop.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()), required: true })
        return acc
      }, {}),
      ...config.props,
      accept: acceptImageProp,
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const files = [
        { field: 'image_file', file: props.image, defaultFilename: 'image' },
        ...(config.files ?? []).filter(file => file.prop !== 'image').map(file => ({ field: file.field, file: props[file.prop], defaultFilename: file.defaultFilename })),
      ]
      const form = await multipartForm({
        ...(config.fields ? config.fields(props) : {}),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, files)
      return jasperRequest(context.auth, config.path, { method: 'POST', body: form, accept: String(props.accept || 'image/png') })
    },
  })
}

const cleanupImage = createImageFileAction({
  name: 'cleanup_image',
  displayName: 'Cleanup Image',
  description: 'Remove selected objects from an image using a mask upload.',
  path: '/v1/image/cleanup',
  files: [{ prop: 'mask', field: 'mask_file', defaultFilename: 'mask' }],
})

const decomposeImage = createAction({
  name: 'decompose_image',
  displayName: 'Decompose Image',
  description: 'Split an image into editable layers using one to ten mask files.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    maskFiles: Property.Json({ displayName: 'Mask Files', description: 'JSON array of file inputs; each is sent as mask_files.', required: true }),
    backgroundOutputFormat: Property.StaticDropdown({
      displayName: 'Background Output Format',
      required: false,
      options: { options: [{ label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpeg' }, { label: 'WebP', value: 'webp' }] },
    }),
    layersOutputFormat: Property.StaticDropdown({
      displayName: 'Layers Output Format',
      required: false,
      options: { options: [{ label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpeg' }, { label: 'WebP', value: 'webp' }] },
    }),
    accept: acceptImageProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      background_output_format: props.backgroundOutputFormat,
      layers_output_format: props.layersOutputFormat,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }, [{ field: 'image_file', file: props.image, defaultFilename: 'image' }])
    for (const [index, file] of jsonArray(props.maskFiles, 'Mask Files').entries()) await appendFile(form, 'mask_files', file, `mask-${index}`)
    return jasperRequest(context.auth, '/v1/image/decompose', { method: 'POST', body: form, accept: String(props.accept || 'image/png') })
  },
})

const packshotCompositing = createImageFileAction({
  name: 'packshot_compositing',
  displayName: 'Packshot Compositing',
  description: 'Composite a foreground product image onto a background with configurable placement, shadow, and reflection.',
  path: '/v1/image/packshot-compositing',
  files: [{ prop: 'backgroundImage', field: 'background_image_file', defaultFilename: 'background' }],
  props: {
    outputWidth: Property.Number({ displayName: 'Output Width', required: false }),
    outputHeight: Property.Number({ displayName: 'Output Height', required: false }),
    flipHorizontally: Property.Checkbox({ displayName: 'Flip Horizontally', required: false, defaultValue: false }),
    shadowType: Property.StaticDropdown({
      displayName: 'Shadow Type',
      required: false,
      options: { options: [{ label: 'Behind Left', value: 'behind_left' }, { label: 'Bottom Left', value: 'bottom_left' }, { label: 'None', value: 'none' }] },
    }),
    shadowIntensity: Property.Number({ displayName: 'Shadow Intensity', required: false }),
    reflectionType: Property.StaticDropdown({
      displayName: 'Reflection Type',
      required: false,
      options: { options: [{ label: 'Bottom', value: 'bottom' }, { label: 'None', value: 'none' }] },
    }),
    reflectionIntensity: Property.Number({ displayName: 'Reflection Intensity', required: false }),
    marginLeft: Property.Number({ displayName: 'Margin Left', required: false }),
    marginRight: Property.Number({ displayName: 'Margin Right', required: false }),
    marginTop: Property.Number({ displayName: 'Margin Top', required: false }),
    marginBottom: Property.Number({ displayName: 'Margin Bottom', required: false }),
    verticalPlacement: Property.Number({ displayName: 'Vertical Placement', required: false }),
  },
  fields: props => ({
    output_width: props.outputWidth,
    output_height: props.outputHeight,
    flip_horizontally: props.flipHorizontally,
    shadow_type: props.shadowType,
    shadow_intensity: props.shadowIntensity,
    reflection_type: props.reflectionType,
    reflection_intensity: props.reflectionIntensity,
    margin_left: props.marginLeft,
    margin_right: props.marginRight,
    margin_top: props.marginTop,
    margin_bottom: props.marginBottom,
    vertical_placement: props.verticalPlacement,
  }),
})

const removeBackground = createImageFileAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Remove the background from an image.',
  path: '/v1/image/remove-background',
})

const removeText = createImageFileAction({
  name: 'remove_text',
  displayName: 'Remove Text',
  description: 'Remove text from an image.',
  path: '/v1/image/remove-text',
})

const replaceBackground = createImageFileAction({
  name: 'replace_background',
  displayName: 'Replace Background',
  description: 'Replace an image background using a text prompt.',
  path: '/v1/image/replace-background',
  props: { prompt: Property.LongText({ displayName: 'Prompt', required: true }) },
  fields: props => ({ prompt: props.prompt }),
})

const uncropImage = createImageFileAction({
  name: 'uncrop_image',
  displayName: 'Uncrop Image',
  description: 'Expand an image canvas in one or more directions.',
  path: '/v1/image/uncrop',
  props: {
    extendLeft: Property.Number({ displayName: 'Extend Left', required: false }),
    extendRight: Property.Number({ displayName: 'Extend Right', required: false }),
    extendUp: Property.Number({ displayName: 'Extend Up', required: false }),
    extendDown: Property.Number({ displayName: 'Extend Down', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
  },
  fields: props => ({ extend_left: props.extendLeft, extend_right: props.extendRight, extend_up: props.extendUp, extend_down: props.extendDown, seed: props.seed }),
})

const upscaleImage = createImageFileAction({
  name: 'upscale_image',
  displayName: 'Upscale Image',
  description: 'Upscale an image to a target size.',
  path: '/v1/image/upscale',
  props: {
    targetWidth: Property.Number({ displayName: 'Target Width', required: true }),
    targetHeight: Property.Number({ displayName: 'Target Height', required: true }),
  },
  fields: props => ({ target_width: props.targetWidth, target_height: props.targetHeight }),
})

const createImageTemplate = createAction({
  name: 'create_image_template',
  displayName: 'Create Image Template',
  description: 'Create a Jasper beta image template by uploading the template JSON file.',
  requireAuth: true,
  props: {
    template: Property.File({ displayName: 'Template JSON File', required: true }),
    workspaceId: workspaceIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({ workspace_id: props.workspaceId }, [{ field: 'template', file: props.template, defaultFilename: 'template.json' }])
    return jasperRequest(context.auth, '/beta/image-template', { method: 'POST', body: form })
  },
})

const getImageTemplate = createGetAction({
  name: 'get_image_template',
  displayName: 'Get Image Template',
  description: 'Retrieve a Jasper beta image template by ID.',
  path: props => `/beta/image-template/${encodeSegment(props.templateId, 'Template ID')}`,
  idName: 'templateId',
  idLabel: 'Template ID',
})

const renderImageTemplate = createAction({
  name: 'render_image_template',
  displayName: 'Render Image Template',
  description: 'Render a Jasper beta image template with dynamic layer and background fields.',
  requireAuth: true,
  props: {
    templateId: idProp('Template ID'),
    scale: Property.Number({ displayName: 'Scale', required: false, defaultValue: 1 }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'png',
      options: { options: [{ label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpeg' }] },
    }),
    formFields: Property.Json({
      displayName: 'Dynamic Form Fields',
      description: 'Object with dot-notation fields such as layers.title.text.content or background.color.',
      required: false,
    }),
    fileFields: Property.Json({
      displayName: 'Dynamic File Fields',
      description: 'Object mapping dot-notation field names to file inputs, such as layers.logo.image.imageFile.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    appendFormFields(form, cleanObject({
      template_id: props.templateId,
      scale: props.scale,
      format: props.format,
      ...jsonObject(props.formFields, 'Dynamic Form Fields'),
    }))
    await appendDynamicFileFields(form, props.fileFields, 'Dynamic File Fields')
    const accept = props.format === 'jpeg' ? 'image/jpeg' : 'image/png'
    return jasperRequest(context.auth, '/beta/image-template/render', { method: 'POST', body: form, accept })
  },
})

const customJsonApiCall = createAction({
  name: 'custom_json_api_call',
  displayName: 'Custom JSON API Call',
  description: 'Make a bounded custom JSON call to the current Jasper /v1 or /beta API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PATCH', value: 'PATCH' }, { label: 'PUT', value: 'PUT' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Jasper path starting with /v1/ or /beta/.', required: true }),
    query: queryProp,
    body: bodyProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as HttpMethod
    if (MUTATION_METHODS.has(method)) requireBooleanConfirmation(props.confirmMutation, 'Confirm Non-GET Mutation must be checked for mutating custom Jasper calls.')
    return jasperRequest(context.auth, requiredString(props.path, 'Path'), {
      method,
      query: jsonObject(props.query, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

const customMultipartApiCall = createAction({
  name: 'custom_multipart_api_call',
  displayName: 'Custom Multipart API Call',
  description: 'Make a bounded custom multipart call to Jasper image, knowledge, or beta template endpoints.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'PATCH', value: 'PATCH' }, { label: 'PUT', value: 'PUT' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Jasper path starting with /v1/ or /beta/.', required: true }),
    query: queryProp,
    formFields: Property.Json({ displayName: 'Form Fields', required: false }),
    fileFields: Property.Json({ displayName: 'File Fields', description: 'Object mapping multipart field names to file inputs or arrays of file inputs.', required: false }),
    accept: Property.ShortText({ displayName: 'Accept', description: 'Response Accept header. Use image/png for binary image endpoints or application/json for JSON endpoints.', required: false, defaultValue: 'application/json' }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmMutation, 'Confirm Mutation must be checked for custom Jasper multipart calls.')
    const form = new FormData()
    appendFormFields(form, jsonObject(props.formFields, 'Form Fields'))
    await appendDynamicFileFields(form, props.fileFields, 'File Fields')
    return jasperRequest(context.auth, requiredString(props.path, 'Path'), {
      method: props.method as HttpMethod,
      query: jsonObject(props.query, 'Query Params'),
      body: form,
      accept: String(props.accept || 'application/json'),
    })
  },
})

async function listCollection(auth: unknown, path: string, props: JsonRecord, baseQuery: JsonRecord = {}): Promise<JsonRecord[]> {
  const response = await jasperRequest(auth, path, {
    query: cleanObject({
      limit: 50,
      page: props.page,
      ...baseQuery,
      ...jsonObject(props.query, 'Query Params'),
    }),
  })
  return extractItems(response)
}

function createCollectionTrigger(config: {
  name: string
  displayName: string
  description: string
  path: string
  storeKey: string
  sampleData: JsonRecord
  props?: JsonRecord
  baseQuery?: (props: JsonRecord) => JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      page: pageProp,
      query: queryProp,
      ...config.props,
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const items = await listCollection(context.auth, config.path, props, config.baseQuery ? config.baseQuery(props) : {})
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = await listCollection(context.auth, config.path, props, config.baseQuery ? config.baseQuery(props) : {})
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

const newDocument = createCollectionTrigger({
  name: 'new_document',
  displayName: 'New Document',
  description: 'Triggers when a new Jasper document appears in a polled document list.',
  path: '/v1/documents',
  storeKey: 'jasperDocumentIds',
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  baseQuery: props => cleanObject({ userId: props.userId, status: props.status }),
  sampleData: { id: 'doc_123', name: 'Launch brief', status: 'draft' },
})

const newKnowledgeItem = createCollectionTrigger({
  name: 'new_knowledge_item',
  displayName: 'New Knowledge Item',
  description: 'Triggers when a new Jasper knowledge item appears.',
  path: '/v1/knowledge',
  storeKey: 'jasperKnowledgeIds',
  props: { q: Property.ShortText({ displayName: 'Search Query', required: false }) },
  baseQuery: props => cleanObject({ q: props.q }),
  sampleData: { id: 'kn_123', name: 'Brand Guidelines.pdf' },
})

const newVoice = createCollectionTrigger({
  name: 'new_voice',
  displayName: 'New Voice',
  description: 'Triggers when a new Jasper brand voice/tone appears.',
  path: '/v1/tones',
  storeKey: 'jasperVoiceIds',
  props: { q: Property.ShortText({ displayName: 'Search Query', required: false }) },
  baseQuery: props => cleanObject({ q: props.q }),
  sampleData: { id: 'tone_123', name: 'Founder voice' },
})

const newAgentTask = createCollectionTrigger({
  name: 'new_agent_task',
  displayName: 'New Agent Task',
  description: 'Triggers when a new Jasper agent task appears.',
  path: '/v1/tasks',
  storeKey: 'jasperTaskIds',
  props: {
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      options: { options: [{ label: 'Public', value: 'PUBLIC' }, { label: 'Workspace', value: 'WORKSPACE' }] },
    }),
  },
  baseQuery: props => cleanObject({ scope: props.scope, size: 50 }),
  sampleData: { id: 'task_123', name: 'Campaign brief agent' },
})

const newProject = createCollectionTrigger({
  name: 'new_project',
  displayName: 'New Project',
  description: 'Triggers when a new Jasper project appears.',
  path: '/v1/projects',
  storeKey: 'jasperProjectIds',
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    access: Property.StaticDropdown({
      displayName: 'Access',
      required: false,
      options: { options: [{ label: 'Workspace', value: 'WORKSPACE' }, { label: 'Private', value: 'PRIVATE' }] },
    }),
  },
  baseQuery: props => cleanObject({ userId: props.userId, access: props.access, limit: 50 }),
  sampleData: { id: 'proj_123', name: 'Q3 launch' },
})

const newTemplate = createCollectionTrigger({
  name: 'new_template',
  displayName: 'New Template',
  description: 'Triggers when a new Jasper template appears.',
  path: '/v1/templates',
  storeKey: 'jasperTemplateIds',
  sampleData: { id: 'tpl_123', name: 'Product description' },
})

export const jasper = createPiece({
  displayName: 'Jasper',
  auth: PieceAuth.SecretText({
    displayName: 'Jasper API Key',
    description: 'Jasper API key sent in the X-API-Key header. API access is currently available on Jasper Business plans.',
    required: true,
  }),
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/jasper.png',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.MARKETING, PieceCategory.CONTENT_AND_FILES],
  actions: [
    runCommand,
    listTemplates,
    getTemplate,
    runTemplate,
    listAgentTasks,
    getAgentTask,
    runAgentTask,
    searchKnowledge,
    listKnowledgeItems,
    getKnowledgeItem,
    createKnowledgeItem,
    updateKnowledgeItem,
    deleteKnowledgeItem,
    listVoices,
    getVoice,
    createVoice,
    updateVoice,
    deleteVoice,
    listAudiences,
    getAudience,
    listStyleGuides,
    getStyleGuide,
    listProjects,
    createProject,
    getProject,
    updateProject,
    deleteProject,
    listDocuments,
    createDocument,
    getDocument,
    updateDocument,
    deleteDocument,
    listUsers,
    getUser,
    getUsage,
    generateAltText,
    analyzeImage,
    cleanupImage,
    decomposeImage,
    packshotCompositing,
    removeBackground,
    removeText,
    replaceBackground,
    uncropImage,
    upscaleImage,
    createImageTemplate,
    getImageTemplate,
    renderImageTemplate,
    customJsonApiCall,
    customMultipartApiCall,
  ],
  triggers: [
    newDocument,
    newKnowledgeItem,
    newVoice,
    newAgentTask,
    newProject,
    newTemplate,
  ],
})
