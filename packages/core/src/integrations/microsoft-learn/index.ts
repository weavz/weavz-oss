import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type MicrosoftLearnConnection = {
  accessToken?: string
  apiBaseUrl?: string
  apiVersion?: string
  mcpUrl?: string
}

type CatalogType = 'courses' | 'learning-paths' | 'modules' | 'certifications' | 'exams' | 'applied-skills'
type CatalogEndpoint = CatalogType | 'units'
type CatalogMode = 'new' | 'updated' | 'new_or_updated'

const API_BASE_URL = 'https://learn.microsoft.com/api/v1'
const MCP_URL = 'https://learn.microsoft.com/api/mcp'
const API_VERSION = '2023-11-01-preview'

const authMarkdown = `
## Microsoft Learn Setup

The docs search, docs fetch, and code sample search actions use the official public Microsoft Learn MCP endpoint and do not require credentials.

For catalog actions and catalog polling triggers, provide a Microsoft Entra ID access token for the Microsoft Learn Platform API.

Token scope/resource:
- App-only: \`https://learn.microsoft.com/.default\`
- Delegated: \`https://learn.microsoft.com/PublicContent.Read.All\`
`

export const microsoftLearnAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Microsoft Entra ID bearer token for the Learn Platform Catalog API.',
      required: false,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'Catalog API Base URL',
      description: 'Optional override. Defaults to https://learn.microsoft.com/api/v1.',
      required: false,
    }),
    apiVersion: Property.ShortText({
      displayName: 'Catalog API Version',
      description: 'Defaults to 2023-11-01-preview.',
      required: false,
    }),
    mcpUrl: Property.ShortText({
      displayName: 'MCP URL',
      description: 'Optional override for the official Microsoft Learn MCP endpoint.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      if (!connection.accessToken) return { valid: true }
      const response = await fetch(`${catalogBaseUrl(connection)}/modules?api-version=${encodeURIComponent(apiVersion(connection))}&maxpagesize=1`, {
        method: 'GET',
        headers: catalogHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `Microsoft Learn API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Microsoft Learn credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): MicrosoftLearnConnection {
  if (!auth) return {}
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: MicrosoftLearnConnection }).props
    : auth as MicrosoftLearnConnection | undefined
  return value ?? {}
}

function requireAccessToken(auth: unknown): MicrosoftLearnConnection {
  const connection = getAuth(auth)
  if (!connection.accessToken) throw new Error('Microsoft Learn Catalog API actions require a Microsoft Entra ID access token.')
  return connection
}

function catalogBaseUrl(auth: MicrosoftLearnConnection): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function apiVersion(auth: MicrosoftLearnConnection): string {
  return auth.apiVersion || API_VERSION
}

function mcpUrl(auth: MicrosoftLearnConnection): string {
  return auth.mcpUrl || MCP_URL
}

function catalogHeaders(auth: MicrosoftLearnConnection): Record<string, string> {
  if (!auth.accessToken) throw new Error('Microsoft Learn Catalog API actions require a Microsoft Entra ID access token.')
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${auth.accessToken}`,
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item)).filter(Boolean)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const values = value.map((item) => String(item)).filter(Boolean)
      if (values.length) query.set(key, values.join(','))
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function catalogQuery(auth: MicrosoftLearnConnection, props: Record<string, unknown>) {
  return {
    'api-version': apiVersion(auth),
    locale: props.locale,
    id: stringArray(props.ids),
    levels: stringArray(props.levels),
    roles: stringArray(props.roles),
    products: stringArray(props.products),
    subjects: stringArray(props.subjects),
    'updatedAt.gt': props.updatedAtGt,
    maxpagesize: props.maxPageSize,
  }
}

async function catalogRequest(
  auth: MicrosoftLearnConnection,
  path: string,
  queryParams?: Record<string, unknown>,
  options?: { absoluteUrl?: string },
) {
  const url = options?.absoluteUrl || `${catalogBaseUrl(auth)}${appendQuery(path, { 'api-version': apiVersion(auth), ...queryParams })}`
  const response = await fetch(url, {
    method: 'GET',
    headers: catalogHeaders(auth),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Microsoft Learn API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function sseJson(text: string): Record<string, unknown> {
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
  const data = dataLines.join('\n').trim()
  if (!data) throw new Error('Microsoft Learn MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('Microsoft Learn MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`Microsoft Learn MCP error: ${String(error.message ?? JSON.stringify(error))}`)
  const result = objectValue(message.result)
  const content = Array.isArray(result?.content) ? result.content : undefined
  if (content?.length === 1) {
    const item = objectValue(content[0])
    if (item?.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text)
      } catch {
        return { text: item.text }
      }
    }
  }
  return result ?? message
}

async function mcpRequest(auth: MicrosoftLearnConnection, payload: Record<string, unknown>) {
  const response = await fetch(mcpUrl(auth), {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Microsoft Learn MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : objectValue(JSON.parse(text)) ?? {}
  return unwrapMcpResult(message)
}

async function callMcpTool(auth: MicrosoftLearnConnection, name: string, args: Record<string, unknown>) {
  return mcpRequest(auth, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
    },
  })
}

function listProps(includeSubjects = true) {
  return {
    locale: Property.ShortText({ displayName: 'Locale', description: 'Locale such as en-us or es-es.', required: false }),
    ids: Property.Array({ displayName: 'IDs', description: 'Optional Microsoft Learn content IDs to filter by.', required: false }),
    levels: Property.Array({ displayName: 'Levels', description: 'Comma-combined by the API, for example beginner or intermediate.', required: false }),
    roles: Property.Array({ displayName: 'Roles', required: false }),
    products: Property.Array({ displayName: 'Products', required: false }),
    ...(includeSubjects ? { subjects: Property.Array({ displayName: 'Subjects', required: false }) } : {}),
    updatedAtGt: Property.ShortText({ displayName: 'Updated After', description: 'Filter updatedAt greater than this ISO timestamp or date.', required: false }),
    maxPageSize: Property.Number({ displayName: 'Max Page Size', description: 'Default is 30; maximum is 100.', required: false }),
    nextLink: Property.ShortText({ displayName: 'Next Link', description: 'Use nextLink from a prior response to fetch the next page.', required: false }),
  }
}

function catalogTypeOptions() {
  return {
    options: [
      { label: 'Courses', value: 'courses' },
      { label: 'Learning Paths', value: 'learning-paths' },
      { label: 'Modules', value: 'modules' },
      { label: 'Certifications', value: 'certifications' },
      { label: 'Exams', value: 'exams' },
      { label: 'Applied Skills', value: 'applied-skills' },
    ],
  }
}

function languageOptions() {
  return {
    options: [
      { label: 'C#', value: 'csharp' },
      { label: 'JavaScript', value: 'javascript' },
      { label: 'TypeScript', value: 'typescript' },
      { label: 'Python', value: 'python' },
      { label: 'PowerShell', value: 'powershell' },
      { label: 'Azure CLI', value: 'azurecli' },
      { label: 'SQL', value: 'sql' },
      { label: 'Java', value: 'java' },
      { label: 'Kusto', value: 'kusto' },
      { label: 'C++', value: 'cpp' },
      { label: 'Go', value: 'go' },
      { label: 'Rust', value: 'rust' },
      { label: 'Ruby', value: 'ruby' },
      { label: 'PHP', value: 'php' },
    ],
  }
}

const listMcpToolsAction = createAction({
  name: 'list_mcp_tools',
  displayName: 'List MCP Tools',
  description: 'List tools exposed by the official Microsoft Learn MCP endpoint',
  requireAuth: false,
  props: {},
  async run(context) {
    return mcpRequest(getAuth(context.auth), {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    })
  },
})

const searchDocsAction = createAction({
  name: 'search_docs',
  displayName: 'Search Docs',
  description: 'Search official Microsoft Learn documentation using the Microsoft Learn MCP tool',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: string }
    return callMcpTool(getAuth(context.auth), 'microsoft_docs_search', { query })
  },
})

const fetchDocsPageAction = createAction({
  name: 'fetch_docs_page',
  displayName: 'Fetch Docs Page',
  description: 'Fetch a Microsoft Learn documentation page as markdown using the Microsoft Learn MCP tool',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
  },
  async run(context) {
    const { url } = context.propsValue as unknown as { url: string }
    return callMcpTool(getAuth(context.auth), 'microsoft_docs_fetch', { url })
  },
})

const searchCodeSamplesAction = createAction({
  name: 'search_code_samples',
  displayName: 'Search Code Samples',
  description: 'Search official Microsoft/Azure code samples from Microsoft Learn',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    language: Property.StaticDropdown({ displayName: 'Language', required: false, options: languageOptions() }),
  },
  async run(context) {
    const { query, language } = context.propsValue as unknown as { query: string; language?: string }
    return callMcpTool(getAuth(context.auth), 'microsoft_code_sample_search', { query, language })
  },
})

function listCatalogAction(name: string, displayName: string, endpoint: CatalogType, includeSubjects = true) {
  return createAction({
    name,
    displayName,
    description: `List Microsoft Learn ${displayName.toLowerCase()}`,
    requireAuth: false,
    props: listProps(includeSubjects),
    async run(context) {
      const auth = requireAccessToken(context.auth)
      const props = context.propsValue as unknown as Record<string, unknown> & { nextLink?: string }
      if (props.nextLink) return catalogRequest(auth, endpoint, undefined, { absoluteUrl: props.nextLink })
      return catalogRequest(auth, `/${endpoint}`, catalogQuery(auth, props))
    },
  })
}

function getCatalogAction(name: string, displayName: string, endpoint: CatalogEndpoint) {
  return createAction({
    name,
    displayName,
    description: `Get a Microsoft Learn ${displayName.toLowerCase()} by ID`,
    requireAuth: false,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
      locale: Property.ShortText({ displayName: 'Locale', required: false }),
    },
    async run(context) {
      const auth = requireAccessToken(context.auth)
      const props = context.propsValue as unknown as { id: string; locale?: string }
      return catalogRequest(auth, `/${endpoint}/${encodeSegment(props.id)}`, { locale: props.locale })
    },
  })
}

const listCatalogItemsAction = createAction({
  name: 'list_catalog_items',
  displayName: 'List Catalog Items',
  description: 'List any supported Microsoft Learn catalog content type',
  requireAuth: false,
  props: {
    contentType: Property.StaticDropdown({ displayName: 'Content Type', required: true, options: catalogTypeOptions() }),
    ...listProps(true),
  },
  async run(context) {
    const auth = requireAccessToken(context.auth)
    const props = context.propsValue as unknown as Record<string, unknown> & { contentType: CatalogType; nextLink?: string }
    if (props.nextLink) return catalogRequest(auth, props.contentType, undefined, { absoluteUrl: props.nextLink })
    return catalogRequest(auth, `/${props.contentType}`, catalogQuery(auth, props))
  },
})

const listCoursesAction = listCatalogAction('list_courses', 'Courses', 'courses', false)
const getCourseAction = getCatalogAction('get_course', 'Course', 'courses')
const listLearningPathsAction = listCatalogAction('list_learning_paths', 'Learning Paths', 'learning-paths')
const getLearningPathAction = getCatalogAction('get_learning_path', 'Learning Path', 'learning-paths')
const listModulesAction = listCatalogAction('list_modules', 'Modules', 'modules')
const getModuleAction = getCatalogAction('get_module', 'Module', 'modules')
const getUnitAction = getCatalogAction('get_unit', 'Unit', 'units')
const listCertificationsAction = listCatalogAction('list_certifications', 'Certifications', 'certifications')
const getCertificationAction = getCatalogAction('get_certification', 'Certification', 'certifications')
const listExamsAction = listCatalogAction('list_exams', 'Exams', 'exams', false)
const getExamAction = getCatalogAction('get_exam', 'Exam', 'exams')
const listAppliedSkillsAction = listCatalogAction('list_applied_skills', 'Applied Skills', 'applied-skills')
const getAppliedSkillAction = getCatalogAction('get_applied_skill', 'Applied Skill', 'applied-skills')

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Microsoft Learn Platform Catalog API endpoint with the connected bearer token',
  requireAuth: false,
  props: {
    pathOrUrl: Property.ShortText({ displayName: 'Path or URL', description: 'Path such as /modules or a full nextLink URL.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const auth = requireAccessToken(context.auth)
    const props = context.propsValue as unknown as { pathOrUrl: string; queryParams?: Record<string, unknown> }
    if (props.pathOrUrl.startsWith('http://') || props.pathOrUrl.startsWith('https://')) {
      return catalogRequest(auth, props.pathOrUrl, undefined, { absoluteUrl: props.pathOrUrl })
    }
    return catalogRequest(auth, props.pathOrUrl, objectValue(props.queryParams))
  },
})

function catalogItems(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  const value = object?.value
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  return []
}

function itemId(item: Record<string, unknown>, fallback: string): string {
  const value = item.id ?? item.uid ?? item.url
  return hasValue(value) ? String(value) : fallback
}

function itemTimestamp(item: Record<string, unknown>): string {
  const value = item.updatedAt ?? item.updated_at ?? item.lastModified ?? item.modifiedAt
  if (typeof value === 'string') return value
  if (typeof value === 'number') return new Date(value).toISOString()
  return ''
}

async function pollCatalog(context: any, mode: CatalogMode) {
  const auth = requireAccessToken(context.auth)
  const props = context.propsValue as Record<string, unknown> & { contentType: CatalogType }
  const data = await catalogRequest(auth, `/${props.contentType}`, catalogQuery(auth, props))
  const items = catalogItems(data)
  const previous = objectValue(await context.store.get('catalogState')) ?? {}
  const nextState: Record<string, string> = { ...previous as Record<string, string> }
  const changed: Record<string, unknown>[] = []
  for (const [index, item] of items.entries()) {
    const id = itemId(item, String(index))
    const timestamp = itemTimestamp(item)
    const priorTimestamp = previous[id]
    nextState[id] = timestamp
    const isNew = !hasValue(priorTimestamp)
    const isUpdated = hasValue(priorTimestamp) && priorTimestamp !== timestamp
    if ((mode === 'new' && isNew) || (mode === 'updated' && isUpdated) || (mode === 'new_or_updated' && (isNew || isUpdated))) {
      changed.push({
        ...item,
        _change_type: isNew ? 'created' : 'updated',
        _dedupe_key: `${props.contentType}:${id}:${timestamp || 'unknown'}`,
      })
    }
  }
  await context.store.put('catalogState', nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

function catalogPollingProps() {
  return {
    contentType: Property.StaticDropdown({ displayName: 'Content Type', required: true, options: catalogTypeOptions() }),
    locale: Property.ShortText({ displayName: 'Locale', required: false }),
    levels: Property.Array({ displayName: 'Levels', required: false }),
    roles: Property.Array({ displayName: 'Roles', required: false }),
    products: Property.Array({ displayName: 'Products', required: false }),
    subjects: Property.Array({ displayName: 'Subjects', required: false }),
    updatedAtGt: Property.ShortText({ displayName: 'Updated After', required: false }),
    maxPageSize: Property.Number({ displayName: 'Max Page Size', required: false, defaultValue: 30 }),
  }
}

const newCatalogItemTrigger = createTrigger({
  name: 'new_catalog_item',
  displayName: 'New Catalog Item',
  description: 'Poll for Microsoft Learn catalog items that appear after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: catalogPollingProps(),
  sampleData: {
    type: 'module',
    id: 'learn.wwl.fundamentals-generative-ai',
    title: 'Introduction to generative AI and agents',
    updatedAt: '2025-12-23T00:20:00.0000000Z',
    _change_type: 'created',
    _dedupe_key: 'modules:learn.wwl.fundamentals-generative-ai:2025-12-23T00:20:00.0000000Z',
  },
  async onEnable(context) {
    await context.store.put('catalogState', {})
  },
  async onDisable(context) {
    await context.store.delete('catalogState')
  },
  async run(context) {
    return pollCatalog(context, 'new')
  },
})

const catalogItemUpdatedTrigger = createTrigger({
  name: 'catalog_item_updated',
  displayName: 'Catalog Item Updated',
  description: 'Poll for Microsoft Learn catalog items whose updatedAt value changes after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: catalogPollingProps(),
  sampleData: {
    type: 'module',
    id: 'learn.wwl.fundamentals-generative-ai',
    title: 'Introduction to generative AI and agents',
    updatedAt: '2025-12-23T00:20:00.0000000Z',
    _change_type: 'updated',
    _dedupe_key: 'modules:learn.wwl.fundamentals-generative-ai:2025-12-23T00:20:00.0000000Z',
  },
  async onEnable(context) {
    await context.store.put('catalogState', {})
  },
  async onDisable(context) {
    await context.store.delete('catalogState')
  },
  async run(context) {
    return pollCatalog(context, 'updated')
  },
})

const newOrUpdatedCatalogItemTrigger = createTrigger({
  name: 'new_or_updated_catalog_item',
  displayName: 'New or Updated Catalog Item',
  description: 'Poll for new or updated Microsoft Learn catalog items after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: catalogPollingProps(),
  sampleData: {
    type: 'module',
    id: 'learn.wwl.fundamentals-generative-ai',
    title: 'Introduction to generative AI and agents',
    updatedAt: '2025-12-23T00:20:00.0000000Z',
    _change_type: 'created',
    _dedupe_key: 'modules:learn.wwl.fundamentals-generative-ai:2025-12-23T00:20:00.0000000Z',
  },
  async onEnable(context) {
    await context.store.put('catalogState', {})
  },
  async onDisable(context) {
    await context.store.delete('catalogState')
  },
  async run(context) {
    return pollCatalog(context, 'new_or_updated')
  },
})

export const microsoftLearn = createPiece({
  displayName: 'Microsoft Learn',
  description: 'Search official Microsoft Learn docs and code samples, query Learn catalog content, and poll for catalog updates',
  logoUrl: 'https://cdn.activepieces.com/pieces/microsoft.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth: microsoftLearnAuth,
  actions: [
    listMcpToolsAction,
    searchDocsAction,
    fetchDocsPageAction,
    searchCodeSamplesAction,
    listCatalogItemsAction,
    listCoursesAction,
    getCourseAction,
    listLearningPathsAction,
    getLearningPathAction,
    listModulesAction,
    getModuleAction,
    getUnitAction,
    listCertificationsAction,
    getCertificationAction,
    listExamsAction,
    getExamAction,
    listAppliedSkillsAction,
    getAppliedSkillAction,
    customApiCallAction,
  ],
  triggers: [
    newCatalogItemTrigger,
    catalogItemUpdatedTrigger,
    newOrUpdatedCatalogItemTrigger,
  ],
})
