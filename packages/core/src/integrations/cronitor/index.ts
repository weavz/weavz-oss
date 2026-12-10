import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const API_BASE_URL = 'https://cronitor.io/api'
const TELEMETRY_BASE_URL = 'https://cronitor.link/p'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function toArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean)
  throw new Error(`${label} must be a JSON array or comma-separated list.`)
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    if (hasValue(value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function cronitorRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${btoa(`${apiKey}:`)}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!response.ok) throw new Error(`Cronitor API error (${response.status}): ${text || response.statusText}`)
  return text ? parsed : { success: true }
}

function monitorBody(props: JsonObject): JsonObject {
  return compact({
    type: props.type,
    key: props.key,
    name: props.name,
    schedule: props.schedule,
    timezone: props.timezone,
    group: props.group,
    platform: props.platform,
    notify: toArray(props.notify, 'Notify'),
    tags: toArray(props.tags, 'Tags'),
    assertions: toArray(props.assertions, 'Assertions'),
    note: props.note,
    request: parseJsonObject(props.request, 'Request'),
    grace_seconds: props.graceSeconds,
    failure_tolerance: props.failureTolerance,
  })
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Cronitor API access by listing monitors.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), '/monitors')
  },
})

const listMonitorsAction = createAction({
  name: 'list_monitors',
  displayName: 'List Monitors',
  description: 'List Cronitor monitors with type, group, tag, state, search, and pagination filters.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: ['job', 'check', 'heartbeat', 'site'].map((value) => ({ label: value, value })) },
    }),
    group: Property.ShortText({ displayName: 'Group', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: ['passing', 'failing', 'paused'].map((value) => ({ label: value, value })) },
    }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: ['created', '-created', 'name', '-name'].map((value) => ({ label: value, value })) },
    }),
  },
  async run(context) {
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors${queryString(context.propsValue as JsonObject)}`)
  },
})

const getMonitorAction = createAction({
  name: 'get_monitor',
  displayName: 'Get Monitor',
  description: 'Retrieve one Cronitor monitor by key.',
  requireAuth: true,
  props: {
    monitorKey: Property.ShortText({ displayName: 'Monitor Key', required: true }),
  },
  async run(context) {
    const { monitorKey } = context.propsValue as { monitorKey: string }
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors/${encodeURIComponent(monitorKey)}`)
  },
})

const searchMonitorsAction = createAction({
  name: 'search_monitors',
  displayName: 'Search Monitors',
  description: 'Search Cronitor monitors using scoped search syntax such as job:backup or tag:critical.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as { query: string }
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/search${queryString({ query })}`)
  },
})

const createMonitorAction = createAction({
  name: 'create_monitor',
  displayName: 'Create Monitor',
  description: 'Create a Cronitor job, check, heartbeat, or site monitor.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      options: { options: ['job', 'check', 'heartbeat', 'site'].map((value) => ({ label: value, value })) },
    }),
    key: Property.ShortText({ displayName: 'Key', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    schedule: Property.ShortText({ displayName: 'Schedule', description: 'Cron expression or interval such as every 1 min.', required: false }),
    request: Property.Json({ displayName: 'Request', description: 'JSON request object for check monitors.', required: false }),
    assertions: Property.Json({ displayName: 'Assertions', description: 'JSON array or comma-separated assertion strings.', required: false }),
    notify: Property.Json({ displayName: 'Notify', description: 'JSON array or comma-separated notification target keys.', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'JSON array or comma-separated tags.', required: false }),
    group: Property.ShortText({ displayName: 'Group', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
    platform: Property.ShortText({ displayName: 'Platform', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    graceSeconds: Property.Number({ displayName: 'Grace Seconds', required: false }),
    failureTolerance: Property.Number({ displayName: 'Failure Tolerance', required: false }),
  },
  async run(context) {
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), '/monitors', 'POST', monitorBody(context.propsValue as JsonObject))
  },
})

const updateMonitorAction = createAction({
  name: 'update_monitor',
  displayName: 'Update Monitor',
  description: 'Create or update one Cronitor monitor through the monitor upsert API.',
  requireAuth: true,
  props: createMonitorAction.props,
  async run(context) {
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), '/monitors', 'PUT', {
      monitors: [monitorBody(context.propsValue as JsonObject)],
    })
  },
})

const pauseMonitorAction = createAction({
  name: 'pause_monitor',
  displayName: 'Pause Monitor',
  description: 'Pause alerting for one Cronitor monitor by key.',
  requireAuth: true,
  props: {
    monitorKey: Property.ShortText({ displayName: 'Monitor Key', required: true }),
    hours: Property.Number({ displayName: 'Hours', description: 'Optional pause duration in hours.', required: false }),
  },
  async run(context) {
    const { monitorKey, hours } = context.propsValue as { monitorKey: string; hours?: number }
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors/${encodeURIComponent(monitorKey)}/pause${queryString({ hours })}`, 'POST')
  },
})

const deleteMonitorAction = createAction({
  name: 'delete_monitor',
  displayName: 'Delete Monitor',
  description: 'Delete one Cronitor monitor by exact key.',
  requireAuth: true,
  props: {
    monitorKey: Property.ShortText({ displayName: 'Monitor Key', required: true }),
    confirmMonitorKey: Property.ShortText({ displayName: 'Confirm Monitor Key', description: 'Must exactly match Monitor Key.', required: true }),
  },
  async run(context) {
    const { monitorKey, confirmMonitorKey } = context.propsValue as { monitorKey: string; confirmMonitorKey: string }
    if (confirmMonitorKey !== monitorKey) throw new Error('Confirm Monitor Key must exactly match Monitor Key.')
    return cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors/${encodeURIComponent(monitorKey)}`, 'DELETE')
  },
})

const sendTelemetryEventAction = createAction({
  name: 'send_telemetry_event',
  displayName: 'Send Telemetry Event',
  description: 'Send a Cronitor telemetry ping for job lifecycle, heartbeat, or metrics.',
  requireAuth: true,
  props: {
    monitorKey: Property.ShortText({ displayName: 'Monitor Key', required: true }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: ['run', 'complete', 'fail', 'ok'].map((value) => ({ label: value, value })) },
    }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    host: Property.ShortText({ displayName: 'Host', required: false }),
    env: Property.ShortText({ displayName: 'Environment', required: false }),
    series: Property.ShortText({ displayName: 'Series', description: 'Correlates run and complete/fail events.', required: false }),
    statusCode: Property.Number({ displayName: 'Status Code', required: false }),
    metrics: Property.ShortText({ displayName: 'Metrics', description: 'Comma-separated metric entries such as count:100,duration:42.', required: false }),
  },
  async run(context) {
    const apiKey = secretTextValue(context.auth, 'Cronitor API key')
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({
      state: props.state,
      message: props.message,
      host: props.host,
      env: props.env,
      series: props.series,
      status_code: props.statusCode,
    })) {
      if (hasValue(value)) params.set(key, String(value))
    }
    for (const metric of String(props.metrics ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
      params.append('metric', metric)
    }
    const query = params.toString()
    const response = await fetch(`${TELEMETRY_BASE_URL}/${encodeURIComponent(apiKey)}/${encodeURIComponent(String(props.monitorKey))}${query ? `?${query}` : ''}`)
    const text = await response.text()
    if (!response.ok) throw new Error(`Cronitor telemetry error (${response.status}): ${text || response.statusText}`)
    return { success: true, status: response.status, body: text || undefined }
  },
})

const monitorStateChangedTrigger = createTrigger({
  name: 'monitor_state_changed',
  displayName: 'Monitor State Changed',
  description: 'Poll Cronitor monitors and emit monitors whose state changed after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State Filter',
      required: false,
      options: { options: ['passing', 'failing', 'paused'].map((value) => ({ label: value, value })) },
    }),
  },
  sampleData: {
    key: 'nightly-backup-job',
    name: 'Nightly backup job',
    state: 'failing',
  },
  async onEnable(context) {
    const data = await cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors${queryString(context.propsValue as JsonObject)}`) as JsonObject
    const monitors = Array.isArray(data.monitors) ? data.monitors as JsonObject[] : Array.isArray(data) ? data as JsonObject[] : []
    await context.store.put('stateSnapshot', JSON.stringify(Object.fromEntries(monitors.map((monitor) => [String(monitor.key), String(monitor.state ?? '')]))))
  },
  async onDisable(context) {
    await context.store.delete('stateSnapshot')
  },
  async run(context) {
    const data = await cronitorRequest(secretTextValue(context.auth, 'Cronitor API key'), `/monitors${queryString(context.propsValue as JsonObject)}`) as JsonObject
    const monitors = Array.isArray(data.monitors) ? data.monitors as JsonObject[] : Array.isArray(data) ? data as JsonObject[] : []
    const previous = JSON.parse(((await context.store.get('stateSnapshot')) as string | null) ?? '{}') as Record<string, string>
    const next = Object.fromEntries(monitors.map((monitor) => [String(monitor.key), String(monitor.state ?? '')]))
    await context.store.put('stateSnapshot', JSON.stringify(next))
    return monitors.filter((monitor) => previous[String(monitor.key)] !== undefined && previous[String(monitor.key)] !== String(monitor.state ?? ''))
  },
})

export const cronitor = createPiece({
  displayName: 'Cronitor',
  description: 'Cron job, heartbeat, uptime, and site monitoring with telemetry pings.',
  logoUrl: 'https://weavz.io/integrations/cronitor.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Cronitor API key with monitor read/write and telemetry scopes as needed.',
    required: true,
  }),
  actions: [
    validateConnectionAction,
    listMonitorsAction,
    getMonitorAction,
    searchMonitorsAction,
    createMonitorAction,
    updateMonitorAction,
    pauseMonitorAction,
    deleteMonitorAction,
    sendTelemetryEventAction,
  ],
  triggers: [monitorStateChangedTrigger],
})
