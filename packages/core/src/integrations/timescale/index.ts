import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type TimescaleAuth = {
  authMode?: 'basic' | 'bearer'
  accessKey?: string
  secretKey?: string
  apiKey?: string
  projectId?: string
  baseUrl?: string
}

type TimescaleRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const TIMESCALE_BASE_URL = 'https://console.cloud.tigerdata.com/public/api/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeTimescaleBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : TIMESCALE_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('Timescale API base URL must start with https://.')
    }
    if (url.hostname.toLowerCase() !== 'console.cloud.tigerdata.com') {
      throw new Error('Timescale API base URL must use console.cloud.tigerdata.com.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Timescale API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/public/api/v1') {
      throw new Error('Timescale API base URL must end at /public/api/v1.')
    }
    return `${url.origin}/public/api/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Timescale API base URL')) throw error
    throw new Error('Timescale API base URL must be a valid URL, for example https://console.cloud.tigerdata.com/public/api/v1.')
  }
}

function timescaleAuth(authInput: unknown): { authHeader: string; projectId?: string; baseUrl: string } {
  const auth = customAuthProps<TimescaleAuth>(authInput, 'Timescale authentication')
  const authMode = auth.authMode === 'bearer' ? 'bearer' : 'basic'
  let authHeader: string
  if (authMode === 'bearer') {
    if (typeof auth.apiKey !== 'string' || !auth.apiKey.trim()) {
      throw new Error('Timescale API key is required for bearer authentication.')
    }
    authHeader = `Bearer ${auth.apiKey.trim()}`
  } else {
    if (typeof auth.accessKey !== 'string' || !auth.accessKey.trim()) {
      throw new Error('Timescale access key is required for basic authentication.')
    }
    if (typeof auth.secretKey !== 'string' || !auth.secretKey.trim()) {
      throw new Error('Timescale secret key is required for basic authentication.')
    }
    authHeader = `Basic ${btoa(`${auth.accessKey.trim()}:${auth.secretKey.trim()}`)}`
  }
  return {
    authHeader,
    projectId: typeof auth.projectId === 'string' && auth.projectId.trim() ? auth.projectId.trim() : undefined,
    baseUrl: normalizeTimescaleBaseUrl(auth.baseUrl),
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

function timescaleUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Timescale API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== 'https://console.cloud.tigerdata.com' || !url.pathname.startsWith('/public/api/v1/')) {
    throw new Error('Timescale API path escaped the /public/api/v1 boundary.')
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

function parseJsonArray(value: unknown, fieldName: string): unknown[] {
  if (value === undefined || value === null || value === '') return []
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON array.`)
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

async function timescaleRequest(authInput: unknown, path: string, options: TimescaleRequestOptions = {}): Promise<unknown> {
  const auth = timescaleAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(timescaleUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: auth.authHeader,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Timescale API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function projectIdFrom(authInput: unknown, override?: string): string {
  if (override && override.trim()) return override.trim()
  const auth = timescaleAuth(authInput)
  if (!auth.projectId) throw new Error('Project ID is required in the action or connection.')
  return auth.projectId
}

function servicePath(projectId: string, serviceId?: string): string {
  const base = `/projects/${encodePathPart(projectId, 'Project ID')}/services`
  return serviceId ? `${base}/${encodePathPart(serviceId, 'Service ID')}` : base
}

function responseItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value)) {
    for (const key of ['services', 'data', 'items']) {
      const items = value[key]
      if (Array.isArray(items)) return items
    }
  }
  return []
}

function serviceStatusSignature(value: unknown): string {
  if (isRecord(value)) {
    return JSON.stringify({
      id: value.service_id ?? value.id,
      name: value.name,
      status: value.status,
      service_type: value.service_type,
      cpu_millis: value.cpu_millis,
      memory_gbs: value.memory_gbs,
      replica_count: value.replica_count,
    })
  }
  return JSON.stringify(value)
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

const getAuthInfoAction = createAction({
  name: 'get_auth_info',
  displayName: 'Get Auth Info',
  description: 'Return the authenticated Tiger Cloud API identity.',
  requireAuth: true,
  props: {},
  async run(context) {
    return timescaleRequest(context.auth, '/auth/info')
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Timescale/Tiger Cloud services in a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Overrides the connection default project ID.', required: false }),
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId?: string }
    return timescaleRequest(context.auth, servicePath(projectIdFrom(context.auth, projectId)))
  },
})

const getServiceAction = createAction({
  name: 'get_service',
  displayName: 'Get Service',
  description: 'Get a Timescale/Tiger Cloud service by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  async run(context) {
    const { projectId, serviceId } = context.propsValue as { projectId?: string; serviceId: string }
    return timescaleRequest(context.auth, servicePath(projectIdFrom(context.auth, projectId), serviceId))
  },
})

const createServiceAction = createAction({
  name: 'create_service',
  displayName: 'Create Service',
  description: 'Create a Timescale/Tiger Cloud service. This can provision paid infrastructure.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    name: Property.ShortText({ displayName: 'Service Name', required: true }),
    regionCode: Property.ShortText({ displayName: 'Region Code', required: true }),
    cpuMillis: Property.Number({ displayName: 'CPU Millis', required: true, defaultValue: 500 }),
    memoryGbs: Property.Number({ displayName: 'Memory GBs', required: true, defaultValue: 2 }),
    replicaCount: Property.Number({ displayName: 'Replica Count', required: false, defaultValue: 1 }),
    addons: Property.Json({ displayName: 'Addons', description: 'Optional JSON array of service addons.', required: false }),
    extraBody: Property.Json({ displayName: 'Extra Body', description: 'Optional additional create-service fields as a JSON object.', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      projectId?: string
      name: string
      regionCode: string
      cpuMillis: number
      memoryGbs: number
      replicaCount?: number
      addons?: unknown
      extraBody?: unknown
      confirmCreate?: boolean
    }
    requireConfirmation(props.confirmCreate, 'Confirm Create must be checked to create a Timescale service.')
    const projectId = projectIdFrom(context.auth, props.projectId)
    const extraBody = parseJsonObject(props.extraBody, 'Extra Body')
    return timescaleRequest(context.auth, servicePath(projectId), {
      method: 'POST',
      body: {
        ...extraBody,
        name: props.name,
        region_code: props.regionCode,
        cpu_millis: clampInteger(props.cpuMillis, 500, 250, 256_000),
        memory_gbs: clampInteger(props.memoryGbs, 2, 1, 2048),
        replica_count: clampInteger(props.replicaCount, 1, 1, 32),
        addons: parseJsonArray(props.addons, 'Addons'),
      },
    })
  },
})

const resizeServiceAction = createAction({
  name: 'resize_service',
  displayName: 'Resize Service',
  description: 'Resize a Timescale/Tiger Cloud service.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    cpuMillis: Property.Number({ displayName: 'CPU Millis', required: true }),
    memoryGbs: Property.Number({ displayName: 'Memory GBs', required: true }),
    confirmServiceId: Property.ShortText({ displayName: 'Confirm Service ID', required: true }),
    confirmResize: Property.Checkbox({ displayName: 'Confirm Resize', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      projectId?: string
      serviceId: string
      cpuMillis: number
      memoryGbs: number
      confirmServiceId: string
      confirmResize?: boolean
    }
    requireConfirmation(props.confirmResize, 'Confirm Resize must be checked to resize a Timescale service.')
    if (props.confirmServiceId !== props.serviceId) throw new Error('Confirm Service ID must exactly match Service ID.')
    return timescaleRequest(context.auth, `${servicePath(projectIdFrom(context.auth, props.projectId), props.serviceId)}/resize`, {
      method: 'POST',
      body: {
        cpu_millis: clampInteger(props.cpuMillis, Number(props.cpuMillis), 250, 256_000),
        memory_gbs: clampInteger(props.memoryGbs, Number(props.memoryGbs), 1, 2048),
      },
    })
  },
})

const startServiceAction = createAction({
  name: 'start_service',
  displayName: 'Start Service',
  description: 'Start a stopped Timescale/Tiger Cloud service.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  async run(context) {
    const { projectId, serviceId } = context.propsValue as { projectId?: string; serviceId: string }
    return timescaleRequest(context.auth, `${servicePath(projectIdFrom(context.auth, projectId), serviceId)}/start`, { method: 'POST', body: {} })
  },
})

const stopServiceAction = createAction({
  name: 'stop_service',
  displayName: 'Stop Service',
  description: 'Stop a Timescale/Tiger Cloud service by exact ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    confirmServiceId: Property.ShortText({ displayName: 'Confirm Service ID', required: true }),
    confirmStop: Property.Checkbox({ displayName: 'Confirm Stop', required: true, defaultValue: false }),
  },
  async run(context) {
    const { projectId, serviceId, confirmServiceId, confirmStop } = context.propsValue as {
      projectId?: string
      serviceId: string
      confirmServiceId: string
      confirmStop?: boolean
    }
    requireConfirmation(confirmStop, 'Confirm Stop must be checked to stop a Timescale service.')
    if (confirmServiceId !== serviceId) throw new Error('Confirm Service ID must exactly match Service ID.')
    return timescaleRequest(context.auth, `${servicePath(projectIdFrom(context.auth, projectId), serviceId)}/stop`, { method: 'POST', body: {} })
  },
})

const deleteServiceAction = createAction({
  name: 'delete_service',
  displayName: 'Delete Service',
  description: 'Delete a Timescale/Tiger Cloud service by exact ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    confirmServiceId: Property.ShortText({ displayName: 'Confirm Service ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { projectId, serviceId, confirmServiceId, confirmDelete } = context.propsValue as {
      projectId?: string
      serviceId: string
      confirmServiceId: string
      confirmDelete?: boolean
    }
    requireConfirmation(confirmDelete, 'Confirm Delete must be checked to delete a Timescale service.')
    if (confirmServiceId !== serviceId) throw new Error('Confirm Service ID must exactly match Service ID.')
    return timescaleRequest(context.auth, servicePath(projectIdFrom(context.auth, projectId), serviceId), { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to the Timescale/Tiger Cloud public API v1.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /public/api/v1, for example /projects/{project_id}/services.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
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
      requireConfirmation(confirmMutation, 'Confirm Mutation must be checked for non-GET Timescale custom calls.')
    }
    return timescaleRequest(context.auth, path, {
      method: normalizedMethod,
      query: parseJsonObject(query, 'Query Parameters'),
      body: normalizedMethod === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const serviceStatusChangedTrigger = createTrigger({
  name: 'service_status_changed',
  displayName: 'Service Status Changed',
  description: 'Polls Timescale/Tiger Cloud services and triggers when status or sizing changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  },
  sampleData: {
    service_id: 'service-id',
    name: 'example-service',
    status: 'ready',
  },
  async onEnable(context) {
    const { projectId } = context.propsValue as { projectId?: string }
    const selectedProjectId = projectIdFrom(context.auth, projectId)
    const response = await timescaleRequest(context.auth, servicePath(selectedProjectId))
    const state = Object.fromEntries(responseItems(response).map(item => [isRecord(item) ? String(item.service_id ?? item.id ?? serviceStatusSignature(item)) : serviceStatusSignature(item), serviceStatusSignature(item)]))
    await context.store.put(`services:${selectedProjectId}`, JSON.stringify(state))
  },
  async onDisable(context) {
    const { projectId } = context.propsValue as { projectId?: string }
    await context.store.delete(`services:${projectIdFrom(context.auth, projectId)}`)
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId?: string }
    const selectedProjectId = projectIdFrom(context.auth, projectId)
    const response = await timescaleRequest(context.auth, servicePath(selectedProjectId))
    const key = `services:${selectedProjectId}`
    const previous = JSON.parse(((await context.store.get(key)) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: unknown[] = []
    for (const item of responseItems(response)) {
      const id = isRecord(item) ? String(item.service_id ?? item.id ?? serviceStatusSignature(item)) : serviceStatusSignature(item)
      const signature = serviceStatusSignature(item)
      next[id] = signature
      if (previous[id] && previous[id] !== signature) changed.push(item)
    }
    await context.store.put(key, JSON.stringify(next))
    return changed
  },
})

export const timescale = createPiece({
  displayName: 'Timescale',
  description: 'Manage Timescale/Tiger Cloud services through the public REST API.',
  logoUrl: 'https://weavz.io/integrations/timescale.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Timescale API Credentials',
    description: 'Tiger Cloud REST API credentials. Basic access-key/secret-key auth is the default; bearer API key is available for PAT-style tokens.',
    required: true,
    props: {
      authMode: Property.StaticDropdown({
        displayName: 'Auth Mode',
        required: true,
        defaultValue: 'basic',
        options: {
          options: [
            { label: 'Basic Access Key + Secret Key', value: 'basic' },
            { label: 'Bearer API Key', value: 'bearer' },
          ],
        },
      }),
      accessKey: Property.ShortText({ displayName: 'Access Key', description: 'Required for Basic auth.', required: false }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', description: 'Required for Basic auth.', required: false }),
      apiKey: PieceAuth.SecretText({ displayName: 'Bearer API Key', description: 'Required for Bearer auth.', required: false }),
      projectId: Property.ShortText({ displayName: 'Default Project ID', required: false }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Timescale/Tiger Cloud public REST API base URL.',
        required: false,
        defaultValue: TIMESCALE_BASE_URL,
      }),
    },
  }),
  actions: [
    getAuthInfoAction,
    listServicesAction,
    getServiceAction,
    createServiceAction,
    resizeServiceAction,
    startServiceAction,
    stopServiceAction,
    deleteServiceAction,
    customApiCallAction,
  ],
  triggers: [serviceStatusChangedTrigger],
})
