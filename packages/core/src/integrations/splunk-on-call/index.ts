import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type SplunkOnCallAuth = {
  apiId: string
  apiKey: string
}

const BASE_URL = 'https://api.victorops.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function getAuth(auth: unknown): SplunkOnCallAuth {
  const value = customAuthProps<SplunkOnCallAuth>(auth, 'Splunk On-Call authentication')
  if (!value.apiId) throw new Error('Splunk On-Call API ID is required.')
  if (!value.apiKey) throw new Error('Splunk On-Call API key is required.')
  return value
}

async function onCallRequest(auth: SplunkOnCallAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-VO-Api-Id': auth.apiId,
    'X-VO-Api-Key': auth.apiKey,
  }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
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
  if (!response.ok) {
    throw new Error(`Splunk On-Call API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function incidentNumbers(value: unknown): string[] {
  if (Array.isArray(value)) {
    const items = value.map(item => String(item).trim()).filter(Boolean)
    if (!items.length) throw new Error('At least one incident number is required.')
    return items
  }
  if (typeof value === 'string' && value.trim()) return value.split(',').map(item => item.trim()).filter(Boolean)
  throw new Error('Incident number is required.')
}

const splunkOnCallAuth = PieceAuth.CustomAuth({
  displayName: 'Splunk On-Call API',
  description: 'Splunk On-Call API ID and API key from Integrations > API.',
  required: true,
  props: {
    apiId: Property.ShortText({ displayName: 'API ID', required: true }),
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
  },
})

const listIncidentsAction = createAction({
  name: 'list_current_incidents',
  displayName: 'List Current Incidents',
  description: 'List currently open, acknowledged, and recently resolved Splunk On-Call incidents.',
  requireAuth: true,
  props: {},
  async run(context) {
    return onCallRequest(getAuth(context.auth), '/api-public/v1/incidents')
  },
})

const searchIncidentHistoryAction = createAction({
  name: 'search_incident_history',
  displayName: 'Search Incident History',
  description: 'Search incident history with pagination. The reporting endpoint is rate limited to once per minute.',
  requireAuth: true,
  props: {
    incidentNumber: Property.ShortText({ displayName: 'Incident Number Filter', description: 'Single number, comma list, or range such as 20:50.', required: false }),
    currentPhase: Property.ShortText({ displayName: 'Current Phase', description: 'resolved, triggered, acknowledged, or comma-separated values.', required: false }),
    routingKey: Property.ShortText({ displayName: 'Routing Key', required: false }),
    startedAfter: Property.ShortText({ displayName: 'Started After', description: 'ISO 8601 timestamp.', required: false }),
    startedBefore: Property.ShortText({ displayName: 'Started Before', description: 'ISO 8601 timestamp.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'incidentNumber', props.incidentNumber)
    addParam(params, 'currentPhase', props.currentPhase)
    addParam(params, 'routingKey', props.routingKey)
    addParam(params, 'startedAfter', props.startedAfter)
    addParam(params, 'startedBefore', props.startedBefore)
    addParam(params, 'limit', Math.max(1, Math.min(100, Number(props.limit ?? 20))))
    addParam(params, 'offset', props.offset ?? 0)
    return onCallRequest(getAuth(context.auth), `/api-reporting/v2/incidents${queryString(params)}`)
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get detailed data for one Splunk On-Call incident by incident number.',
  requireAuth: true,
  props: {
    incidentNumber: Property.Number({ displayName: 'Incident Number', required: true }),
  },
  async run(context) {
    const { incidentNumber } = context.propsValue as { incidentNumber: number }
    return onCallRequest(getAuth(context.auth), `/api-public/v1/incidents/${encodeURIComponent(String(incidentNumber))}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a manual Splunk On-Call incident for exact users or escalation policies. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    details: Property.LongText({ displayName: 'Details', required: true }),
    userName: Property.ShortText({ displayName: 'Acting Username', required: true }),
    targets: Property.Json({
      displayName: 'Targets',
      description: 'JSON array of { "type": "User"|"EscalationPolicy", "slug": "target-slug" }.',
      required: true,
    }),
    isMultiResponder: Property.Checkbox({ displayName: 'Require All Responders', required: false, defaultValue: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Incident', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCreate !== true) throw new Error('Confirm Create Incident must be checked before creating a Splunk On-Call incident.')
    if (!Array.isArray(props.targets) || !props.targets.length) throw new Error('Targets must be a non-empty JSON array.')
    return onCallRequest(getAuth(context.auth), '/api-public/v1/incidents', 'POST', {
      summary: props.summary,
      details: props.details,
      userName: props.userName,
      targets: props.targets,
      isMultiResponder: props.isMultiResponder === true,
    })
  },
})

function incidentStatusAction(status: 'ack' | 'resolve') {
  return createAction({
    name: status === 'ack' ? 'acknowledge_incident' : 'resolve_incident',
    displayName: status === 'ack' ? 'Acknowledge Incident' : 'Resolve Incident',
    description: status === 'ack'
      ? 'Acknowledge exact Splunk On-Call incident numbers. Requires explicit confirmation.'
      : 'Resolve exact Splunk On-Call incident numbers. Requires explicit confirmation.',
    requireAuth: true,
    props: {
      incidentNumbers: Property.Array({ displayName: 'Incident Numbers', description: 'Exact incident numbers to update.', required: true }),
      userName: Property.ShortText({ displayName: 'Acting Username', required: true }),
      message: Property.LongText({ displayName: 'Message', required: false }),
      confirmUpdate: Property.Checkbox({ displayName: 'Confirm Incident Update', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (props.confirmUpdate !== true) throw new Error('Confirm Incident Update must be checked before updating Splunk On-Call incidents.')
      return onCallRequest(getAuth(context.auth), `/api-public/v1/incidents/${status}`, 'PATCH', {
        userName: props.userName,
        incidentNames: incidentNumbers(props.incidentNumbers),
        ...(hasValue(props.message) ? { message: props.message } : {}),
      })
    },
  })
}

const acknowledgeIncidentAction = incidentStatusAction('ack')
const resolveIncidentAction = incidentStatusAction('resolve')

const getAlertAction = createAction({
  name: 'get_alert',
  displayName: 'Get Alert',
  description: 'Retrieve Splunk On-Call alert details by alert UUID.',
  requireAuth: true,
  props: {
    alertUuid: Property.ShortText({ displayName: 'Alert UUID', required: true }),
  },
  async run(context) {
    const { alertUuid } = context.propsValue as { alertUuid: string }
    return onCallRequest(getAuth(context.auth), `/api-public/v1/alerts/${encodeURIComponent(alertUuid)}`)
  },
})

const listOnCallUsersAction = createAction({
  name: 'list_on_call_users',
  displayName: 'List On-Call Users',
  description: 'Get current on-call users across the organization.',
  requireAuth: true,
  props: {},
  async run(context) {
    return onCallRequest(getAuth(context.auth), '/api-public/v1/oncall/current')
  },
})

const getTeamScheduleAction = createAction({
  name: 'get_team_schedule',
  displayName: 'Get Team Schedule',
  description: 'Get a team on-call schedule.',
  requireAuth: true,
  props: {
    teamSlug: Property.ShortText({ displayName: 'Team Slug', required: true }),
    daysForward: Property.Number({ displayName: 'Days Forward', description: 'Maximum 123.', required: false, defaultValue: 14 }),
    daysSkip: Property.Number({ displayName: 'Days Skip', description: 'Maximum 90.', required: false, defaultValue: 0 }),
    step: Property.Number({ displayName: 'Escalation Step', description: 'Maximum 3.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'daysForward', Math.max(0, Math.min(123, Number(props.daysForward ?? 14))))
    addParam(params, 'daysSkip', Math.max(0, Math.min(90, Number(props.daysSkip ?? 0))))
    addParam(params, 'step', Math.max(0, Math.min(3, Number(props.step ?? 0))))
    return onCallRequest(getAuth(context.auth), `/api-public/v2/team/${encodeURIComponent(String(props.teamSlug))}/oncall/schedule${queryString(params)}`)
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Splunk On-Call teams.',
  requireAuth: true,
  props: {},
  async run(context) {
    return onCallRequest(getAuth(context.auth), '/api-public/v1/team')
  },
})

const listEscalationPoliciesAction = createAction({
  name: 'list_escalation_policies',
  displayName: 'List Escalation Policies',
  description: 'List escalation policy summaries and associated teams.',
  requireAuth: true,
  props: {
    filter: Property.ShortText({ displayName: 'Name Filter', description: 'Optional policy name filter, at least 3 characters.', required: false }),
  },
  async run(context) {
    const { filter } = context.propsValue as { filter?: string }
    const params = new URLSearchParams()
    addParam(params, 'filter', filter)
    return onCallRequest(getAuth(context.auth), `/api-public/v1/policies${queryString(params)}`)
  },
})

const listRoutingKeysAction = createAction({
  name: 'list_routing_keys',
  displayName: 'List Routing Keys',
  description: 'List routing keys with associated teams and escalation policies.',
  requireAuth: true,
  props: {},
  async run(context) {
    return onCallRequest(getAuth(context.auth), '/api-public/v1/org/routing-keys')
  },
})

const listAlertRulesAction = createAction({
  name: 'list_alert_rules',
  displayName: 'List Alert Rules',
  description: 'List Splunk On-Call alert rules.',
  requireAuth: true,
  props: {},
  async run(context) {
    return onCallRequest(getAuth(context.auth), '/api-public/v1/alertRules')
  },
})

const createAlertRuleAction = createAction({
  name: 'create_alert_rule',
  displayName: 'Create Alert Rule',
  description: 'Create a Splunk On-Call alert rule from a raw official API payload. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Alert Rule Body', description: 'Official alert rule request body.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCreate !== true) throw new Error('Confirm Create Alert Rule must be checked before creating a Splunk On-Call alert rule.')
    if (!props.body || typeof props.body !== 'object' || Array.isArray(props.body)) throw new Error('Alert Rule Body must be a JSON object.')
    return onCallRequest(getAuth(context.auth), '/api-public/v1/alertRules', 'POST', props.body as JsonObject)
  },
})

const updateAlertRuleAction = createAction({
  name: 'update_alert_rule',
  displayName: 'Update Alert Rule',
  description: 'Update one Splunk On-Call alert rule by exact rule ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
    body: Property.Json({ displayName: 'Alert Rule Body', description: 'Official alert rule request body.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Alert Rule must be checked before updating a Splunk On-Call alert rule.')
    if (!props.body || typeof props.body !== 'object' || Array.isArray(props.body)) throw new Error('Alert Rule Body must be a JSON object.')
    return onCallRequest(getAuth(context.auth), `/api-public/v1/alertRules/${encodeURIComponent(String(props.ruleId))}`, 'PUT', props.body as JsonObject)
  },
})

const deleteAlertRuleAction = createAction({
  name: 'delete_alert_rule',
  displayName: 'Delete Alert Rule',
  description: 'Delete one Splunk On-Call alert rule by exact rule ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete Alert Rule', required: true, defaultValue: false }),
  },
  async run(context) {
    const { ruleId, confirmDelete } = context.propsValue as { ruleId: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete Alert Rule must be checked before deleting a Splunk On-Call alert rule.')
    return onCallRequest(getAuth(context.auth), `/api-public/v1/alertRules/${encodeURIComponent(ruleId)}`, 'DELETE')
  },
})

const incidentWebhookTrigger = createTrigger({
  name: 'incident_webhook_received',
  displayName: 'Incident Webhook Received',
  description: 'Receive Splunk On-Call outgoing incident webhook payloads. Configure this URL in Splunk On-Call outgoing webhooks.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    INCIDENT: { INCIDENT_ID: '123', CURRENT_PHASE: 'ACKED', SERVICE: 'Checkout API' },
    ALERT: { routing_key: 'platform', state_message: 'High error rate' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const newOrUpdatedIncidentTrigger = createTrigger({
  name: 'new_or_updated_incident',
  displayName: 'New or Updated Incident',
  description: 'Poll current Splunk On-Call incidents for new or changed incident phase/alert count.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    incidentNumber: '123',
    currentPhase: 'UNACKED',
    alertCount: 2,
    lastAlertId: 'alert-uuid',
    _dedupe_key: '123:UNACKED:2:alert-uuid',
  },
  async onEnable(context) {
    const response = await onCallRequest(getAuth(context.auth), '/api-public/v1/incidents') as JsonObject
    const incidents = Array.isArray(response.incidents) ? response.incidents as JsonObject[] : []
    await context.store.put('knownIncidents', incidents.map((incident) => incidentKey(incident)))
  },
  async onDisable(context) {
    await context.store.delete('knownIncidents')
  },
  async run(context) {
    const response = await onCallRequest(getAuth(context.auth), '/api-public/v1/incidents') as JsonObject
    const incidents = Array.isArray(response.incidents) ? response.incidents as JsonObject[] : []
    const previous = ((await context.store.get('knownIncidents')) as string[] | null) ?? []
    const current = incidents.map((incident) => incidentKey(incident))
    await context.store.put('knownIncidents', current)
    return incidents
      .filter((incident) => !previous.includes(incidentKey(incident)))
      .map((incident) => ({ ...incident, _dedupe_key: incidentKey(incident) }))
  },
})

function incidentKey(incident: JsonObject): string {
  return [
    incident.incidentNumber ?? incident.incident_number ?? 'incident',
    incident.currentPhase ?? '',
    incident.alertCount ?? '',
    incident.lastAlertId ?? '',
  ].join(':')
}

export const splunkOnCall = createPiece({
  displayName: 'Splunk On-Call',
  description: 'Splunk On-Call incidents, alerts, escalation policies, teams, routing keys, schedules, and webhooks',
  logoUrl: 'https://weavz.io/integrations/splunk-on-call.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: splunkOnCallAuth,
  actions: [
    listIncidentsAction,
    searchIncidentHistoryAction,
    getIncidentAction,
    createIncidentAction,
    acknowledgeIncidentAction,
    resolveIncidentAction,
    getAlertAction,
    listOnCallUsersAction,
    getTeamScheduleAction,
    listTeamsAction,
    listEscalationPoliciesAction,
    listRoutingKeysAction,
    listAlertRulesAction,
    createAlertRuleAction,
    updateAlertRuleAction,
    deleteAlertRuleAction,
  ],
  triggers: [incidentWebhookTrigger, newOrUpdatedIncidentTrigger],
})
