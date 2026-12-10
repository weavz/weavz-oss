import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DeputyPermanentTokenAuth = {
  baseUrl: string
  accessToken: string
}

type DeputyConnection = {
  baseUrl: string
  token: string
}

const HTTP_METHOD_OPTIONS = [
  { label: 'GET', value: 'GET' },
  { label: 'POST', value: 'POST' },
  { label: 'PUT', value: 'PUT' },
  { label: 'PATCH', value: 'PATCH' },
  { label: 'DELETE', value: 'DELETE' },
]

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function requireConfirmation(value: unknown, action: string): void {
  if (value !== true) throw new Error(`Confirm ${action} before running this action.`)
}

function normalizeBaseUrl(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('Deputy install URL is required.')
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  const url = new URL(withProtocol)
  if (url.protocol !== 'https:') throw new Error('Deputy install URL must use https.')
  if (!url.hostname.endsWith('.deputy.com')) throw new Error('Deputy install URL must be a deputy.com hostname.')
  url.pathname = url.pathname.replace(/\/api\/?.*$/, '').replace(/\/+$/, '')
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/+$/, '')
}

function normalizeApiPath(path: unknown): string {
  const value = String(path ?? '').trim()
  if (!value.startsWith('/')) throw new Error('Deputy API path must start with /.')
  if (value.includes('://')) throw new Error('Deputy API path must be relative.')
  if (!value.startsWith('/api/')) throw new Error('Deputy API path must stay under /api/.')
  return value
}

function getOAuthEndpoint(auth: unknown): unknown {
  if (!auth || typeof auth !== 'object') return undefined
  const record = auth as JsonObject
  if (typeof record.endpoint === 'string') return record.endpoint
  if (record.data && typeof record.data === 'object' && typeof (record.data as JsonObject).endpoint === 'string') return (record.data as JsonObject).endpoint
  if (record.props && typeof record.props === 'object' && typeof (record.props as JsonObject).baseUrl === 'string') return (record.props as JsonObject).baseUrl
  return undefined
}

function getDeputyConnection(auth: unknown): DeputyConnection {
  if (auth && typeof auth === 'object' && 'access_token' in auth) {
    return {
      token: oauthAccessToken(auth, 'Deputy OAuth access token'),
      baseUrl: normalizeBaseUrl(getOAuthEndpoint(auth)),
    }
  }

  const props = customAuthProps<DeputyPermanentTokenAuth>(auth, 'Deputy permanent token authentication')
  const token = String(props.accessToken ?? '').trim()
  if (!token) throw new Error('Deputy access token is required.')
  return {
    token,
    baseUrl: normalizeBaseUrl(props.baseUrl),
  }
}

async function readDeputyResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function deputyRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: string
    query?: JsonObject
    body?: JsonObject
  } = {},
): Promise<T> {
  const connection = getDeputyConnection(auth)
  const url = new URL(`${connection.baseUrl}${normalizeApiPath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${connection.token}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readDeputyResponse(response)
  if (!response.ok) {
    throw new Error(`Deputy API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const deputyOAuth = PieceAuth.OAuth2({
  displayName: 'Deputy OAuth2',
  description: 'Connect Deputy with OAuth2. The OAuth token response must include the Deputy install endpoint.',
  required: true,
  authUrl: 'https://once.deputy.com/my/oauth/login',
  tokenUrl: 'https://once.deputy.com/my/oauth/access_token',
  scope: ['longlife_refresh_token'],
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Deputy Install URL',
      description: 'Fallback install URL, for example https://example.au.deputy.com.',
      required: false,
    }),
  },
})

const deputyPermanentTokenAuth = PieceAuth.CustomAuth({
  displayName: 'Deputy Permanent Token',
  description: 'Use a permanent access token for one Deputy install.',
  required: true,
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Deputy Install URL',
      description: 'For example https://example.au.deputy.com.',
      required: true,
    }),
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Deputy permanent or access token for the install.',
      required: true,
    }),
  },
})

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Call Deputy Who am I to validate the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return deputyRequest(context.auth, '/api/v1/me')
  },
})

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Deputy Employee resource records.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    max: Property.Number({ displayName: 'Max Records', description: 'Deputy generally caps list responses at 500 records.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, '/api/v1/resource/Employee', {
      query: compact({ start: props.start, max: props.max }),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Deputy Employee resource record.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, `/api/v1/resource/Employee/${encodeSegment(props.employee_id)}`)
  },
})

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Deputy Company resource records, which represent locations.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    max: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, '/api/v1/resource/Company', {
      query: compact({ start: props.start, max: props.max }),
    })
  },
})

const listOperationalUnitsAction = createAction({
  name: 'list_operational_units',
  displayName: 'List Operational Units',
  description: 'List Deputy OperationalUnit resource records.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    max: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, '/api/v1/resource/OperationalUnit', {
      query: compact({ start: props.start, max: props.max }),
    })
  },
})

const queryResourceAction = createAction({
  name: 'query_resource',
  displayName: 'Query Resource',
  description: 'Run a Deputy Resource API QUERY request for an allowed resource.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({
      displayName: 'Resource',
      required: true,
      options: {
        options: [
          { label: 'Employee', value: 'Employee' },
          { label: 'Company', value: 'Company' },
          { label: 'OperationalUnit', value: 'OperationalUnit' },
          { label: 'Roster', value: 'Roster' },
          { label: 'Timesheet', value: 'Timesheet' },
          { label: 'Leave', value: 'Leave' },
          { label: 'Webhook', value: 'Webhook' },
        ],
      },
    }),
    query: Property.Json({ displayName: 'Query', description: 'Deputy QUERY payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = parseJsonObject(props.query, 'Query')
    return deputyRequest(context.auth, `/api/v1/resource/${encodeSegment(props.resource)}/QUERY`, {
      method: 'POST',
      body: query,
    })
  },
})

const listRostersAction = createAction({
  name: 'list_rosters',
  displayName: 'List Rosters',
  description: 'Query Deputy Roster resource records.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query', description: 'Optional Deputy Roster QUERY payload.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, '/api/v1/resource/Roster/QUERY', {
      method: 'POST',
      body: parseJsonObject(props.query, 'Query') ?? {},
    })
  },
})

const listTimesheetsAction = createAction({
  name: 'list_timesheets',
  displayName: 'List Timesheets',
  description: 'Query Deputy Timesheet resource records.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query', description: 'Optional Deputy Timesheet QUERY payload.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return deputyRequest(context.auth, '/api/v1/resource/Timesheet/QUERY', {
      method: 'POST',
      body: parseJsonObject(props.query, 'Query') ?? {},
    })
  },
})

const createResourceAction = createAction({
  name: 'create_resource',
  displayName: 'Create Resource',
  description: 'Create a Deputy resource record with an explicit resource and JSON payload.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({
      displayName: 'Resource',
      required: true,
      options: {
        options: [
          { label: 'Employee', value: 'Employee' },
          { label: 'Company', value: 'Company' },
          { label: 'OperationalUnit', value: 'OperationalUnit' },
          { label: 'Roster', value: 'Roster' },
          { label: 'Webhook', value: 'Webhook' },
        ],
      },
    }),
    data: Property.Json({ displayName: 'Resource Data', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'resource creation')
    return deputyRequest(context.auth, `/api/v1/resource/${encodeSegment(props.resource)}`, {
      method: 'POST',
      body: parseJsonObject(props.data, 'Resource data'),
    })
  },
})

const deleteResourceAction = createAction({
  name: 'delete_resource',
  displayName: 'Delete Resource',
  description: 'Delete one Deputy resource record by resource name and ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({
      displayName: 'Resource',
      required: true,
      options: {
        options: [
          { label: 'Employee', value: 'Employee' },
          { label: 'Company', value: 'Company' },
          { label: 'OperationalUnit', value: 'OperationalUnit' },
          { label: 'Roster', value: 'Roster' },
          { label: 'Timesheet', value: 'Timesheet' },
          { label: 'Leave', value: 'Leave' },
          { label: 'Webhook', value: 'Webhook' },
        ],
      },
    }),
    resource_id: Property.ShortText({ displayName: 'Resource ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'resource deletion')
    return deputyRequest(context.auth, `/api/v1/resource/${encodeSegment(props.resource)}/${encodeSegment(props.resource_id)}`, {
      method: 'DELETE',
    })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Deputy Webhook resource for a topic and callback URL.',
  requireAuth: true,
  props: {
    topic: Property.ShortText({ displayName: 'Topic', description: 'For example Employee.Update or Timesheet.Insert.', required: true }),
    address: Property.ShortText({ displayName: 'Address', description: 'Webhook callback URL.', required: true }),
    headers: Property.Json({ displayName: 'Headers', required: false }),
    filters: Property.Json({ displayName: 'Filters', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Webhook Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'webhook creation')
    return deputyRequest(context.auth, '/api/v1/resource/Webhook', {
      method: 'POST',
      body: compact({
        Topic: props.topic,
        Address: props.address,
        Type: 'URL',
        Headers: parseJsonObject(props.headers, 'Headers'),
        Filters: parseJsonObject(props.filters, 'Filters'),
        Enabled: props.enabled !== false,
      }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a scoped custom call under the Deputy /api path.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, options: { options: HTTP_METHOD_OPTIONS } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /api, for example /api/v1/me.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET')
    if (method !== 'GET') requireConfirmation(props.confirm, `custom ${method} API call`)
    return deputyRequest(context.auth, String(props.path), {
      method,
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

function deputyWebhookTopic(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as JsonObject
  return String(record.Topic ?? record.topic ?? record.event ?? record.Event ?? '').trim()
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Deputy webhook payloads. Create the webhook in Deputy with the Create Webhook action.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    topic: Property.ShortText({ displayName: 'Topic Filter', required: false }),
  },
  sampleData: { Topic: 'Employee.Update', Id: 123 },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const expected = String(props.topic ?? '').trim()
    const actual = deputyWebhookTopic(context.payload.body)
    if (!expected || actual === expected) return [context.payload.body]
    return []
  },
})

function topicTrigger(name: string, displayName: string, topics: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Deputy webhook payloads for ${topics.join(', ')}.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const topic = deputyWebhookTopic(context.payload.body)
      if (!topic || topics.includes(topic)) return [context.payload.body]
      return []
    },
  })
}

const employeeUpdatedTrigger = topicTrigger('employee_updated', 'Employee Updated', ['Employee.Update', 'Employee.Save'], { Topic: 'Employee.Update', Id: 123 })
const timesheetInsertedTrigger = topicTrigger('timesheet_inserted', 'Timesheet Inserted', ['Timesheet.Insert', 'Timesheet.Save'], { Topic: 'Timesheet.Insert', Id: 456 })
const rosterUpdatedTrigger = topicTrigger('roster_updated', 'Roster Updated', ['Roster.Update', 'Roster.Save'], { Topic: 'Roster.Update', Id: 789 })

export const deputy = createPiece({
  displayName: 'Deputy',
  description: 'Manage Deputy employees, locations, rosters, timesheets, Resource API records, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/deputy.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES, PieceCategory.PRODUCTIVITY],
  auth: [deputyOAuth, deputyPermanentTokenAuth],
  actions: [
    validateConnectionAction,
    listEmployeesAction,
    getEmployeeAction,
    listLocationsAction,
    listOperationalUnitsAction,
    queryResourceAction,
    listRostersAction,
    listTimesheetsAction,
    createResourceAction,
    deleteResourceAction,
    createWebhookAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    employeeUpdatedTrigger,
    timesheetInsertedTrigger,
    rosterUpdatedTrigger,
  ],
})
