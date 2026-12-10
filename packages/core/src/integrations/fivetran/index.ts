import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type FivetranAuth = {
  apiKey?: string
  apiSecret?: string
  baseUrl?: string
}

type FivetranRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const FIVETRAN_BASE_URL = 'https://api.fivetran.com/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeFivetranBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : FIVETRAN_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('Fivetran API base URL must start with https://.')
    }
    if (url.hostname.toLowerCase() !== 'api.fivetran.com') {
      throw new Error('Fivetran API base URL must use api.fivetran.com.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Fivetran API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/v1') {
      throw new Error('Fivetran API base URL must end at /v1.')
    }
    return `${url.origin}/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Fivetran API base URL')) throw error
    throw new Error('Fivetran API base URL must be a valid URL, for example https://api.fivetran.com/v1.')
  }
}

function fivetranAuth(authInput: unknown): { apiKey: string; apiSecret: string; baseUrl: string } {
  const auth = customAuthProps<FivetranAuth>(authInput, 'Fivetran authentication')
  if (typeof auth.apiKey !== 'string' || !auth.apiKey.trim()) {
    throw new Error('Fivetran API key is required.')
  }
  if (typeof auth.apiSecret !== 'string' || !auth.apiSecret.trim()) {
    throw new Error('Fivetran API secret is required.')
  }
  return {
    apiKey: auth.apiKey.trim(),
    apiSecret: auth.apiSecret.trim(),
    baseUrl: normalizeFivetranBaseUrl(auth.baseUrl),
  }
}

function basicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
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

function fivetranUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Fivetran API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== 'https://api.fivetran.com' || !url.pathname.startsWith('/v1/')) {
    throw new Error('Fivetran API path escaped the /v1 boundary.')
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

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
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

async function fivetranRequest(authInput: unknown, path: string, options: FivetranRequestOptions = {}): Promise<unknown> {
  const auth = fivetranAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(fivetranUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json;version=2',
      Authorization: basicAuth(auth.apiKey, auth.apiSecret),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Fivetran API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function responseData(value: unknown): unknown {
  if (isRecord(value) && 'data' in value) return value.data
  return value
}

function connectionStatusSignature(value: unknown): string {
  const data = responseData(value)
  if (!isRecord(data)) return JSON.stringify(data)
  return JSON.stringify({
    paused: data.paused,
    succeeded_at: data.succeeded_at,
    failed_at: data.failed_at,
    status: data.status,
  })
}

function csvList(value: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value !== 'string') return fallback
  const parsed = value.split(',').map(item => item.trim()).filter(Boolean)
  return parsed.length > 0 ? parsed : fallback
}

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Fivetran groups.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return fivetranRequest(context.auth, '/groups', {
      query: { limit: clampInteger(limit, 100, 1, 1000), cursor },
    })
  },
})

const getGroupAction = createAction({
  name: 'get_group',
  displayName: 'Get Group',
  description: 'Get a Fivetran group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return fivetranRequest(context.auth, `/groups/${encodePathPart(groupId, 'Group ID')}`)
  },
})

const listDestinationsAction = createAction({
  name: 'list_destinations',
  displayName: 'List Destinations',
  description: 'List Fivetran destinations.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return fivetranRequest(context.auth, '/destinations', {
      query: { limit: clampInteger(limit, 100, 1, 1000), cursor },
    })
  },
})

const getDestinationAction = createAction({
  name: 'get_destination',
  displayName: 'Get Destination',
  description: 'Get a Fivetran destination.',
  requireAuth: true,
  props: {
    destinationId: Property.ShortText({ displayName: 'Destination ID', required: true }),
  },
  async run(context) {
    const { destinationId } = context.propsValue as { destinationId: string }
    return fivetranRequest(context.auth, `/destinations/${encodePathPart(destinationId, 'Destination ID')}`)
  },
})

const runDestinationSetupTestsAction = createAction({
  name: 'run_destination_setup_tests',
  displayName: 'Run Destination Setup Tests',
  description: 'Run setup tests for a Fivetran destination.',
  requireAuth: true,
  props: {
    destinationId: Property.ShortText({ displayName: 'Destination ID', required: true }),
  },
  async run(context) {
    const { destinationId } = context.propsValue as { destinationId: string }
    return fivetranRequest(context.auth, `/destinations/${encodePathPart(destinationId, 'Destination ID')}/test`, { method: 'POST', body: {} })
  },
})

const listConnectionsAction = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List Fivetran connections.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { groupId, schema, limit, cursor } = context.propsValue as {
      groupId?: string
      schema?: string
      limit?: number
      cursor?: string
    }
    return fivetranRequest(context.auth, '/connections', {
      query: {
        group_id: groupId,
        schema,
        limit: clampInteger(limit, 100, 1, 1000),
        cursor,
      },
    })
  },
})

const listGroupConnectionsAction = createAction({
  name: 'list_group_connections',
  displayName: 'List Group Connections',
  description: 'List connections for a Fivetran group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { groupId, limit, cursor } = context.propsValue as { groupId: string; limit?: number; cursor?: string }
    return fivetranRequest(context.auth, `/groups/${encodePathPart(groupId, 'Group ID')}/connections`, {
      query: { limit: clampInteger(limit, 100, 1, 1000), cursor },
    })
  },
})

const getConnectionAction = createAction({
  name: 'get_connection',
  displayName: 'Get Connection',
  description: 'Retrieve a Fivetran connection configuration and status.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
  },
  async run(context) {
    const { connectionId } = context.propsValue as { connectionId: string }
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}`)
  },
})

const syncConnectionAction = createAction({
  name: 'sync_connection',
  displayName: 'Sync Connection',
  description: 'Trigger a Fivetran connection sync.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    force: Property.Checkbox({
      displayName: 'Force Restart',
      description: 'If enabled, Fivetran stops an in-progress sync and reruns it.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { connectionId, force } = context.propsValue as { connectionId: string; force?: boolean }
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}/sync`, {
      method: 'POST',
      body: { force: Boolean(force) },
    })
  },
})

const resyncConnectionAction = createAction({
  name: 'resync_connection',
  displayName: 'Re-sync Connection',
  description: 'Trigger a full historical sync for a Fivetran connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    scope: Property.Json({
      displayName: 'Scope',
      description: 'Optional schema/table scope object. Leave blank to resync the whole connection.',
      required: false,
    }),
    confirmResync: Property.Checkbox({
      displayName: 'Confirm Re-sync',
      description: 'Required because a historical sync can be expensive.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { connectionId, scope, confirmResync } = context.propsValue as {
      connectionId: string
      scope?: unknown
      confirmResync?: boolean
    }
    if (!confirmResync) throw new Error('Enable "Confirm Re-sync" to trigger a historical sync.')
    const parsedScope = parseJsonObject(scope, 'Scope')
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}/resync`, {
      method: 'POST',
      body: Object.keys(parsedScope).length > 0 ? { scope: parsedScope } : {},
    })
  },
})

const runConnectionSetupTestsAction = createAction({
  name: 'run_connection_setup_tests',
  displayName: 'Run Connection Setup Tests',
  description: 'Run setup tests for a Fivetran connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    trustCertificates: Property.Checkbox({ displayName: 'Trust Certificates', required: false, defaultValue: false }),
    trustFingerprints: Property.Checkbox({ displayName: 'Trust Fingerprints', required: false, defaultValue: false }),
  },
  async run(context) {
    const { connectionId, trustCertificates, trustFingerprints } = context.propsValue as {
      connectionId: string
      trustCertificates?: boolean
      trustFingerprints?: boolean
    }
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}/test`, {
      method: 'POST',
      body: {
        trust_certificates: Boolean(trustCertificates),
        trust_fingerprints: Boolean(trustFingerprints),
      },
    })
  },
})

const updateConnectionAction = createAction({
  name: 'update_connection',
  displayName: 'Update Connection',
  description: 'Patch a Fivetran connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    connection: Property.Json({
      displayName: 'Connection Patch',
      description: 'PATCH body from the Fivetran Update Connection API.',
      required: true,
    }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { connectionId, connection, confirmUpdate } = context.propsValue as {
      connectionId: string
      connection: unknown
      confirmUpdate?: boolean
    }
    if (!confirmUpdate) throw new Error('Enable "Confirm Update" to patch the connection.')
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}`, {
      method: 'PATCH',
      body: parseJsonObject(connection, 'Connection Patch'),
    })
  },
})

const deleteConnectionAction = createAction({
  name: 'delete_connection',
  displayName: 'Delete Connection',
  description: 'Delete a Fivetran connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { connectionId, confirmDelete } = context.propsValue as { connectionId: string; confirmDelete?: boolean }
    if (!confirmDelete) throw new Error('Enable "Confirm Delete" to delete the connection.')
    return fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Fivetran REST API endpoint under /v1.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Path relative to /v1, for example /connections or /groups/{groupId}.',
      required: true,
      defaultValue: '/connections',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm DELETE',
      description: 'Required when Method is DELETE.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, query, body, confirmDelete } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmDelete?: boolean
    }
    if (method === 'DELETE' && !confirmDelete) {
      throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    }
    return fivetranRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const connectionStatusChangedTrigger = createTrigger({
  name: 'connection_status_changed',
  displayName: 'Connection Status Changed',
  description: 'Triggers when a Fivetran connection status or sync timestamp changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
  },
  sampleData: {
    id: 'connection_id',
    status: {
      setup_state: 'connected',
      sync_state: 'scheduled',
      update_state: 'on_schedule',
    },
    succeeded_at: '2026-06-20T12:00:00.000Z',
  },
  async onEnable(context) {
    const { connectionId } = context.propsValue as { connectionId: string }
    const connection = await fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}`)
    await context.store.put(`connection:${connectionId}`, connectionStatusSignature(connection))
  },
  async onDisable() {},
  async run(context) {
    const { connectionId } = context.propsValue as { connectionId: string }
    const connection = await fivetranRequest(context.auth, `/connections/${encodePathPart(connectionId, 'Connection ID')}`)
    const signature = connectionStatusSignature(connection)
    const key = `connection:${connectionId}`
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [connection]
    }
    return []
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Creates a Fivetran account or group webhook and triggers on delivered events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: true,
      defaultValue: 'account',
      options: {
        options: [
          { label: 'Account', value: 'account' },
          { label: 'Group', value: 'group' },
        ],
      },
    }),
    groupId: Property.ShortText({ displayName: 'Group ID', description: 'Required when Scope is Group.', required: false }),
    events: Property.ShortText({
      displayName: 'Events',
      description: 'Comma-separated Fivetran webhook event names, for example sync_start,sync_end.',
      required: true,
      defaultValue: 'sync_start,sync_end',
    }),
    secret: Property.ShortText({
      displayName: 'Webhook Secret',
      description: 'Optional secret Fivetran uses to sign webhook payloads.',
      required: false,
    }),
  },
  sampleData: {
    event: 'sync_end',
    connection_id: 'connection_id',
    created_at: '2026-06-20T12:00:00.000Z',
  },
  async onEnable(context) {
    const { scope, groupId, events, secret } = context.propsValue as {
      scope: 'account' | 'group'
      groupId?: string
      events?: string
      secret?: string
    }
    const eventNames = csvList(events, ['sync_start', 'sync_end'])
    const path = scope === 'group'
      ? `/webhooks/group/${encodePathPart(groupId, 'Group ID')}`
      : '/webhooks/account'
    const webhook = await fivetranRequest(context.auth, path, {
      method: 'POST',
      body: {
        url: context.webhookUrl,
        events: eventNames,
        active: true,
        ...(secret ? { secret } : {}),
      },
    })
    await context.store.put('fivetran_webhook', webhook)
  },
  async onDisable(context) {
    const webhook = await context.store.get('fivetran_webhook') as unknown
    const data = responseData(webhook)
    const webhookId = isRecord(data) && typeof data.id === 'string' ? data.id : undefined
    if (webhookId) {
      await fivetranRequest(context.auth, `/webhooks/${encodePathPart(webhookId, 'Webhook ID')}`, { method: 'DELETE' })
    }
    await context.store.delete('fivetran_webhook')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const fivetran = createPiece({
  displayName: 'Fivetran',
  description: 'Manage Fivetran groups, destinations, connections, syncs, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/fivetran.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Fivetran API Key',
    description: 'Fivetran REST API key and secret.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Fivetran API base URL.',
        required: false,
        defaultValue: FIVETRAN_BASE_URL,
      }),
    },
  }),
  actions: [
    listGroupsAction,
    getGroupAction,
    listDestinationsAction,
    getDestinationAction,
    runDestinationSetupTestsAction,
    listConnectionsAction,
    listGroupConnectionsAction,
    getConnectionAction,
    syncConnectionAction,
    resyncConnectionAction,
    runConnectionSetupTestsAction,
    updateConnectionAction,
    deleteConnectionAction,
    customApiCallAction,
  ],
  triggers: [connectionStatusChangedTrigger, webhookEventTrigger],
})
