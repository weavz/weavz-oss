import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type PollingStore = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }

type SophosAuth = {
  access_token?: string
  props?: {
    apiHost?: string
    tenantId?: string
  }
}

const sophosAuth = PieceAuth.OAuth2({
  displayName: 'Sophos Central OAuth2',
  description: 'Connect Sophos Central through an OAuth2 client-credentials app configured in Weavz. Do not enter OAuth client credentials in action props.',
  required: true,
  props: {
    apiHost: Property.StaticDropdown({
      displayName: 'API Host',
      required: true,
      defaultValue: 'https://api.central.sophos.com',
      options: {
        options: [
          { label: 'Global', value: 'https://api.central.sophos.com' },
          { label: 'US West', value: 'https://api-us01.central.sophos.com' },
          { label: 'US East', value: 'https://api-us03.central.sophos.com' },
          { label: 'Europe', value: 'https://api-eu01.central.sophos.com' },
          { label: 'Germany', value: 'https://api-de01.central.sophos.com' },
        ],
      },
    }),
    tenantId: Property.ShortText({
      displayName: 'Tenant ID',
      description: 'Sophos Central tenant ID for the X-Tenant-ID header.',
      required: true,
    }),
  },
  authUrl: 'https://id.sophos.com/api/v2/oauth2/authorize',
  tokenUrl: 'https://id.sophos.com/api/v2/oauth2/token',
  scope: [],
})
;(sophosAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(sophosAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`Sophos ${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function sophosConnection(auth: unknown): { token: string; apiHost: string; tenantId: string } {
  const value = auth as SophosAuth | undefined
  const apiHost = value?.props?.apiHost
  const tenantId = value?.props?.tenantId?.trim()
  if (!apiHost || !apiHost.startsWith('https://api-') && apiHost !== 'https://api.central.sophos.com') throw new Error('Sophos Central API host must be selected from the region dropdown.')
  if (!tenantId) throw new Error('Sophos Central tenant ID is required.')
  return { token: oauthAccessToken(auth, 'Sophos Central OAuth access token'), apiHost, tenantId }
}

async function sophosRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Sophos Central API path must start with "/".')
  const connection = sophosConnection(auth)
  const response = await fetch(`${connection.apiHost}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${connection.token}`,
      'X-Tenant-ID': connection.tenantId,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`Sophos Central API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function parseCsv(value: unknown, label: string): string[] {
  const values = String(value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)
  if (!values.length) throw new Error(`${label} must include at least one value.`)
  return values
}

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List Sophos Central alerts from the Common API.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageFromKey: Property.ShortText({ displayName: 'Page From Key', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { pageSize?: number; pageFromKey?: string; severity?: string; status?: string }
    return sophosRequest(context.auth, appendQuery('/common/v1/alerts', compact({
      pageSize: clampInt(props.pageSize, 100, 1, 500),
      pageFromKey: props.pageFromKey,
      severity: props.severity,
      status: props.status,
    })))
  },
})

const updateAlertAction = createAction({
  name: 'update_alert',
  displayName: 'Update Alert',
  description: 'Update a Sophos Central alert status by exact alert ID.',
  requireAuth: true,
  props: {
    alertId: Property.ShortText({ displayName: 'Alert ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [{ label: 'Acknowledged', value: 'acknowledged' }, { label: 'Resolved', value: 'resolved' }] },
    }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Alert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { alertId: string; status: string; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Alert before running this action.')
    return sophosRequest(context.auth, `/common/v1/alerts/${encodeSegment(props.alertId, 'alert ID')}`, 'PATCH', { status: props.status })
  },
})

const listEndpointsAction = createAction({
  name: 'list_endpoints',
  displayName: 'List Endpoints',
  description: 'List Sophos Central endpoints with bounded pagination.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageFromKey: Property.ShortText({ displayName: 'Page From Key', required: false }),
    healthStatus: Property.ShortText({ displayName: 'Health Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { pageSize?: number; pageFromKey?: string; healthStatus?: string }
    return sophosRequest(context.auth, appendQuery('/endpoint/v1/endpoints', compact({
      pageSize: clampInt(props.pageSize, 100, 1, 500),
      pageFromKey: props.pageFromKey,
      healthStatus: props.healthStatus,
    })))
  },
})

const isolateEndpointsAction = createAction({
  name: 'set_endpoint_isolation',
  displayName: 'Set Endpoint Isolation',
  description: 'Turn Sophos endpoint isolation on or off for exact endpoint IDs.',
  requireAuth: true,
  props: {
    endpointIds: Property.LongText({ displayName: 'Endpoint IDs', description: 'Comma-separated endpoint IDs.', required: true }),
    enabled: Property.Checkbox({ displayName: 'Enable Isolation', required: true, defaultValue: true }),
    comment: Property.ShortText({ displayName: 'Comment', required: false }),
    confirmIsolationChange: Property.Checkbox({ displayName: 'Confirm Isolation Change', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { endpointIds: string; enabled?: boolean; comment?: string; confirmIsolationChange?: boolean }
    if (props.confirmIsolationChange !== true) throw new Error('Confirm Isolation Change before running this action.')
    return sophosRequest(context.auth, '/endpoint/v1/endpoints/isolation', 'POST', compact({
      enabled: props.enabled === true,
      ids: parseCsv(props.endpointIds, 'Endpoint IDs'),
      comment: props.comment,
    }))
  },
})

const scanEndpointAction = createAction({
  name: 'scan_endpoint',
  displayName: 'Scan Endpoint',
  description: 'Start a Sophos Central endpoint scan by exact endpoint ID.',
  requireAuth: true,
  props: {
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    confirmScan: Property.Checkbox({ displayName: 'Confirm Start Scan', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { endpointId: string; confirmScan?: boolean }
    if (props.confirmScan !== true) throw new Error('Confirm Start Scan before running this action.')
    return sophosRequest(context.auth, `/endpoint/v1/endpoints/${encodeSegment(props.endpointId, 'endpoint ID')}/scans`, 'POST', {})
  },
})

function extractItems(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  if (Array.isArray(object.items)) return object.items as JsonObject[]
  return []
}

async function pollAlerts(store: PollingStore, records: JsonObject[]): Promise<JsonObject[]> {
  const previous = await store.get('sophos:alerts') as string[] | undefined
  const fingerprints = records.map((record, index) => String(record.id ?? record.alertId ?? record.when ?? index))
  await store.put('sophos:alerts', fingerprints)
  if (!previous) return []
  const seen = new Set(previous)
  return records.filter((record, index) => !seen.has(String(record.id ?? record.alertId ?? record.when ?? index)))
}

const newAlertTrigger = createTrigger({
  name: 'new_alert',
  displayName: 'New Alert',
  description: 'Triggers when Sophos Central alert polling observes a new alert after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'alert-id', severity: 'high', status: 'new' },
  async onEnable(context) {
    await context.store.put('sophos:alerts', undefined)
  },
  async onDisable(context) {
    await context.store.delete('sophos:alerts')
  },
  async run(context) {
    const data = await sophosRequest(context.auth, '/common/v1/alerts?pageSize=100')
    return pollAlerts(context.store as PollingStore, extractItems(data))
  },
})

export const sophosCentral = createPiece({
  displayName: 'Sophos Central',
  description: 'Sophos Central security operations for alerts, endpoints, isolation, and scans.',
  logoUrl: 'https://www.sophos.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: sophosAuth,
  actions: [
    listAlertsAction,
    updateAlertAction,
    listEndpointsAction,
    isolateEndpointsAction,
    scanEndpointAction,
  ],
  triggers: [newAlertTrigger],
})
