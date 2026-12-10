import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type PostmanConnection = {
  apiKey: string
  region?: 'us' | 'eu'
  apiBaseUrl?: string
}

type PostmanAuthValue = string | PostmanConnection | { props?: PostmanConnection }

type RequestBody = Record<string, unknown> | unknown[]

const US_BASE_URL = 'https://api.getpostman.com'
const EU_BASE_URL = 'https://api.eu.postman.com'
const COLLECTION_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

const authMarkdown = `
## Postman API Setup

Create a Postman API key from your Postman account settings and paste it here.

For EU Enterprise accounts, select the EU region or provide the EU API base URL.
`

export const postmanAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Postman API key. Sent as the X-API-Key request header.',
      required: true,
    }),
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: false,
      defaultValue: 'us',
      options: {
        options: [
          { label: 'US', value: 'us' },
          { label: 'EU', value: 'eu' },
        ],
      },
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'Custom API Base URL',
      description: 'Optional override, for example https://api.eu.postman.com',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      const response = await fetch(`${baseUrl(connection)}/me`, {
        method: 'GET',
        headers: requestHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `Postman API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Postman API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): PostmanConnection {
  if (typeof auth === 'string') return { apiKey: auth, region: 'us' }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: PostmanConnection }).props
    : auth as PostmanConnection | undefined
  if (!value?.apiKey) throw new Error('Postman API key is required.')
  return value
}

function baseUrl(auth: PostmanConnection): string {
  if (auth.apiBaseUrl) return auth.apiBaseUrl.replace(/\/+$/, '')
  return auth.region === 'eu' ? EU_BASE_URL : US_BASE_URL
}

function requestHeaders(auth: PostmanConnection, hasBody = false): Record<string, string> {
  return {
    'X-API-Key': auth.apiKey,
    Accept: 'application/json',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
  }
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function arrayValue(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}

function collectionBody(props: {
  name?: string
  description?: string
  collection?: Record<string, unknown>
  items?: unknown[]
  variables?: unknown[]
  auth?: unknown
  events?: unknown[]
}) {
  if (props.collection) return { collection: props.collection }
  if (!props.name) throw new Error('Collection name is required when a full collection object is not provided.')
  return {
    collection: cleanBody({
      info: cleanBody({
        name: props.name,
        description: props.description,
        schema: COLLECTION_SCHEMA,
      }),
      item: props.items ?? [],
      variable: props.variables,
      auth: props.auth,
      event: props.events,
    }),
  }
}

function environmentBody(props: {
  name?: string
  values?: unknown[]
  environment?: Record<string, unknown>
}) {
  if (props.environment) return { environment: props.environment }
  if (!props.name) throw new Error('Environment name is required when a full environment object is not provided.')
  return {
    environment: cleanBody({
      name: props.name,
      values: props.values ?? [],
    }),
  }
}

async function postmanRequest(
  auth: PostmanConnection,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
) {
  if (!path.startsWith('/')) throw new Error('Postman API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: requestHeaders(auth, hasBody),
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Postman API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function listItems(data: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  if (!object) return []
  for (const key of keys) {
    const value = object[key]
    if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function timestampOf(item: Record<string, unknown>): string {
  const raw = item.updatedAt ?? item.updated_at ?? item.lastUpdated ?? item.modifiedAt ?? item.createdAt ?? item.created_at
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number') return new Date(raw).toISOString()
  return ''
}

function idOf(item: Record<string, unknown>, fallback: string): string {
  const value = item.uid ?? item.id ?? item._postman_id ?? item.name
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>, prefix: string): string {
  const id = body.id ?? body.uid ?? body.runId ?? body.collection_uid ?? body.collection_id ?? body.monitor_uid ?? body.monitor_id
  const timestamp = body.timestamp ?? body.time ?? body.startedAt ?? body.finishedAt ?? body.createdAt
  return String(id ? `${prefix}:${id}:${timestamp ?? ''}` : `${prefix}:${JSON.stringify(body).slice(0, 200)}`)
}

const getAuthenticatedUserAction = createAction({
  name: 'get_authenticated_user',
  displayName: 'Get Authenticated User',
  description: 'Get the user associated with the Postman API key',
  requireAuth: true,
  props: {},
  async run(context) {
    return postmanRequest(getAuth(context.auth), '/me')
  },
})

const listWorkspacesAction = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List workspaces accessible to the authenticated user',
  requireAuth: true,
  props: {},
  async run(context) {
    return postmanRequest(getAuth(context.auth), '/workspaces')
  },
})

const getWorkspaceAction = createAction({
  name: 'get_workspace',
  displayName: 'Get Workspace',
  description: 'Get a Postman workspace by ID',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId: string }
    return postmanRequest(getAuth(context.auth), `/workspaces/${encodeSegment(workspaceId)}`)
  },
})

const createWorkspaceAction = createAction({
  name: 'create_workspace',
  displayName: 'Create Workspace',
  description: 'Create a Postman workspace',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'team',
      options: {
        options: [
          { label: 'Team', value: 'team' },
          { label: 'Personal', value: 'personal' },
          { label: 'Private', value: 'private' },
        ],
      },
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; type: string; description?: string }
    return postmanRequest(getAuth(context.auth), '/workspaces', 'POST', {
      workspace: cleanBody({ name: props.name, type: props.type, description: props.description }),
    })
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Postman collections, optionally scoped to a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId?: string }
    return postmanRequest(getAuth(context.auth), '/collections', 'GET', undefined, { workspace: workspaceId })
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get a Postman collection by UID',
  requireAuth: true,
  props: {
    collectionUid: Property.ShortText({ displayName: 'Collection UID', required: true }),
  },
  async run(context) {
    const { collectionUid } = context.propsValue as unknown as { collectionUid: string }
    return postmanRequest(getAuth(context.auth), `/collections/${encodeSegment(collectionUid)}`)
  },
})

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Postman collection from a full collection object or generated v2.1 structure',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', description: 'Optional workspace query parameter', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    items: Property.Array({ displayName: 'Items', description: 'Postman collection item array', required: false }),
    variables: Property.Array({ displayName: 'Variables', required: false }),
    authConfig: Property.Object({ displayName: 'Collection Auth', required: false }),
    events: Property.Array({ displayName: 'Events', description: 'Collection event scripts', required: false }),
    collection: Property.Object({ displayName: 'Full Collection Object', description: 'Overrides the generated collection body when provided', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      workspaceId?: string
      name?: string
      description?: string
      items?: unknown[]
      variables?: unknown[]
      authConfig?: unknown
      events?: unknown[]
      collection?: Record<string, unknown>
    }
    return postmanRequest(getAuth(context.auth), '/collections', 'POST', collectionBody({
      name: props.name,
      description: props.description,
      items: arrayValue(props.items),
      variables: arrayValue(props.variables),
      auth: props.authConfig,
      events: arrayValue(props.events),
      collection: objectValue(props.collection),
    }), { workspace: props.workspaceId })
  },
})

const updateCollectionAction = createAction({
  name: 'update_collection',
  displayName: 'Update Collection',
  description: 'Replace a Postman collection with an updated collection object',
  requireAuth: true,
  props: {
    collectionUid: Property.ShortText({ displayName: 'Collection UID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    items: Property.Array({ displayName: 'Items', required: false }),
    variables: Property.Array({ displayName: 'Variables', required: false }),
    authConfig: Property.Object({ displayName: 'Collection Auth', required: false }),
    events: Property.Array({ displayName: 'Events', required: false }),
    collection: Property.Object({ displayName: 'Full Collection Object', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      collectionUid: string
      name?: string
      description?: string
      items?: unknown[]
      variables?: unknown[]
      authConfig?: unknown
      events?: unknown[]
      collection?: Record<string, unknown>
    }
    return postmanRequest(getAuth(context.auth), `/collections/${encodeSegment(props.collectionUid)}`, 'PUT', collectionBody({
      name: props.name,
      description: props.description,
      items: arrayValue(props.items),
      variables: arrayValue(props.variables),
      auth: props.authConfig,
      events: arrayValue(props.events),
      collection: objectValue(props.collection),
    }))
  },
})

const deleteCollectionAction = createAction({
  name: 'delete_collection',
  displayName: 'Delete Collection',
  description: 'Delete a Postman collection by UID',
  requireAuth: true,
  props: {
    collectionUid: Property.ShortText({ displayName: 'Collection UID', required: true }),
  },
  async run(context) {
    const { collectionUid } = context.propsValue as unknown as { collectionUid: string }
    return postmanRequest(getAuth(context.auth), `/collections/${encodeSegment(collectionUid)}`, 'DELETE')
  },
})

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List Postman environments, optionally scoped to a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId?: string }
    return postmanRequest(getAuth(context.auth), '/environments', 'GET', undefined, { workspace: workspaceId })
  },
})

const getEnvironmentAction = createAction({
  name: 'get_environment',
  displayName: 'Get Environment',
  description: 'Get a Postman environment by UID',
  requireAuth: true,
  props: {
    environmentUid: Property.ShortText({ displayName: 'Environment UID', required: true }),
  },
  async run(context) {
    const { environmentUid } = context.propsValue as unknown as { environmentUid: string }
    return postmanRequest(getAuth(context.auth), `/environments/${encodeSegment(environmentUid)}`)
  },
})

const createEnvironmentAction = createAction({
  name: 'create_environment',
  displayName: 'Create Environment',
  description: 'Create a Postman environment in a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    values: Property.Array({ displayName: 'Variables', description: 'Array of { key, value, type, enabled } entries', required: false }),
    environment: Property.Object({ displayName: 'Full Environment Object', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { workspaceId?: string; name?: string; values?: unknown[]; environment?: Record<string, unknown> }
    return postmanRequest(getAuth(context.auth), '/environments', 'POST', environmentBody({
      name: props.name,
      values: arrayValue(props.values),
      environment: objectValue(props.environment),
    }), { workspace: props.workspaceId })
  },
})

const updateEnvironmentAction = createAction({
  name: 'update_environment',
  displayName: 'Update Environment',
  description: 'Replace a Postman environment',
  requireAuth: true,
  props: {
    environmentUid: Property.ShortText({ displayName: 'Environment UID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    values: Property.Array({ displayName: 'Variables', required: false }),
    environment: Property.Object({ displayName: 'Full Environment Object', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environmentUid: string; name?: string; values?: unknown[]; environment?: Record<string, unknown> }
    return postmanRequest(getAuth(context.auth), `/environments/${encodeSegment(props.environmentUid)}`, 'PUT', environmentBody({
      name: props.name,
      values: arrayValue(props.values),
      environment: objectValue(props.environment),
    }))
  },
})

const deleteEnvironmentAction = createAction({
  name: 'delete_environment',
  displayName: 'Delete Environment',
  description: 'Delete a Postman environment by UID',
  requireAuth: true,
  props: {
    environmentUid: Property.ShortText({ displayName: 'Environment UID', required: true }),
  },
  async run(context) {
    const { environmentUid } = context.propsValue as unknown as { environmentUid: string }
    return postmanRequest(getAuth(context.auth), `/environments/${encodeSegment(environmentUid)}`, 'DELETE')
  },
})

const listMonitorsAction = createAction({
  name: 'list_monitors',
  displayName: 'List Monitors',
  description: 'List Postman monitors',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId?: string }
    return postmanRequest(getAuth(context.auth), '/monitors', 'GET', undefined, { workspace: workspaceId })
  },
})

const getMonitorAction = createAction({
  name: 'get_monitor',
  displayName: 'Get Monitor',
  description: 'Get a Postman monitor by UID',
  requireAuth: true,
  props: {
    monitorUid: Property.ShortText({ displayName: 'Monitor UID', required: true }),
  },
  async run(context) {
    const { monitorUid } = context.propsValue as unknown as { monitorUid: string }
    return postmanRequest(getAuth(context.auth), `/monitors/${encodeSegment(monitorUid)}`)
  },
})

const runMonitorAction = createAction({
  name: 'run_monitor',
  displayName: 'Run Monitor',
  description: 'Run a Postman monitor and optionally return immediately for async execution',
  requireAuth: true,
  props: {
    monitorUid: Property.ShortText({ displayName: 'Monitor UID', required: true }),
    asyncRun: Property.Checkbox({ displayName: 'Run Asynchronously', description: 'Adds async=true to the run request', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { monitorUid: string; asyncRun?: boolean }
    return postmanRequest(getAuth(context.auth), `/monitors/${encodeSegment(props.monitorUid)}/run`, 'POST', undefined, {
      async: props.asyncRun ? 'true' : undefined,
    })
  },
})

const listApisAction = createAction({
  name: 'list_apis',
  displayName: 'List APIs',
  description: 'List APIs in Postman API Builder',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId?: string }
    return postmanRequest(getAuth(context.auth), '/apis', 'GET', undefined, { workspace: workspaceId })
  },
})

const getApiAction = createAction({
  name: 'get_api',
  displayName: 'Get API',
  description: 'Get a Postman API by ID',
  requireAuth: true,
  props: {
    apiId: Property.ShortText({ displayName: 'API ID', required: true }),
  },
  async run(context) {
    const { apiId } = context.propsValue as unknown as { apiId: string }
    return postmanRequest(getAuth(context.auth), `/apis/${encodeSegment(apiId)}`)
  },
})

const listApiVersionsAction = createAction({
  name: 'list_api_versions',
  displayName: 'List API Versions',
  description: 'List versions for a Postman API',
  requireAuth: true,
  props: {
    apiId: Property.ShortText({ displayName: 'API ID', required: true }),
  },
  async run(context) {
    const { apiId } = context.propsValue as unknown as { apiId: string }
    return postmanRequest(getAuth(context.auth), `/apis/${encodeSegment(apiId)}/versions`)
  },
})

const listMockServersAction = createAction({
  name: 'list_mock_servers',
  displayName: 'List Mock Servers',
  description: 'List Postman mock servers',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId?: string }
    return postmanRequest(getAuth(context.auth), '/mocks', 'GET', undefined, { workspace: workspaceId })
  },
})

const getMockServerAction = createAction({
  name: 'get_mock_server',
  displayName: 'Get Mock Server',
  description: 'Get a Postman mock server by UID',
  requireAuth: true,
  props: {
    mockUid: Property.ShortText({ displayName: 'Mock Server UID', required: true }),
  },
  async run(context) {
    const { mockUid } = context.propsValue as unknown as { mockUid: string }
    return postmanRequest(getAuth(context.auth), `/mocks/${encodeSegment(mockUid)}`)
  },
})

const createCollectionWebhookAction = createAction({
  name: 'create_collection_webhook',
  displayName: 'Create Collection Webhook',
  description: 'Create a Postman webhook URL that triggers a collection run with a custom payload',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    collectionUid: Property.ShortText({ displayName: 'Collection UID', required: true }),
    environmentUid: Property.ShortText({ displayName: 'Environment UID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      workspaceId?: string
      name: string
      collectionUid: string
      environmentUid?: string
    }
    return postmanRequest(getAuth(context.auth), '/webhooks', 'POST', {
      webhook: cleanBody({
        name: props.name,
        collection: props.collectionUid,
        environment: props.environmentUid,
      }),
    }, { workspace: props.workspaceId })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom request to the Postman API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path such as /collections or /monitors/{id}/run', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Object({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      method: string
      path: string
      queryParams?: Record<string, unknown>
      body?: Record<string, unknown>
    }
    return postmanRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, props.queryParams)
  },
})

const collectionChangedTrigger = createTrigger({
  name: 'collection_changed',
  displayName: 'Collection Changed',
  description: 'Poll Postman collections and trigger when a collection appears or its update timestamp changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  },
  sampleData: {
    uid: '12345678-collection',
    name: 'Public API tests',
    updatedAt: '2026-06-08T10:00:00Z',
    _dedupe_key: '12345678-collection:2026-06-08T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.delete('collectionState')
  },
  async onDisable(context) {
    await context.store.delete('collectionState')
  },
  async run(context) {
    const props = context.propsValue as unknown as { workspaceId?: string }
    const response = await postmanRequest(getAuth(context.auth), '/collections', 'GET', undefined, { workspace: props.workspaceId })
    const collections = listItems(response, ['collections'])
    const previous = await context.store.get('collectionState') as Record<string, string> | null
    const next: Record<string, string> = {}
    const events: Record<string, unknown>[] = []

    collections.forEach((collection, index) => {
      const id = idOf(collection, `collection-${index}`)
      const timestamp = timestampOf(collection) || JSON.stringify(collection)
      next[id] = timestamp
      if (previous && previous[id] !== timestamp) {
        events.push({
          ...collection,
          _dedupe_key: `${id}:${timestamp}`,
          _change_type: previous[id] ? 'updated' : 'created',
        })
      }
    })

    await context.store.put('collectionState', next)
    return events
  },
})

const monitorRunCompletedTrigger = createTrigger({
  name: 'monitor_run_completed',
  displayName: 'Monitor Run Completed',
  description: 'Poll one or more monitors and trigger when their latest run changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
    monitorUid: Property.ShortText({ displayName: 'Monitor UID', description: 'Optional single monitor to watch. Omit to watch all listed monitors.', required: false }),
  },
  sampleData: {
    uid: '12345678-monitor',
    name: 'Production API monitor',
    lastRun: { status: 'success', finishedAt: '2026-06-08T10:00:00Z' },
    _dedupe_key: '12345678-monitor:2026-06-08T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.delete('monitorRunState')
  },
  async onDisable(context) {
    await context.store.delete('monitorRunState')
  },
  async run(context) {
    const props = context.propsValue as unknown as { workspaceId?: string; monitorUid?: string }
    const auth = getAuth(context.auth)
    const response = props.monitorUid
      ? await postmanRequest(auth, `/monitors/${encodeSegment(props.monitorUid)}`)
      : await postmanRequest(auth, '/monitors', 'GET', undefined, { workspace: props.workspaceId })
    const monitors = props.monitorUid
      ? [objectValue((objectValue(response) ?? {}).monitor) ?? objectValue(response)].filter((item): item is Record<string, unknown> => Boolean(item))
      : listItems(response, ['monitors'])
    const previous = await context.store.get('monitorRunState') as Record<string, string> | null
    const next: Record<string, string> = {}
    const events: Record<string, unknown>[] = []

    monitors.forEach((monitor, index) => {
      const id = idOf(monitor, `monitor-${index}`)
      const lastRun = objectValue(monitor.lastRun) ?? objectValue(monitor.last_run)
      const timestamp = lastRun
        ? String(lastRun.finishedAt ?? lastRun.finished_at ?? lastRun.startedAt ?? lastRun.started_at ?? lastRun.id ?? JSON.stringify(lastRun))
        : timestampOf(monitor) || JSON.stringify(monitor)
      next[id] = timestamp
      if (previous && previous[id] !== timestamp) {
        events.push({
          ...monitor,
          _dedupe_key: `${id}:${timestamp}`,
        })
      }
    })

    await context.store.put('monitorRunState', next)
    return events
  },
})

const collectionBackupWebhookTrigger = createTrigger({
  name: 'collection_backup_webhook',
  displayName: 'Collection Backup Webhook',
  description: 'Receive collection backup custom webhook payloads configured in Postman',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    collectionUid: Property.ShortText({ displayName: 'Collection UID', description: 'Optional collection UID filter', required: false }),
  },
  sampleData: {
    collection: { info: { name: 'Public API tests' } },
    _dedupe_key: 'collection_backup:12345678-collection',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { collectionUid?: string }
    const body = webhookBody(context)
    const collection = objectValue(body.collection)
    const collectionUid = String(body.collection_uid ?? body.collection_id ?? collection?.uid ?? collection?.id ?? '')
    if (props.collectionUid && collectionUid !== props.collectionUid) return []
    return [{
      ...body,
      _dedupe_key: webhookDedupeKey(body, 'collection_backup'),
    }]
  },
})

const monitorResultWebhookTrigger = createTrigger({
  name: 'monitor_result_webhook',
  displayName: 'Monitor Result Webhook',
  description: 'Receive monitor result custom webhook payloads configured in Postman',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    monitorUid: Property.ShortText({ displayName: 'Monitor UID', description: 'Optional monitor UID filter', required: false }),
  },
  sampleData: {
    collection_name: 'Production API tests',
    metrics: { errors: 0, failedTests: 0 },
    _dedupe_key: 'monitor_result:12345678-monitor:2026-06-08T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { monitorUid?: string }
    const body = webhookBody(context)
    const monitorUid = String(body.monitor_uid ?? body.monitor_id ?? body.monitorUid ?? '')
    if (props.monitorUid && monitorUid !== props.monitorUid) return []
    return [{
      ...body,
      _dedupe_key: webhookDedupeKey(body, 'monitor_result'),
    }]
  },
})

export const postman = createPiece({
  displayName: 'Postman',
  description: 'Manage Postman workspaces, collections, environments, monitors, APIs, mocks, and webhooks',
  logoUrl: 'https://cdn.activepieces.com/pieces/postman.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: postmanAuth,
  actions: [
    getAuthenticatedUserAction,
    listWorkspacesAction,
    getWorkspaceAction,
    createWorkspaceAction,
    listCollectionsAction,
    getCollectionAction,
    createCollectionAction,
    updateCollectionAction,
    deleteCollectionAction,
    listEnvironmentsAction,
    getEnvironmentAction,
    createEnvironmentAction,
    updateEnvironmentAction,
    deleteEnvironmentAction,
    listMonitorsAction,
    getMonitorAction,
    runMonitorAction,
    listApisAction,
    getApiAction,
    listApiVersionsAction,
    listMockServersAction,
    getMockServerAction,
    createCollectionWebhookAction,
    customApiCallAction,
  ],
  triggers: [
    collectionChangedTrigger,
    monitorRunCompletedTrigger,
    collectionBackupWebhookTrigger,
    monitorResultWebhookTrigger,
  ],
})
