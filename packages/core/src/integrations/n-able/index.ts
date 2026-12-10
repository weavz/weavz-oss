import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type NAbleAuth = {
  apiKey: string
  serverUrl: string
}

async function nableRequest(auth: NAbleAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.serverUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`N-able API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function getAuth(context: { auth: unknown }): NAbleAuth {
  return context.auth as NAbleAuth
}

// --- Actions ---

const listDevicesAction = createAction({
  name: 'list_devices',
  displayName: 'List Devices',
  description: 'List all monitored devices',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return nableRequest(getAuth(context), `/api/list_devices${params}`)
  },
})

const getAlertsAction = createAction({
  name: 'get_alerts',
  displayName: 'Get Alerts',
  description: 'Get alerts, optionally filtered by device or severity',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', description: 'Filter by device ID', required: false }),
    severity: Property.StaticDropdown({
      displayName: 'Severity',
      required: false,
      options: {
        options: [
          { label: 'Information', value: 'information' },
          { label: 'Warning', value: 'warning' },
          { label: 'Critical', value: 'critical' },
        ],
      },
    }),
  },
  async run(context) {
    const { deviceId, severity } = context.propsValue as unknown as { deviceId?: string; severity?: string }
    const params = new URLSearchParams()
    if (deviceId) params.set('deviceId', deviceId)
    if (severity) params.set('severity', severity)
    const query = params.toString()
    return nableRequest(getAuth(context), `/api/list_alerts${query ? `?${query}` : ''}`)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List all managed clients',
  requireAuth: true,
  props: {},
  async run(context) {
    return nableRequest(getAuth(context), '/api/list_clients')
  },
})

const getStatusAction = createAction({
  name: 'get_status',
  displayName: 'Get Device Status',
  description: 'Get the status of a specific device',
  requireAuth: true,
  props: {
    deviceId: Property.ShortText({ displayName: 'Device ID', required: true }),
  },
  async run(context) {
    const { deviceId } = context.propsValue as unknown as { deviceId: string }
    return nableRequest(getAuth(context), `/api/device_status/${deviceId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the N-able API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /api/list_devices)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return nableRequest(getAuth(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newAlertTrigger = createTrigger({
  name: 'new_alert',
  displayName: 'New Alert',
  description: 'Triggers when a new alert is detected',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'alert_123',
    deviceId: 'dev_456',
    severity: 'critical',
    message: 'Disk space low on C: drive',
    timestamp: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const res = (await nableRequest(auth, '/api/list_alerts?sort=-timestamp&limit=100')) as {
      alerts?: Array<Record<string, unknown>>
    }
    const alerts = res.alerts || (Array.isArray(res) ? res : [])
    const newItems = lastPoll
      ? alerts.filter((a: Record<string, unknown>) => {
          const timestamp = a.timestamp as string
          return timestamp && new Date(timestamp).getTime() > new Date(lastPoll).getTime()
        })
      : alerts
    await context.store.put('lastPoll', new Date().toISOString())
    return newItems
  },
})

export const nAble = createPiece({
  displayName: 'N-able',
  description: 'Remote monitoring and management for IT service providers',
  logoUrl: 'https://weavz.io/integrations/n-able.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Enter your N-able API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      serverUrl: Property.ShortText({
        displayName: 'Server URL',
        description: 'e.g. https://dashboard.am.remote.management',
        required: true,
      }),
    },
  }),
  actions: [listDevicesAction, getAlertsAction, listClientsAction, getStatusAction, customApiCallAction],
  triggers: [newAlertTrigger],
})
