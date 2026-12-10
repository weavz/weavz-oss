import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type AivenAuth = {
  apiToken?: string
  baseUrl?: string
}

type AivenRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const AIVEN_BASE_URL = 'https://api.aiven.io/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeAivenBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : AIVEN_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('Aiven API base URL must start with https://.')
    }
    if (url.hostname.toLowerCase() !== 'api.aiven.io') {
      throw new Error('Aiven API base URL must use api.aiven.io.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Aiven API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/v1') {
      throw new Error('Aiven API base URL must end at /v1.')
    }
    return `${url.origin}/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Aiven API base URL')) throw error
    throw new Error('Aiven API base URL must be a valid URL, for example https://api.aiven.io/v1.')
  }
}

function aivenAuth(authInput: unknown): { apiToken: string; baseUrl: string } {
  const auth = customAuthProps<AivenAuth>(authInput, 'Aiven authentication')
  if (typeof auth.apiToken !== 'string' || !auth.apiToken.trim()) {
    throw new Error('Aiven API token is required.')
  }
  return {
    apiToken: auth.apiToken.trim(),
    baseUrl: normalizeAivenBaseUrl(auth.baseUrl),
  }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function aivenUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Aiven API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== 'https://api.aiven.io' || !url.pathname.startsWith('/v1/')) {
    throw new Error('Aiven API path escaped the /v1 boundary.')
  }
  appendQuery(url, query)
  return url
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function aivenRequest(authInput: unknown, path: string, options: AivenRequestOptions = {}): Promise<unknown> {
  const auth = aivenAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(aivenUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `aivenv1 ${auth.apiToken}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Aiven API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function projectServicePath(project: string, serviceName?: string): string {
  const base = `/project/${encodePathPart(project, 'Project')}/service`
  return serviceName ? `${base}/${encodePathPart(serviceName, 'Service Name')}` : base
}

function responseItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value)) {
    for (const key of ['events', 'services', 'logs', 'data']) {
      const items = value[key]
      if (Array.isArray(items)) return items
    }
  }
  return []
}

function eventSignature(value: unknown): string {
  if (isRecord(value)) {
    const compact: JsonObject = {}
    for (const key of ['event_id', 'id', 'time', 'timestamp', 'actor', 'event_type', 'object_id', 'service_name', 'project']) {
      if (hasValue(value[key])) compact[key] = value[key]
    }
    if (Object.keys(compact).length > 0) return JSON.stringify(compact)
  }
  return JSON.stringify(value)
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Aiven projects accessible to the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return aivenRequest(context.auth, '/project')
  },
})

const listCloudsAction = createAction({
  name: 'list_clouds',
  displayName: 'List Clouds',
  description: 'List Aiven cloud providers and regions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return aivenRequest(context.auth, '/clouds')
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List services in an Aiven project.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    return aivenRequest(context.auth, projectServicePath(project))
  },
})

const getServiceAction = createAction({
  name: 'get_service',
  displayName: 'Get Service',
  description: 'Get an Aiven service by project and service name.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
  },
  async run(context) {
    const { project, serviceName } = context.propsValue as { project: string; serviceName: string }
    return aivenRequest(context.auth, projectServicePath(project, serviceName))
  },
})

const createServiceAction = createAction({
  name: 'create_service',
  displayName: 'Create Service',
  description: 'Create a new Aiven service. This can provision paid infrastructure.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
    serviceType: Property.ShortText({ displayName: 'Service Type', description: 'For example pg, kafka, redis, clickhouse, opensearch, or mysql.', required: true }),
    cloud: Property.ShortText({ displayName: 'Cloud', description: 'Aiven cloud region, for example aws-us-east-1.', required: true }),
    plan: Property.ShortText({ displayName: 'Plan', required: true }),
    diskSpaceMb: Property.Number({ displayName: 'Disk Space MB', required: false }),
    terminationProtection: Property.Checkbox({ displayName: 'Termination Protection', required: false, defaultValue: true }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional service tags as a JSON object.', required: false }),
    userConfig: Property.Json({ displayName: 'User Config', description: 'Optional Aiven service user_config JSON object.', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      project: string
      serviceName: string
      serviceType: string
      cloud: string
      plan: string
      diskSpaceMb?: number
      terminationProtection?: boolean
      tags?: unknown
      userConfig?: unknown
      confirmCreate?: boolean
    }
    requireConfirmation(props.confirmCreate, 'Confirm Create must be checked to provision an Aiven service.')
    const body: JsonObject = {
      service_name: props.serviceName,
      service_type: props.serviceType,
      cloud: props.cloud,
      plan: props.plan,
      termination_protection: props.terminationProtection !== false,
    }
    if (props.diskSpaceMb !== undefined) body.disk_space_mb = clampInteger(props.diskSpaceMb, Number(props.diskSpaceMb), 1, 16_000_000)
    const tags = parseJsonObject(props.tags, 'Tags')
    if (Object.keys(tags).length > 0) body.tags = tags
    const userConfig = parseJsonObject(props.userConfig, 'User Config')
    if (Object.keys(userConfig).length > 0) body.user_config = userConfig
    return aivenRequest(context.auth, projectServicePath(props.project), { method: 'POST', body })
  },
})

const updateServiceAction = createAction({
  name: 'update_service',
  displayName: 'Update Service',
  description: 'Update an Aiven service using a documented ServiceUpdate JSON body.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
    update: Property.Json({ displayName: 'Update Body', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { project, serviceName, update, confirmUpdate } = context.propsValue as {
      project: string
      serviceName: string
      update: unknown
      confirmUpdate?: boolean
    }
    requireConfirmation(confirmUpdate, 'Confirm Update must be checked to update an Aiven service.')
    const body = parseJsonObject(update, 'Update Body')
    if (Object.keys(body).length === 0) throw new Error('Update Body must include at least one field.')
    return aivenRequest(context.auth, projectServicePath(project, serviceName), { method: 'PUT', body })
  },
})

const terminateServiceAction = createAction({
  name: 'terminate_service',
  displayName: 'Terminate Service',
  description: 'Terminate an Aiven service by exact project and service name.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
    confirmServiceName: Property.ShortText({ displayName: 'Confirm Service Name', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Termination', required: true, defaultValue: false }),
  },
  async run(context) {
    const { project, serviceName, confirmServiceName, confirmDelete } = context.propsValue as {
      project: string
      serviceName: string
      confirmServiceName: string
      confirmDelete?: boolean
    }
    requireConfirmation(confirmDelete, 'Confirm Termination must be checked to terminate an Aiven service.')
    if (confirmServiceName !== serviceName) {
      throw new Error('Confirm Service Name must exactly match Service Name.')
    }
    return aivenRequest(context.auth, projectServicePath(project, serviceName), { method: 'DELETE' })
  },
})

const listProjectEventsAction = createAction({
  name: 'list_project_events',
  displayName: 'List Project Events',
  description: 'List the audit/event log for an Aiven project.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    return aivenRequest(context.auth, `/project/${encodePathPart(project, 'Project')}/events`)
  },
})

const listServiceLogsAction = createAction({
  name: 'list_service_logs',
  displayName: 'List Service Logs',
  description: 'Fetch recent Aiven service logs with a bounded limit.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.ShortText({ displayName: 'Offset', description: 'Opaque Aiven log offset.', required: false }),
    severity: Property.StaticDropdown({
      displayName: 'Minimum Severity',
      required: false,
      options: {
        options: [
          { label: 'Emergency', value: 'emerg' },
          { label: 'Alert', value: 'alert' },
          { label: 'Critical', value: 'crit' },
          { label: 'Error', value: 'err' },
          { label: 'Warning', value: 'warning' },
          { label: 'Notice', value: 'notice' },
          { label: 'Info', value: 'info' },
          { label: 'Debug', value: 'debug' },
        ],
      },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'desc',
      options: {
        options: [
          { label: 'Newest First', value: 'desc' },
          { label: 'Oldest First', value: 'asc' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      project: string
      serviceName: string
      limit?: number
      offset?: string
      severity?: string
      sortOrder?: string
    }
    return aivenRequest(context.auth, `${projectServicePath(props.project, props.serviceName)}/logs`, {
      method: 'POST',
      body: {
        limit: clampInteger(props.limit, 100, 1, 500),
        ...(props.offset ? { offset: props.offset } : {}),
        ...(props.severity ? { severity: props.severity } : {}),
        sort_order: props.sortOrder || 'desc',
      },
    })
  },
})

const fetchServiceMetricsAction = createAction({
  name: 'fetch_service_metrics',
  displayName: 'Fetch Service Metrics',
  description: 'Fetch Aiven service metrics for a documented time period.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    serviceName: Property.ShortText({ displayName: 'Service Name', required: true }),
    period: Property.StaticDropdown({
      displayName: 'Period',
      required: true,
      defaultValue: 'hour',
      options: {
        options: [
          { label: 'Hour', value: 'hour' },
          { label: 'Day', value: 'day' },
          { label: 'Week', value: 'week' },
          { label: 'Month', value: 'month' },
          { label: 'Year', value: 'year' },
        ],
      },
    }),
    kafkaTopicName: Property.ShortText({ displayName: 'Kafka Topic Name', required: false }),
  },
  async run(context) {
    const { project, serviceName, period, kafkaTopicName } = context.propsValue as {
      project: string
      serviceName: string
      period: string
      kafkaTopicName?: string
    }
    return aivenRequest(context.auth, `${projectServicePath(project, serviceName)}/metrics`, {
      method: 'POST',
      body: {
        period,
        ...(kafkaTopicName ? { kafka_topic_name: kafkaTopicName } : {}),
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to the Aiven v1 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /v1, for example /project/my-project/service.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PUT, and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, query, body, confirmMutation } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmMutation?: boolean
    }
    const normalizedMethod = method.toUpperCase()
    if (normalizedMethod !== 'GET') {
      requireConfirmation(confirmMutation, 'Confirm Mutation must be checked for non-GET Aiven custom calls.')
    }
    return aivenRequest(context.auth, path, {
      method: normalizedMethod,
      query: parseJsonObject(query, 'Query Parameters'),
      body: normalizedMethod === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const newProjectEventTrigger = createTrigger({
  name: 'new_project_event',
  displayName: 'New Project Event',
  description: 'Polls the Aiven project event log and triggers for new events after enablement.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  sampleData: {
    event_type: 'service_create',
    service_name: 'example-pg',
    timestamp: '2026-06-21T09:00:00Z',
  },
  async onEnable(context) {
    const { project } = context.propsValue as { project: string }
    const response = await aivenRequest(context.auth, `/project/${encodePathPart(project, 'Project')}/events`)
    await context.store.put(`events:${project}`, JSON.stringify(responseItems(response).map(eventSignature)))
  },
  async onDisable(context) {
    const { project } = context.propsValue as { project: string }
    await context.store.delete(`events:${project}`)
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    const response = await aivenRequest(context.auth, `/project/${encodePathPart(project, 'Project')}/events`)
    const items = responseItems(response)
    const key = `events:${project}`
    const previous = new Set(JSON.parse(((await context.store.get(key)) as string | null) ?? '[]') as string[])
    const nextSignatures = items.map(eventSignature)
    const fresh = items.filter((item, index) => !previous.has(nextSignatures[index]))
    await context.store.put(key, JSON.stringify(nextSignatures))
    return fresh
  },
})

export const aiven = createPiece({
  displayName: 'Aiven',
  description: 'Manage Aiven projects, services, logs, metrics, and project events.',
  logoUrl: 'https://weavz.io/integrations/aiven.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Aiven API Token',
    description: 'Aiven v1 API token using the Authorization: aivenv1 token scheme.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Aiven REST API base URL.',
        required: false,
        defaultValue: AIVEN_BASE_URL,
      }),
    },
  }),
  actions: [
    listProjectsAction,
    listCloudsAction,
    listServicesAction,
    getServiceAction,
    createServiceAction,
    updateServiceAction,
    terminateServiceAction,
    listProjectEventsAction,
    listServiceLogsAction,
    fetchServiceMetricsAction,
    customApiCallAction,
  ],
  triggers: [newProjectEventTrigger],
})
