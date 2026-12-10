import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function grafanaRequest(auth: { baseUrl: string; apiKey: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Grafana API error (${response.status}): ${error}`)
  }
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listDashboardsAction = createAction({
  name: 'list_dashboards',
  displayName: 'List Dashboards',
  description: 'Search and list dashboards in Grafana',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional search term to filter dashboards', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'Filter dashboards by tag', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { query, tag, limit } = context.propsValue as unknown as { query?: string; tag?: string; limit?: number }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const params = new URLSearchParams({ type: 'dash-db' })
    if (query) params.set('query', query)
    if (tag) params.set('tag', tag)
    if (limit) params.set('limit', String(limit))
    return grafanaRequest(auth, `/api/search?${params}`)
  },
})

const getDashboardAction = createAction({
  name: 'get_dashboard',
  displayName: 'Get Dashboard',
  description: 'Get a dashboard by its UID',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'Dashboard UID', description: 'The unique identifier of the dashboard', required: true }),
  },
  async run(context) {
    const { uid } = context.propsValue as unknown as { uid: string }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, `/api/dashboards/uid/${encodeURIComponent(uid)}`)
  },
})

const createAlertRuleAction = createAction({
  name: 'create_alert_rule',
  displayName: 'Create Alert Rule',
  description: 'Create a new alert rule via the provisioning API',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', description: 'Name of the alert rule', required: true }),
    ruleGroup: Property.ShortText({ displayName: 'Rule Group', description: 'The rule group this alert belongs to', required: true }),
    folderUID: Property.ShortText({ displayName: 'Folder UID', description: 'UID of the folder to store the rule in', required: true }),
    condition: Property.ShortText({ displayName: 'Condition', description: 'Reference to the condition query (e.g., B)', required: true, defaultValue: 'B' }),
    forDuration: Property.ShortText({ displayName: 'For Duration', description: 'How long the condition must be true before firing (e.g., 5m)', required: false, defaultValue: '5m' }),
    data: Property.Json({ displayName: 'Data (Queries)', description: 'Array of query objects with refId, datasourceUid, and model', required: true }),
    labels: Property.Object({ displayName: 'Labels', description: 'Key-value labels for the alert rule', required: false }),
    annotations: Property.Object({ displayName: 'Annotations', description: 'Key-value annotations (e.g., summary, description)', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const { title, ruleGroup, folderUID, condition, forDuration, data, labels, annotations, confirmCreate } = context.propsValue as unknown as {
      title: string; ruleGroup: string; folderUID: string; condition: string; forDuration?: string
      data: unknown; labels?: Record<string, unknown>; annotations?: Record<string, unknown>; confirmCreate?: boolean
    }
    if (confirmCreate !== true) throw new Error('Confirm Create Alert Rule must be checked before creating a Grafana alert rule.')
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const body: Record<string, unknown> = {
      title,
      ruleGroup,
      folderUID,
      condition,
      for: forDuration ?? '5m',
      data,
    }
    if (labels) body.labels = labels
    if (annotations) body.annotations = annotations
    return grafanaRequest(auth, '/api/v1/provisioning/alert-rules', 'POST', body)
  },
})

const getAlertRuleAction = createAction({
  name: 'get_alert_rule',
  displayName: 'Get Alert Rule',
  description: 'Get a Grafana-managed alert rule by UID via the provisioning API.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'Alert Rule UID', required: true }),
  },
  async run(context) {
    const { uid } = context.propsValue as { uid: string }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, `/api/v1/provisioning/alert-rules/${encodeURIComponent(uid)}`)
  },
})

const updateAlertRuleAction = createAction({
  name: 'update_alert_rule',
  displayName: 'Update Alert Rule',
  description: 'Update one Grafana-managed alert rule by exact UID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'Alert Rule UID', required: true }),
    body: Property.Json({ displayName: 'Alert Rule Body', description: 'Full provisioning API alert rule body.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const { uid, body, confirmUpdate } = context.propsValue as { uid: string; body: Record<string, unknown>; confirmUpdate?: boolean }
    if (confirmUpdate !== true) throw new Error('Confirm Update Alert Rule must be checked before updating a Grafana alert rule.')
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, `/api/v1/provisioning/alert-rules/${encodeURIComponent(uid)}`, 'PUT', body)
  },
})

const deleteAlertRuleAction = createAction({
  name: 'delete_alert_rule',
  displayName: 'Delete Alert Rule',
  description: 'Delete one Grafana-managed alert rule by exact UID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'Alert Rule UID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const { uid, confirmDelete } = context.propsValue as { uid: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete Alert Rule must be checked before deleting a Grafana alert rule.')
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, `/api/v1/provisioning/alert-rules/${encodeURIComponent(uid)}`, 'DELETE')
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alert Rules',
  description: 'List all provisioned alert rules',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, '/api/v1/provisioning/alert-rules')
  },
})

const listContactPointsAction = createAction({
  name: 'list_contact_points',
  displayName: 'List Contact Points',
  description: 'List Grafana alerting contact points through the provisioning API.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, '/api/v1/provisioning/contact-points')
  },
})

const listAlertmanagerAlertsAction = createAction({
  name: 'list_alertmanager_alerts',
  displayName: 'List Alertmanager Alerts',
  description: 'List active alerts from Grafana Alertmanager.',
  requireAuth: true,
  props: {
    active: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }),
    silenced: Property.Checkbox({ displayName: 'Silenced', required: false }),
    inhibited: Property.Checkbox({ displayName: 'Inhibited', required: false }),
    filter: Property.Array({ displayName: 'Label Filters', description: 'Optional filters such as alertname=HighCPU.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { active?: boolean; silenced?: boolean; inhibited?: boolean; filter?: string[] }
    const params = new URLSearchParams()
    if (props.active !== undefined) params.set('active', String(props.active))
    if (props.silenced !== undefined) params.set('silenced', String(props.silenced))
    if (props.inhibited !== undefined) params.set('inhibited', String(props.inhibited))
    if (Array.isArray(props.filter)) {
      for (const filter of props.filter) if (filter) params.append('filter', filter)
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const query = params.toString()
    return grafanaRequest(auth, `/api/alertmanager/grafana/api/v2/alerts${query ? `?${query}` : ''}`)
  },
})

const alertFiredTrigger = createTrigger({
  name: 'alert_fired',
  displayName: 'Alert Fired',
  description: 'Triggers when a Grafana alert fires via a webhook contact point',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    receiver: 'weavz-webhook',
    status: 'firing',
    alerts: [
      {
        status: 'firing',
        labels: { alertname: 'HighCPU', severity: 'critical' },
        annotations: { summary: 'CPU usage is above 90%' },
        startsAt: '2025-01-01T00:00:00Z',
        endsAt: '0001-01-01T00:00:00Z',
        generatorURL: 'https://grafana.example.com/alerting/grafana/abc123/view',
      },
    ],
    groupLabels: { alertname: 'HighCPU' },
    commonLabels: { alertname: 'HighCPU' },
    externalURL: 'https://grafana.example.com/',
  },
  async onEnable(context) {
    // User must manually configure a webhook contact point in Grafana
    // pointing to context.webhookUrl. Store the webhook URL for reference.
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Grafana HTTP API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /api/dashboards/uid/abc123)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return grafanaRequest(auth, path, method, body ?? undefined)
  },
})

export const grafana = createPiece({
  displayName: 'Grafana',
  description: 'Open-source observability platform for metrics, logs, and traces visualization',
  logoUrl: 'https://weavz.io/integrations/grafana.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Grafana instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Grafana instance URL (e.g., https://your-instance.grafana.net)', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Grafana API key or service account token', required: true }),
    },
  }),
  actions: [
    listDashboardsAction,
    getDashboardAction,
    createAlertRuleAction,
    getAlertRuleAction,
    updateAlertRuleAction,
    deleteAlertRuleAction,
    listAlertsAction,
    listContactPointsAction,
    listAlertmanagerAlertsAction,
    customApiCallAction,
  ],
  triggers: [alertFiredTrigger],
})
