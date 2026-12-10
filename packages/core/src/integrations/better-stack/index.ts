import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const UPTIME_V2_URL = 'https://uptime.betterstack.com/api/v2'
const UPTIME_V3_URL = 'https://uptime.betterstack.com/api/v3'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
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

async function betterStackRequest(token: string, version: 'v2' | 'v3', path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const baseUrl = version === 'v3' ? UPTIME_V3_URL : UPTIME_V2_URL
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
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
  if (!response.ok) throw new Error(`Better Stack API error (${response.status}): ${text || response.statusText}`)
  return text ? parsed : { success: true }
}

function monitorBody(props: JsonObject): JsonObject {
  return compact({
    url: props.url,
    pronounceable_name: props.pronounceableName,
    monitor_type: props.monitorType || 'status',
    check_frequency: props.checkFrequency,
    request_timeout: props.requestTimeout,
    expected_status_codes: props.expectedStatusCodes,
    required_keyword: props.requiredKeyword,
    verify_ssl: props.verifySsl,
    email: props.email,
    team_name: props.teamName,
    metadata: parseJsonObject(props.metadata, 'Metadata'),
  })
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Better Stack Uptime API access by listing monitors.',
  requireAuth: true,
  props: {},
  async run(context) {
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', '/monitors?per_page=1')
  },
})

const listMonitorsAction = createAction({
  name: 'list_monitors',
  displayName: 'List Monitors',
  description: 'List Better Stack uptime monitors.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 50.', required: false, defaultValue: 50 }),
    url: Property.ShortText({ displayName: 'URL Filter', required: false }),
    teamName: Property.ShortText({ displayName: 'Team Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', `/monitors${queryString({
      page: props.page,
      per_page: props.perPage ?? 50,
      url: props.url,
      team_name: props.teamName,
    })}`)
  },
})

const getMonitorAction = createAction({
  name: 'get_monitor',
  displayName: 'Get Monitor',
  description: 'Retrieve one Better Stack monitor.',
  requireAuth: true,
  props: {
    monitorId: Property.ShortText({ displayName: 'Monitor ID', required: true }),
  },
  async run(context) {
    const { monitorId } = context.propsValue as { monitorId: string }
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', `/monitors/${encodeURIComponent(monitorId)}`)
  },
})

const createMonitorAction = createAction({
  name: 'create_monitor',
  displayName: 'Create Monitor',
  description: 'Create a Better Stack uptime monitor.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    pronounceableName: Property.ShortText({ displayName: 'Name', required: false }),
    monitorType: Property.StaticDropdown({
      displayName: 'Monitor Type',
      required: false,
      defaultValue: 'status',
      options: {
        options: [
          { label: 'Status', value: 'status' },
          { label: 'Expected Status Code', value: 'expected_status_code' },
          { label: 'Keyword', value: 'keyword' },
          { label: 'Keyword Absence', value: 'keyword_absence' },
          { label: 'Ping', value: 'ping' },
          { label: 'TCP', value: 'tcp' },
          { label: 'UDP', value: 'udp' },
          { label: 'SMTP', value: 'smtp' },
          { label: 'POP', value: 'pop' },
          { label: 'IMAP', value: 'imap' },
        ],
      },
    }),
    checkFrequency: Property.Number({ displayName: 'Check Frequency Seconds', required: false, defaultValue: 180 }),
    requestTimeout: Property.Number({ displayName: 'Request Timeout Seconds', required: false }),
    expectedStatusCodes: Property.ShortText({ displayName: 'Expected Status Codes', description: 'For example 200,204.', required: false }),
    requiredKeyword: Property.ShortText({ displayName: 'Required Keyword', required: false }),
    verifySsl: Property.Checkbox({ displayName: 'Verify SSL', required: false }),
    email: Property.ShortText({ displayName: 'Alert Email', required: false }),
    teamName: Property.ShortText({ displayName: 'Team Name', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', '/monitors', 'POST', monitorBody(context.propsValue as JsonObject))
  },
})

const updateMonitorAction = createAction({
  name: 'update_monitor',
  displayName: 'Update Monitor',
  description: 'Update selected Better Stack monitor fields.',
  requireAuth: true,
  props: {
    monitorId: Property.ShortText({ displayName: 'Monitor ID', required: true }),
    pronounceableName: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.ShortText({ displayName: 'URL', required: false }),
    checkFrequency: Property.Number({ displayName: 'Check Frequency Seconds', required: false }),
    requestTimeout: Property.Number({ displayName: 'Request Timeout Seconds', required: false }),
    expectedStatusCodes: Property.ShortText({ displayName: 'Expected Status Codes', required: false }),
    requiredKeyword: Property.ShortText({ displayName: 'Required Keyword', required: false }),
    verifySsl: Property.Checkbox({ displayName: 'Verify SSL', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', `/monitors/${encodeURIComponent(String(props.monitorId))}`, 'PATCH', monitorBody(props))
  },
})

const deleteMonitorAction = createAction({
  name: 'delete_monitor',
  displayName: 'Delete Monitor',
  description: 'Delete a Better Stack uptime monitor by exact ID.',
  requireAuth: true,
  props: {
    monitorId: Property.ShortText({ displayName: 'Monitor ID', required: true }),
    confirmMonitorId: Property.ShortText({ displayName: 'Confirm Monitor ID', description: 'Must exactly match Monitor ID.', required: true }),
  },
  async run(context) {
    const { monitorId, confirmMonitorId } = context.propsValue as { monitorId: string; confirmMonitorId: string }
    if (confirmMonitorId !== monitorId) throw new Error('Confirm Monitor ID must exactly match Monitor ID.')
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v2', `/monitors/${encodeURIComponent(monitorId)}`, 'DELETE')
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List Better Stack incidents with v3 filters.',
  requireAuth: true,
  props: {
    teamName: Property.ShortText({ displayName: 'Team Name', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    monitorId: Property.Number({ displayName: 'Monitor ID', required: false }),
    heartbeatId: Property.Number({ displayName: 'Heartbeat ID', required: false }),
    resolved: Property.Checkbox({ displayName: 'Resolved', required: false }),
    acknowledged: Property.Checkbox({ displayName: 'Acknowledged', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 50.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents${queryString({
      team_name: props.teamName,
      from: props.from,
      to: props.to,
      monitor_id: props.monitorId,
      heartbeat_id: props.heartbeatId,
      resolved: props.resolved,
      acknowledged: props.acknowledged,
      page: props.page,
      per_page: props.perPage ?? 50,
    })}`)
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get a Better Stack incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents/${encodeURIComponent(incidentId)}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a Better Stack incident and alert the current on-call person.',
  requireAuth: true,
  props: {
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    requesterEmail: Property.ShortText({ displayName: 'Requester Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    teamName: Property.ShortText({ displayName: 'Team Name', required: false }),
    call: Property.Checkbox({ displayName: 'Call', required: false }),
    sms: Property.Checkbox({ displayName: 'SMS', required: false }),
    email: Property.Checkbox({ displayName: 'Email', required: false }),
    criticalAlert: Property.Checkbox({ displayName: 'Critical Alert', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', '/incidents', 'POST', compact({
      summary: props.summary,
      requester_email: props.requesterEmail,
      name: props.name,
      description: props.description,
      team_name: props.teamName,
      call: props.call,
      sms: props.sms,
      email: props.email,
      critical_alert: props.criticalAlert,
      metadata: parseJsonObject(props.metadata, 'Metadata'),
    }))
  },
})

function incidentLifecycleAction(name: string, displayName: string, pathSuffix: string, actorField: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} a Better Stack incident by exact ID.`,
    requireAuth: true,
    props: {
      incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
      actor: Property.ShortText({ displayName: 'Actor', description: 'User email or custom identifier.', required: false }),
    },
    async run(context) {
      const { incidentId, actor } = context.propsValue as { incidentId: string; actor?: string }
      return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents/${encodeURIComponent(incidentId)}/${pathSuffix}`, 'POST', compact({
        [actorField]: actor,
      }))
    },
  })
}

const acknowledgeIncidentAction = incidentLifecycleAction('acknowledge_incident', 'Acknowledge Incident', 'acknowledge', 'acknowledged_by')
const resolveIncidentAction = incidentLifecycleAction('resolve_incident', 'Resolve Incident', 'resolve', 'resolved_by')
const reopenIncidentAction = incidentLifecycleAction('reopen_incident', 'Reopen Incident', 'reopen', 'reopened_by')

const escalateIncidentAction = createAction({
  name: 'escalate_incident',
  displayName: 'Escalate Incident',
  description: 'Escalate a Better Stack incident to a user, team, schedule, policy, or organization.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    escalationType: Property.StaticDropdown({
      displayName: 'Escalation Type',
      required: true,
      options: { options: ['User', 'Team', 'Schedule', 'Policy', 'Organization'].map((value) => ({ label: value, value })) },
    }),
    userEmail: Property.ShortText({ displayName: 'User Email', required: false }),
    userId: Property.Number({ displayName: 'User ID', required: false }),
    teamName: Property.ShortText({ displayName: 'Team Name', required: false }),
    teamId: Property.Number({ displayName: 'Team ID', required: false }),
    scheduleId: Property.Number({ displayName: 'Schedule ID', required: false }),
    policyId: Property.Number({ displayName: 'Policy ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents/${encodeURIComponent(String(props.incidentId))}/escalate`, 'POST', compact({
      escalation_type: props.escalationType,
      user_email: props.userEmail,
      user_id: props.userId,
      team_name: props.teamName,
      team_id: props.teamId,
      schedule_id: props.scheduleId,
      policy_id: props.policyId,
    }))
  },
})

const listIncidentTimelineAction = createAction({
  name: 'list_incident_timeline',
  displayName: 'List Incident Timeline',
  description: 'List timeline events for a Better Stack incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents/${encodeURIComponent(incidentId)}/timeline`)
  },
})

const deleteIncidentAction = createAction({
  name: 'delete_incident',
  displayName: 'Delete Incident',
  description: 'Permanently delete a Better Stack incident by exact ID.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    confirmIncidentId: Property.ShortText({ displayName: 'Confirm Incident ID', description: 'Must exactly match Incident ID.', required: true }),
  },
  async run(context) {
    const { incidentId, confirmIncidentId } = context.propsValue as { incidentId: string; confirmIncidentId: string }
    if (confirmIncidentId !== incidentId) throw new Error('Confirm Incident ID must exactly match Incident ID.')
    return betterStackRequest(secretTextValue(context.auth, 'Better Stack API token'), 'v3', `/incidents/${encodeURIComponent(incidentId)}`, 'DELETE')
  },
})

const outgoingWebhookTrigger = createTrigger({
  name: 'outgoing_webhook',
  displayName: 'Outgoing Webhook',
  description: 'Receive Better Stack outgoing webhook payloads from a manually configured incident, monitor, or on-call contact webhook.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    data: {
      type: 'incident',
      id: '123',
      attributes: {
        name: 'API monitor',
        cause: 'Status 500',
        status: 'Started',
      },
    },
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const betterStack = createPiece({
  displayName: 'Better Stack',
  description: 'Uptime monitoring, incident management, on-call, and status workflows.',
  logoUrl: 'https://weavz.io/integrations/better-stack.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Better Stack Uptime API token.',
    required: true,
  }),
  actions: [
    validateConnectionAction,
    listMonitorsAction,
    getMonitorAction,
    createMonitorAction,
    updateMonitorAction,
    deleteMonitorAction,
    listIncidentsAction,
    getIncidentAction,
    createIncidentAction,
    acknowledgeIncidentAction,
    resolveIncidentAction,
    reopenIncidentAction,
    escalateIncidentAction,
    listIncidentTimelineAction,
    deleteIncidentAction,
  ],
  triggers: [outgoingWebhookTrigger],
})
