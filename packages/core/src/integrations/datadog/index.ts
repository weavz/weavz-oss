import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type DatadogAuth = {
  apiKey: string
  appKey?: string
  site?: string
}

type JsonObject = Record<string, unknown>

const DATADOG_SITES = [
  { label: 'US1', value: 'datadoghq.com' },
  { label: 'US3', value: 'us3.datadoghq.com' },
  { label: 'US5', value: 'us5.datadoghq.com' },
  { label: 'EU', value: 'datadoghq.eu' },
  { label: 'AP1', value: 'ap1.datadoghq.com' },
  { label: 'AP2', value: 'ap2.datadoghq.com' },
  { label: 'US1-FED', value: 'ddog-gov.com' },
]

const datadogAuth = PieceAuth.CustomAuth({
  displayName: 'Connection',
  description: 'Datadog authentication requires an API key and a site. Read/configuration endpoints also require an application key.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'Datadog API Key',
      required: true,
    }),
    appKey: PieceAuth.SecretText({
      displayName: 'Datadog Application Key',
      description: 'Required for monitors, incidents, logs search, and most read endpoints.',
      required: false,
    }),
    site: Property.StaticDropdown({
      displayName: 'Site',
      required: true,
      defaultValue: 'datadoghq.com',
      options: { options: DATADOG_SITES },
    }),
  },
})

function getAuth(auth: unknown): DatadogAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: DatadogAuth }).props
    : auth as DatadogAuth | undefined
  if (!value?.apiKey) throw new Error('Datadog API key is required.')
  return value
}

function datadogApiBase(auth: DatadogAuth): string {
  const site = auth.site || 'datadoghq.com'
  return `https://api.${site}`
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

function addArrayParam(params: URLSearchParams, key: string, values: unknown) {
  if (!Array.isArray(values)) return
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') params.append(key, String(value))
  }
}

function clampLimit(value: unknown, defaultValue: number, max: number): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function datadogRequest(
  auth: DatadogAuth,
  path: string,
  method = 'GET',
  body?: JsonObject,
  appKeyRequired = true,
): Promise<unknown> {
  if (appKeyRequired && !auth.appKey) {
    throw new Error('Datadog application key is required for this action.')
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'DD-API-KEY': auth.apiKey,
  }
  if (auth.appKey) headers['DD-APPLICATION-KEY'] = auth.appKey
  if (body) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${datadogApiBase(auth)}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let parsed: unknown = text
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  } else {
    parsed = {}
  }

  if (!response.ok) {
    throw new Error(`Datadog API error (${response.status}): ${text || response.statusText}`)
  }

  return parsed
}

const listMonitorsAction = createAction({
  name: 'list_monitors',
  displayName: 'List Monitors',
  description: 'List monitor definitions with optional tag and name filters. Does not mute or edit monitors.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name Filter', description: 'Optional monitor name filter.', required: false }),
    tags: Property.Array({ displayName: 'Monitor Tags', description: 'Tags to filter by, such as service:api.', required: false }),
    monitorTags: Property.Array({ displayName: 'Monitor Metadata Tags', description: 'Monitor metadata tags to filter by.', required: false }),
    groupStates: Property.Array({ displayName: 'Group States', description: 'Optional states, such as alert, warn, no data, or ok.', required: false }),
    withDowntimes: Property.Checkbox({ displayName: 'Include Downtimes', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'name', props.name)
    addParam(params, 'with_downtimes', props.withDowntimes ? 'true' : undefined)
    if (Array.isArray(props.tags) && props.tags.length) addParam(params, 'tags', props.tags.join(','))
    if (Array.isArray(props.monitorTags) && props.monitorTags.length) addParam(params, 'monitor_tags', props.monitorTags.join(','))
    if (Array.isArray(props.groupStates) && props.groupStates.length) addParam(params, 'group_states', props.groupStates.join(','))
    return datadogRequest(getAuth(context.auth), `/api/v1/monitor${queryString(params)}`)
  },
})

const searchMonitorsAction = createAction({
  name: 'search_monitors',
  displayName: 'Search Monitors',
  description: 'Search monitors using Datadog monitor search syntax.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Monitor search query, for example status:Alert service:api.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 30 }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Optional Datadog sort field.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addParam(params, 'page', props.page ?? 0)
    addParam(params, 'per_page', clampLimit(props.perPage, 30, 100))
    addParam(params, 'sort', props.sort)
    return datadogRequest(getAuth(context.auth), `/api/v1/monitor/search${queryString(params)}`)
  },
})

const getMonitorAction = createAction({
  name: 'get_monitor',
  displayName: 'Get Monitor',
  description: 'Get a monitor by ID.',
  requireAuth: true,
  props: {
    monitorId: Property.Number({ displayName: 'Monitor ID', required: true }),
    groupStates: Property.Array({ displayName: 'Group States', description: 'Optional group states to include.', required: false }),
  },
  async run(context) {
    const { monitorId, groupStates } = context.propsValue as { monitorId: number; groupStates?: string[] }
    const params = new URLSearchParams()
    if (Array.isArray(groupStates) && groupStates.length) addParam(params, 'group_states', groupStates.join(','))
    return datadogRequest(getAuth(context.auth), `/api/v1/monitor/${encodeURIComponent(String(monitorId))}${queryString(params)}`)
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List Datadog Incident Management incidents.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query Filter', description: 'Optional Datadog incidents filter query.', required: false }),
    include: Property.Array({ displayName: 'Include', description: 'Related resources to include, such as responders or attachments.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    pageOffset: Property.Number({ displayName: 'Page Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'filter[query]', props.query)
    addParam(params, 'page[size]', clampLimit(props.pageSize, 25, 100))
    addParam(params, 'page[offset]', props.pageOffset ?? 0)
    if (Array.isArray(props.include) && props.include.length) addParam(params, 'include', props.include.join(','))
    return datadogRequest(getAuth(context.auth), `/api/v2/incidents${queryString(params)}`)
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get a Datadog incident by ID.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    include: Property.Array({ displayName: 'Include', description: 'Related resources to include.', required: false }),
  },
  async run(context) {
    const { incidentId, include } = context.propsValue as { incidentId: string; include?: string[] }
    const params = new URLSearchParams()
    if (Array.isArray(include) && include.length) addParam(params, 'include', include.join(','))
    return datadogRequest(getAuth(context.auth), `/api/v2/incidents/${encodeURIComponent(incidentId)}${queryString(params)}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'Query Datadog events by time range, tags, priority, and source.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start Unix Timestamp', description: 'POSIX timestamp in seconds.', required: true }),
    end: Property.Number({ displayName: 'End Unix Timestamp', description: 'POSIX timestamp in seconds.', required: true }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [{ label: 'Normal', value: 'normal' }, { label: 'Low', value: 'low' }] },
    }),
    sources: Property.Array({ displayName: 'Sources', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    unaggregated: Property.Checkbox({ displayName: 'Unaggregated', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'start', props.start)
    addParam(params, 'end', props.end)
    addParam(params, 'priority', props.priority)
    if (Array.isArray(props.sources) && props.sources.length) addParam(params, 'sources', props.sources.join(','))
    if (Array.isArray(props.tags) && props.tags.length) addParam(params, 'tags', props.tags.join(','))
    addParam(params, 'page', props.page ?? 0)
    addParam(params, 'unaggregated', props.unaggregated ? 'true' : undefined)
    return datadogRequest(getAuth(context.auth), `/api/v1/events${queryString(params)}`)
  },
})

const postEventAction = createAction({
  name: 'post_event',
  displayName: 'Post Event',
  description: 'Post a Datadog event for deployment or incident context. This does not create or modify monitors.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      defaultValue: 'normal',
      options: { options: [{ label: 'Normal', value: 'normal' }, { label: 'Low', value: 'low' }] },
    }),
    alertType: Property.StaticDropdown({
      displayName: 'Alert Type',
      required: false,
      options: {
        options: [
          { label: 'Info', value: 'info' },
          { label: 'Success', value: 'success' },
          { label: 'Warning', value: 'warning' },
          { label: 'Error', value: 'error' },
        ],
      },
    }),
    sourceTypeName: Property.ShortText({ displayName: 'Source Type Name', required: false }),
    host: Property.ShortText({ displayName: 'Host', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body: JsonObject = {
      title: props.title,
      text: props.text,
      priority: props.priority ?? 'normal',
    }
    if (Array.isArray(props.tags) && props.tags.length) body.tags = props.tags
    if (props.alertType) body.alert_type = props.alertType
    if (props.sourceTypeName) body.source_type_name = props.sourceTypeName
    if (props.host) body.host = props.host
    return datadogRequest(getAuth(context.auth), '/api/v1/events', 'POST', body, false)
  },
})

const searchLogsAction = createAction({
  name: 'search_logs',
  displayName: 'Search Logs',
  description: 'Search Datadog logs with a bounded query and cursor pagination.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Datadog log search query.', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO-8601 timestamp or relative value such as now-15m.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO-8601 timestamp or relative value such as now.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 1000.', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: '-timestamp',
      options: { options: [{ label: 'Newest First', value: '-timestamp' }, { label: 'Oldest First', value: 'timestamp' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body: JsonObject = {
      filter: {
        query: props.query || '*',
        from: props.from || 'now-15m',
        to: props.to || 'now',
      },
      page: {
        limit: clampLimit(props.limit, 25, 1000),
      },
      sort: props.sort || '-timestamp',
    }
    if (props.cursor) (body.page as JsonObject).cursor = props.cursor
    return datadogRequest(getAuth(context.auth), '/api/v2/logs/events/search', 'POST', body)
  },
})

const sendLogAction = createAction({
  name: 'send_log',
  displayName: 'Send Log',
  description: 'Send one log entry to Datadog HTTP log intake.',
  requireAuth: true,
  props: {
    message: Property.LongText({ displayName: 'Message', required: true }),
    service: Property.ShortText({ displayName: 'Service', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    hostname: Property.ShortText({ displayName: 'Hostname', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    attributes: Property.Json({ displayName: 'Additional Attributes', description: 'Optional JSON object merged into the log.', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonObject
    const log: JsonObject = {
      message: props.message,
    }
    if (props.service) log.service = props.service
    if (props.source) log.ddsource = props.source
    if (props.hostname) log.hostname = props.hostname
    if (Array.isArray(props.tags) && props.tags.length) log.ddtags = props.tags.join(',')
    if (props.attributes && typeof props.attributes === 'object' && !Array.isArray(props.attributes)) {
      Object.assign(log, props.attributes)
    }

    const response = await fetch(`https://http-intake.logs.${auth.site || 'datadoghq.com'}/api/v2/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'DD-API-KEY': auth.apiKey,
      },
      body: JSON.stringify(log),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`Datadog logs intake error (${response.status}): ${text || response.statusText}`)
    }
    if (!text) return { ok: true }
    try {
      return JSON.parse(text)
    } catch {
      return { ok: true, body: text }
    }
  },
})

export const datadog = createPiece({
  displayName: 'Datadog',
  description: 'Monitoring, incident management, logs, and observability platform',
  logoUrl: 'https://weavz.io/integrations/datadog.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: datadogAuth,
  actions: [
    listMonitorsAction,
    searchMonitorsAction,
    getMonitorAction,
    listIncidentsAction,
    getIncidentAction,
    listEventsAction,
    postEventAction,
    searchLogsAction,
    sendLogAction,
  ],
  triggers: [],
})
