import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type PrometheusAuth = {
  baseUrl: string
  bearerToken?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (!hasValue(value)) return
  params.set(key, String(value))
}

function addRepeatedParam(params: URLSearchParams, key: string, value: unknown) {
  if (!Array.isArray(value)) return
  for (const item of value) {
    if (hasValue(item)) params.append(key, String(item))
  }
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Prometheus base URL is required.')
  const trimmed = value.trim().replace(/\/+$/, '')
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error()
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    throw new Error('Prometheus base URL must be a valid HTTP(S) URL.')
  }
}

function getAuth(auth: unknown): PrometheusAuth {
  const value = customAuthPropsWithLegacySecret<PrometheusAuth>(
    auth,
    baseUrl => ({ baseUrl }),
    'Prometheus authentication',
  )
  return {
    baseUrl: normalizeBaseUrl(value.baseUrl),
    bearerToken: typeof value.bearerToken === 'string' && value.bearerToken.trim() ? value.bearerToken.trim() : undefined,
  }
}

async function prometheusRequest(auth: PrometheusAuth, path: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (auth.bearerToken) headers.Authorization = `Bearer ${auth.bearerToken}`

  const response = await fetch(`${auth.baseUrl}${path}`, { headers })
  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!response.ok) {
    throw new Error(`Prometheus API error (${response.status}): ${text || response.statusText}`)
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const body = parsed as JsonObject
    if (body.status === 'error') {
      throw new Error(`Prometheus API error: ${String(body.error ?? body.errorType ?? 'Unknown error')}`)
    }
  }
  return parsed
}

function clampLimit(value: unknown, defaultValue = 100, max = 1000): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

const prometheusAuth = PieceAuth.CustomAuth({
  displayName: 'Prometheus HTTP API',
  description: 'Prometheus HTTP API base URL with an optional bearer token for managed or proxied Prometheus-compatible endpoints.',
  required: true,
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Prometheus server URL, for example https://prometheus.example.com.',
      required: true,
    }),
    bearerToken: PieceAuth.SecretText({
      displayName: 'Bearer Token',
      description: 'Optional bearer token if your Prometheus endpoint is protected by a proxy or managed service.',
      required: false,
    }),
  },
})

const instantQueryAction = createAction({
  name: 'instant_query',
  displayName: 'Instant Query',
  description: 'Run a PromQL instant query through the stable /api/v1/query endpoint.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'PromQL Query', required: true }),
    time: Property.ShortText({ displayName: 'Evaluation Time', description: 'Optional RFC3339 or Unix timestamp.', required: false }),
    timeout: Property.ShortText({ displayName: 'Timeout', description: 'Optional duration such as 30s.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addParam(params, 'time', props.time)
    addParam(params, 'timeout', props.timeout)
    return prometheusRequest(getAuth(context.auth), `/api/v1/query${queryString(params)}`)
  },
})

const rangeQueryAction = createAction({
  name: 'range_query',
  displayName: 'Range Query',
  description: 'Run a PromQL range query through the stable /api/v1/query_range endpoint.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'PromQL Query', required: true }),
    start: Property.ShortText({ displayName: 'Start', description: 'RFC3339 or Unix timestamp.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'RFC3339 or Unix timestamp.', required: true }),
    step: Property.ShortText({ displayName: 'Step', description: 'Query resolution step such as 30s or 1m.', required: true }),
    timeout: Property.ShortText({ displayName: 'Timeout', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addParam(params, 'start', props.start)
    addParam(params, 'end', props.end)
    addParam(params, 'step', props.step)
    addParam(params, 'timeout', props.timeout)
    return prometheusRequest(getAuth(context.auth), `/api/v1/query_range${queryString(params)}`)
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List active Prometheus alerts from /api/v1/alerts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return prometheusRequest(getAuth(context.auth), '/api/v1/alerts')
  },
})

const listRulesAction = createAction({
  name: 'list_rules',
  displayName: 'List Rules',
  description: 'List alerting and recording rules, optionally filtered by rule type and file.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Rule Type',
      required: false,
      options: { options: [{ label: 'Alert', value: 'alert' }, { label: 'Record', value: 'record' }] },
    }),
    ruleName: Property.ShortText({ displayName: 'Rule Name', required: false }),
    file: Property.ShortText({ displayName: 'File', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'type', props.type)
    addParam(params, 'rule_name[]', props.ruleName)
    addParam(params, 'file[]', props.file)
    return prometheusRequest(getAuth(context.auth), `/api/v1/rules${queryString(params)}`)
  },
})

const listTargetsAction = createAction({
  name: 'list_targets',
  displayName: 'List Targets',
  description: 'List scrape targets and health state from /api/v1/targets.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Dropped', value: 'dropped' }, { label: 'Any', value: 'any' }] },
    }),
    scrapePool: Property.ShortText({ displayName: 'Scrape Pool', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'state', props.state)
    addParam(params, 'scrapePool', props.scrapePool)
    return prometheusRequest(getAuth(context.auth), `/api/v1/targets${queryString(params)}`)
  },
})

const getStatusAction = createAction({
  name: 'get_status',
  displayName: 'Get Status',
  description: 'Read Prometheus status endpoints such as runtime info, build info, config, flags, and TSDB stats.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status Endpoint',
      required: true,
      defaultValue: 'runtimeinfo',
      options: {
        options: [
          { label: 'Runtime Info', value: 'runtimeinfo' },
          { label: 'Build Info', value: 'buildinfo' },
          { label: 'Config', value: 'config' },
          { label: 'Flags', value: 'flags' },
          { label: 'TSDB', value: 'tsdb' },
        ],
      },
    }),
  },
  async run(context) {
    const { status } = context.propsValue as { status: string }
    return prometheusRequest(getAuth(context.auth), `/api/v1/status/${encodeURIComponent(status)}`)
  },
})

const listSeriesAction = createAction({
  name: 'list_series',
  displayName: 'List Series',
  description: 'Find metric series matching one or more Prometheus selectors.',
  requireAuth: true,
  props: {
    match: Property.Array({ displayName: 'Match Selectors', description: 'Prometheus match[] selectors.', required: true }),
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    limit: Property.Number({ displayName: 'Return Limit', description: 'Client-side cap for large responses.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addRepeatedParam(params, 'match[]', props.match)
    addParam(params, 'start', props.start)
    addParam(params, 'end', props.end)
    const response = await prometheusRequest(getAuth(context.auth), `/api/v1/series${queryString(params)}`) as JsonObject
    if (Array.isArray(response.data)) {
      return { ...response, data: response.data.slice(0, clampLimit(props.limit, 100, 1000)) }
    }
    return response
  },
})

function alertKey(alert: JsonObject): string {
  const labels = alert.labels && typeof alert.labels === 'object' && !Array.isArray(alert.labels) ? alert.labels as JsonObject : {}
  return JSON.stringify(labels)
}

const firingAlertTrigger = createTrigger({
  name: 'firing_alert',
  displayName: 'Firing Alert',
  description: 'Poll Prometheus for newly firing alerts.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    alertName: Property.ShortText({ displayName: 'Alert Name', description: 'Optional alertname label filter.', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', description: 'Optional severity label filter.', required: false }),
  },
  sampleData: {
    labels: { alertname: 'HighErrorRate', severity: 'critical', service: 'api' },
    annotations: { summary: 'High error rate' },
    state: 'firing',
    activeAt: '2026-06-21T12:00:00Z',
    _dedupe_key: '{"alertname":"HighErrorRate","service":"api","severity":"critical"}',
  },
  async onEnable(context) {
    const response = await prometheusRequest(getAuth(context.auth), '/api/v1/alerts') as JsonObject
    const alerts = response.data && typeof response.data === 'object' && !Array.isArray(response.data)
      ? ((response.data as JsonObject).alerts ?? [])
      : []
    const firing = Array.isArray(alerts) ? alerts.filter((alert) => (alert as JsonObject).state === 'firing').map((alert) => alertKey(alert as JsonObject)) : []
    await context.store.put('knownFiringAlerts', firing)
  },
  async onDisable(context) {
    await context.store.delete('knownFiringAlerts')
  },
  async run(context) {
    const response = await prometheusRequest(getAuth(context.auth), '/api/v1/alerts') as JsonObject
    const data = response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data as JsonObject : {}
    const alerts = Array.isArray(data.alerts) ? data.alerts as JsonObject[] : []
    const props = context.propsValue as { alertName?: string; severity?: string }
    const previous = ((await context.store.get('knownFiringAlerts')) as string[] | null) ?? []
    const firing = alerts.filter((alert) => {
      if (alert.state !== 'firing') return false
      const labels = alert.labels && typeof alert.labels === 'object' && !Array.isArray(alert.labels) ? alert.labels as JsonObject : {}
      if (props.alertName && labels.alertname !== props.alertName) return false
      if (props.severity && labels.severity !== props.severity) return false
      return true
    })
    const currentKeys = firing.map(alertKey)
    await context.store.put('knownFiringAlerts', currentKeys)
    return firing
      .filter((alert) => !previous.includes(alertKey(alert)))
      .map((alert) => ({ ...alert, _dedupe_key: alertKey(alert) }))
  },
})

export const prometheus = createPiece({
  displayName: 'Prometheus',
  description: 'Prometheus metrics, PromQL queries, targets, rules, status, and firing alerts',
  logoUrl: 'https://weavz.io/integrations/prometheus.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: prometheusAuth,
  actions: [
    instantQueryAction,
    rangeQueryAction,
    listAlertsAction,
    listRulesAction,
    listTargetsAction,
    getStatusAction,
    listSeriesAction,
  ],
  triggers: [firingAlertTrigger],
})
