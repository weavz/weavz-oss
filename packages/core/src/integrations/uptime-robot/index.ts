import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.uptimerobot.com/v2'

async function urRequest(apiKey: string, endpoint: string, body: Record<string, unknown> = {}) {
  const params = new URLSearchParams({
    api_key: apiKey,
    format: 'json',
    ...Object.fromEntries(
      Object.entries(body).map(([k, v]) => [k, String(v)]),
    ),
  })
  const response = await fetch(`${BASE_URL}/${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`UptimeRobot API error (${response.status}): ${error}`)
  }
  const data = await response.json() as { stat: string; error?: { message: string } }
  if (data.stat === 'fail') {
    throw new Error(`UptimeRobot API error: ${data.error?.message ?? 'Unknown error'}`)
  }
  return data
}

const listMonitorsAction = createAction({
  name: 'list_monitors',
  displayName: 'List Monitors',
  description: 'List all monitors in your UptimeRobot account',
  requireAuth: true,
  props: {
    logs: Property.StaticDropdown({
      displayName: 'Include Logs',
      required: false,
      options: {
        options: [
          { label: 'No', value: '0' },
          { label: 'Yes', value: '1' },
        ],
      },
      defaultValue: '0',
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { logs, limit, offset } = context.propsValue as unknown as {
      logs?: string
      limit?: number
      offset?: number
    }
    return urRequest(context.auth as unknown as string, 'getMonitors', {
      logs: logs ?? '0',
      limit: limit ?? 50,
      offset: offset ?? 0,
    })
  },
})

const getMonitorAction = createAction({
  name: 'get_monitor',
  displayName: 'Get Monitor',
  description: 'Get details of a specific monitor by ID',
  requireAuth: true,
  props: {
    monitorId: Property.ShortText({
      displayName: 'Monitor ID',
      description: 'The ID of the monitor to retrieve',
      required: true,
    }),
    logs: Property.StaticDropdown({
      displayName: 'Include Logs',
      required: false,
      options: {
        options: [
          { label: 'No', value: '0' },
          { label: 'Yes', value: '1' },
        ],
      },
      defaultValue: '0',
    }),
  },
  async run(context) {
    const { monitorId, logs } = context.propsValue as unknown as { monitorId: string; logs?: string }
    return urRequest(context.auth as unknown as string, 'getMonitors', {
      monitors: monitorId,
      logs: logs ?? '0',
    })
  },
})

const createMonitorAction = createAction({
  name: 'create_monitor',
  displayName: 'Create Monitor',
  description: 'Create a new uptime monitor',
  requireAuth: true,
  props: {
    friendlyName: Property.ShortText({
      displayName: 'Friendly Name',
      description: 'A human-readable name for the monitor',
      required: true,
    }),
    url: Property.ShortText({
      displayName: 'URL',
      description: 'The URL or IP address to monitor',
      required: true,
    }),
    type: Property.StaticDropdown({
      displayName: 'Monitor Type',
      required: true,
      options: {
        options: [
          { label: 'HTTP(s)', value: '1' },
          { label: 'Keyword', value: '2' },
          { label: 'Ping', value: '3' },
          { label: 'Port', value: '4' },
          { label: 'Heartbeat', value: '5' },
        ],
      },
      defaultValue: '1',
    }),
    interval: Property.Number({
      displayName: 'Check Interval (seconds)',
      description: 'How often to check the monitor (minimum 60)',
      required: false,
      defaultValue: 300,
    }),
  },
  async run(context) {
    const { friendlyName, url, type, interval } = context.propsValue as unknown as {
      friendlyName: string
      url: string
      type: string
      interval?: number
    }
    return urRequest(context.auth as unknown as string, 'newMonitor', {
      friendly_name: friendlyName,
      url,
      type,
      interval: interval ?? 300,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to UptimeRobot (POST with api_key in body)',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({
      displayName: 'Endpoint',
      description: 'The UptimeRobot API endpoint (e.g. "getMonitors", "newMonitor")',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Additional Body Parameters',
      description: 'Additional parameters to include in the request body (api_key is added automatically)',
      required: false,
    }),
  },
  async run(context) {
    const { endpoint, body } = context.propsValue as unknown as {
      endpoint: string
      body?: Record<string, unknown>
    }
    return urRequest(context.auth as unknown as string, endpoint, body ?? {})
  },
})

const monitorDownTrigger = createTrigger({
  name: 'monitor_down',
  displayName: 'Monitor Down',
  description: 'Triggers when a monitor status changes to down',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 123456789,
    friendly_name: 'My Website',
    url: 'https://example.com',
    status: 9,
  },
  async onEnable(context) {
    // Initialize state for polling
    await context.store.put('lastDownIds', [])
  },
  async onDisable(context) {
    await context.store.put('lastDownIds', null)
  },
  async run(context) {
    const data = await urRequest(context.auth as unknown as string, 'getMonitors', { statuses: '9' }) as {
      monitors?: Array<{ id: number; friendly_name: string; url: string; status: number }>
    }
    const monitors = data.monitors ?? []
    const lastIds = (await context.store.get('lastDownIds') as number[] | null) ?? []
    const currentDownIds = monitors.map((m) => m.id)
    const newlyDown = monitors.filter((m) => !lastIds.includes(m.id))
    await context.store.put('lastDownIds', currentDownIds)
    return newlyDown
  },
})

export const uptimeRobot = createPiece({
  displayName: 'UptimeRobot',
  description: 'Free website monitoring service with 5-minute checks',
  logoUrl: 'https://weavz.io/integrations/uptime-robot.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your UptimeRobot API key (found in My Settings > API Settings)',
    required: true,
  }),
  actions: [listMonitorsAction, getMonitorAction, createMonitorAction, customApiCallAction],
  triggers: [monitorDownTrigger],
})
