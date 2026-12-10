import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type IncidentIoAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>

type IncidentIoContext = {
  auth?: unknown
  propsValue: JsonObject
  payload?: unknown
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const BASE_URL = 'https://api.incident.io'

// Official incident.io docs checked 2026-06-19:
// https://docs.incident.io/api-reference/introduction
// https://api.incident.io/v1/openapiV3.json
// https://docs.incident.io/api-reference/incidents-v2/list
// https://docs.incident.io/api-reference/incidents-v2/create
// https://docs.incident.io/api-reference/incidents-v2/show
// https://docs.incident.io/api-reference/incidents-v2/edit
// https://docs.incident.io/api-reference/severities-v1/list
// https://docs.incident.io/api-reference/incident-statuses-v1/list
// https://docs.incident.io/api-reference/incident-types-v1/list
// https://docs.incident.io/api-reference/users-v2/list
// https://docs.incident.io/api-reference/incident-updates-v2/list
// https://docs.incident.io/api-reference/actions-v2/list
// https://docs.incident.io/api-reference/follow-ups-v2/list
// https://docs.incident.io/api-reference/webhooks
// API version anchor: public OpenAPI 3.0.3, spec info.version 1.0.0. Current incidents/actions/users/update endpoints are V2; severities/statuses/types are V1.

const authMarkdown = `
## incident.io API setup

Create an API key in incident.io from Settings -> API keys and paste it here.

Permissions are chosen when the key is created. Read actions need view access to incidents and organization configuration. Create/edit actions need the matching incident permissions. Private incident webhooks only include IDs unless the API key can fetch private resources.
`

export const incidentIoAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'incident.io API key. Sent as Authorization: Bearer <apiKey>.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await incidentIoRequest(getAuth(auth), '/v1/severities')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate incident.io API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): IncidentIoAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: IncidentIoAuth }).props
    : auth as IncidentIoAuth | undefined
  if (!value?.apiKey) throw new Error('incident.io API key is required.')
  return value
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      if (value.length) cleaned[key] = value
      continue
    }
    if (objectValue(value)) {
      const nested = cleanObject(value as JsonObject)
      if (Object.keys(nested).length) cleaned[key] = nested
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

function capNumber(value: unknown, defaultValue: number, max: number): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function addFilter(params: URLSearchParams, name: string, operator: unknown, value: unknown) {
  if (!hasValue(value)) return
  const op = hasValue(operator) ? String(operator) : 'one_of'
  params.append(`${name}[${op}]`, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function jsonArray(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.length ? value : undefined
}

function dropdownOptions(values: string[]) {
  return {
    options: values.map((value) => ({ label: value, value })),
  }
}

async function incidentIoRequest(
  auth: IncidentIoAuth,
  path: string,
  method = 'GET',
  body?: JsonObject,
): Promise<JsonObject> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${auth.apiKey}`,
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let parsed: JsonObject = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as JsonObject
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    const errors = Array.isArray(parsed.errors) ? parsed.errors : []
    const message = errors
      .map((error) => objectValue(error)?.message ?? objectValue(error)?.code)
      .filter(hasValue)
      .join('; ')
    throw new Error(`incident.io API error (${response.status}): ${message || text || response.statusText}`)
  }

  return parsed
}

function incidentListPath(props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'page_size', capNumber(props.pageSize, 25, 250))
  addParam(params, 'after', props.after)
  addParam(params, 'sort_by', props.sortBy)
  addParam(params, 'filter_mode', props.filterMode)
  addFilter(params, 'status', props.statusOperator, props.statusId)
  addFilter(params, 'status_category', 'one_of', props.statusCategory)
  addFilter(params, 'severity', props.severityOperator, props.severityId)
  addFilter(params, 'incident_type', props.incidentTypeOperator, props.incidentTypeId)
  addFilter(params, 'mode', 'one_of', props.mode)
  addFilter(params, 'created_at', 'gte', props.createdAtGte)
  addFilter(params, 'created_at', 'lte', props.createdAtLte)
  addFilter(params, 'created_at', 'date_range', props.createdAtDateRange)
  addFilter(params, 'updated_at', 'gte', props.updatedAtGte)
  addFilter(params, 'updated_at', 'lte', props.updatedAtLte)
  addFilter(params, 'updated_at', 'date_range', props.updatedAtDateRange)
  return `/v2/incidents${queryString(params)}`
}

const modeOptions = ['standard', 'retrospective', 'test', 'tutorial']
const incidentModeOptions = ['standard', 'retrospective', 'test', 'tutorial', 'stream']
const statusCategoryOptions = ['triage', 'declined', 'merged', 'canceled', 'live', 'learning', 'closed']
const filterModeOptions = ['all', 'any']
const filterOperatorOptions = ['one_of', 'not_in']
const severityOperatorOptions = ['one_of', 'not_in', 'gte', 'lte']

const incidentFilterProps = {
  pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 250.', required: false, defaultValue: 25 }),
  after: Property.ShortText({ displayName: 'After Cursor', description: 'Incident ID from the previous page metadata.', required: false }),
  sortBy: Property.StaticDropdown({
    displayName: 'Sort By',
    required: false,
    defaultValue: 'created_at_newest_first',
    options: dropdownOptions(['created_at_newest_first', 'created_at_oldest_first']),
  }),
  filterMode: Property.StaticDropdown({
    displayName: 'Filter Mode',
    description: 'Use all for AND logic, any for OR logic.',
    required: false,
    defaultValue: 'all',
    options: dropdownOptions(filterModeOptions),
  }),
  statusId: Property.ShortText({ displayName: 'Status ID', required: false }),
  statusOperator: Property.StaticDropdown({
    displayName: 'Status Operator',
    required: false,
    defaultValue: 'one_of',
    options: dropdownOptions(filterOperatorOptions),
  }),
  statusCategory: Property.StaticDropdown({
    displayName: 'Status Category',
    required: false,
    options: dropdownOptions(statusCategoryOptions),
  }),
  severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
  severityOperator: Property.StaticDropdown({
    displayName: 'Severity Operator',
    required: false,
    defaultValue: 'one_of',
    options: dropdownOptions(severityOperatorOptions),
  }),
  incidentTypeId: Property.ShortText({ displayName: 'Incident Type ID', required: false }),
  incidentTypeOperator: Property.StaticDropdown({
    displayName: 'Incident Type Operator',
    required: false,
    defaultValue: 'one_of',
    options: dropdownOptions(filterOperatorOptions),
  }),
  mode: Property.StaticDropdown({
    displayName: 'Incident Mode',
    required: false,
    options: dropdownOptions(incidentModeOptions),
  }),
  createdAtGte: Property.ShortText({ displayName: 'Created At On Or After', description: 'ISO 8601 date or date-time.', required: false }),
  createdAtLte: Property.ShortText({ displayName: 'Created At On Or Before', description: 'ISO 8601 date or date-time.', required: false }),
  createdAtDateRange: Property.ShortText({ displayName: 'Created At Date Range', description: 'Tilde-separated range, for example 2026-06-01~2026-06-07.', required: false }),
  updatedAtGte: Property.ShortText({ displayName: 'Updated At On Or After', description: 'ISO 8601 date or date-time.', required: false }),
  updatedAtLte: Property.ShortText({ displayName: 'Updated At On Or Before', description: 'ISO 8601 date or date-time.', required: false }),
  updatedAtDateRange: Property.ShortText({ displayName: 'Updated At Date Range', description: 'Tilde-separated range, for example 2026-06-01~2026-06-07.', required: false }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the incident.io API key by reading incident severity configuration.',
  requireAuth: true,
  props: {},
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), '/v1/severities')
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List incidents with current incident.io V2 filters and cursor pagination.',
  requireAuth: true,
  props: incidentFilterProps,
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), incidentListPath(context.propsValue as JsonObject))
  },
})

const searchIncidentsAction = createAction({
  name: 'search_incidents',
  displayName: 'Search Incidents',
  description: 'Find incidents by common operational filters such as status category, severity, type, mode, and date range.',
  requireAuth: true,
  props: incidentFilterProps,
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), incidentListPath(context.propsValue as JsonObject))
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get a single incident by full incident ID or numeric reference.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID Or Reference Number', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as unknown as { incidentId: string }
    return incidentIoRequest(getAuth(context.auth), `/v2/incidents/${encodeURIComponent(incidentId)}`)
  },
})

const listSeveritiesAction = createAction({
  name: 'list_severities',
  displayName: 'List Severities',
  description: 'List incident severity IDs for the organization.',
  requireAuth: true,
  props: {},
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), '/v1/severities')
  },
})

const listIncidentStatusesAction = createAction({
  name: 'list_incident_statuses',
  displayName: 'List Incident Statuses',
  description: 'List incident status IDs and categories for the organization.',
  requireAuth: true,
  props: {},
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), '/v1/incident_statuses')
  },
})

const listIncidentTypesAction = createAction({
  name: 'list_incident_types',
  displayName: 'List Incident Types',
  description: 'List incident type IDs for the organization.',
  requireAuth: true,
  props: {},
  async run(context) {
    return incidentIoRequest(getAuth(context.auth), '/v1/incident_types')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List incident.io users, optionally filtered by email or Slack user ID.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    slackUserId: Property.ShortText({ displayName: 'Slack User ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 1000 in this integration.', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { email?: string; slackUserId?: string; pageSize?: number; after?: string }
    const params = new URLSearchParams()
    addParam(params, 'email', props.email)
    addParam(params, 'slack_user_id', props.slackUserId)
    addParam(params, 'page_size', capNumber(props.pageSize, 50, 1000))
    addParam(params, 'after', props.after)
    return incidentIoRequest(getAuth(context.auth), `/v2/users${queryString(params)}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a new incident using incident.io Incidents V2. The API key must have create incident permission.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Unique string used by incident.io to de-duplicate create requests.', required: true }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: true,
      defaultValue: 'public',
      options: dropdownOptions(['public', 'private']),
    }),
    name: Property.ShortText({ displayName: 'Name', description: 'Short explanation of the incident.', required: false }),
    summary: Property.LongText({ displayName: 'Summary', description: 'Detailed description of the incident.', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'standard',
      options: dropdownOptions(modeOptions),
    }),
    severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
    incidentTypeId: Property.ShortText({ displayName: 'Incident Type ID', required: false }),
    incidentStatusId: Property.ShortText({ displayName: 'Incident Status ID', required: false }),
    slackTeamId: Property.ShortText({ displayName: 'Slack Team ID', required: false }),
    slackChannelNameOverride: Property.ShortText({ displayName: 'Slack Channel Name Override', required: false }),
    customFieldEntries: Property.Json({ displayName: 'Custom Field Entries', description: 'Array matching incident.io custom_field_entries.', required: false }),
    incidentRoleAssignments: Property.Json({ displayName: 'Incident Role Assignments', description: 'Array matching incident.io incident_role_assignments.', required: false }),
    incidentTimestampValues: Property.Json({ displayName: 'Incident Timestamp Values', description: 'Array matching incident.io incident_timestamp_values.', required: false }),
    retrospectiveIncidentOptions: Property.Json({ displayName: 'Retrospective Incident Options', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = cleanObject({
      idempotency_key: props.idempotencyKey,
      visibility: props.visibility,
      name: props.name,
      summary: props.summary,
      mode: props.mode,
      severity_id: props.severityId,
      incident_type_id: props.incidentTypeId,
      incident_status_id: props.incidentStatusId,
      slack_team_id: props.slackTeamId,
      slack_channel_name_override: props.slackChannelNameOverride,
      custom_field_entries: jsonArray(props.customFieldEntries),
      incident_role_assignments: jsonArray(props.incidentRoleAssignments),
      incident_timestamp_values: jsonArray(props.incidentTimestampValues),
      retrospective_incident_options: objectValue(props.retrospectiveIncidentOptions),
    })
    return incidentIoRequest(getAuth(context.auth), '/v2/incidents', 'POST', body)
  },
})

const editIncidentAction = createAction({
  name: 'edit_incident',
  displayName: 'Edit Incident',
  description: 'Edit selected properties of an existing incident. Omitted fields are ignored by incident.io.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID Or Reference Number', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    callUrl: Property.ShortText({ displayName: 'Call URL', required: false }),
    severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
    incidentTypeId: Property.ShortText({ displayName: 'Incident Type ID', required: false }),
    incidentStatusId: Property.ShortText({ displayName: 'Incident Status ID', required: false }),
    customFieldEntries: Property.Json({ displayName: 'Custom Field Entries', description: 'Array matching incident.io custom_field_entries.', required: false }),
    incidentRoleAssignments: Property.Json({ displayName: 'Incident Role Assignments', description: 'Array matching incident.io incident_role_assignments.', required: false }),
    incidentTimestampValues: Property.Json({ displayName: 'Incident Timestamp Values', description: 'Array matching incident.io incident_timestamp_values.', required: false }),
    notifyIncidentChannel: Property.Checkbox({ displayName: 'Notify Incident Channel', description: 'Request a notification in the incident channel.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const incident = cleanObject({
      name: props.name,
      summary: props.summary,
      call_url: props.callUrl,
      severity_id: props.severityId,
      incident_type_id: props.incidentTypeId,
      incident_status_id: props.incidentStatusId,
      custom_field_entries: jsonArray(props.customFieldEntries),
      incident_role_assignments: jsonArray(props.incidentRoleAssignments),
      incident_timestamp_values: jsonArray(props.incidentTimestampValues),
    })
    if (!Object.keys(incident).length) throw new Error('At least one incident field must be provided.')

    const body = cleanObject({
      incident,
      notify_incident_channel: props.notifyIncidentChannel === true,
    })
    return incidentIoRequest(getAuth(context.auth), `/v2/incidents/${encodeURIComponent(String(props.incidentId))}/actions/edit`, 'POST', body)
  },
})

const listIncidentUpdatesAction = createAction({
  name: 'list_incident_updates',
  displayName: 'List Incident Updates',
  description: 'List incident updates for the organization or a specific incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 250.', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { incidentId?: string; pageSize?: number; after?: string }
    const params = new URLSearchParams()
    addParam(params, 'incident_id', props.incidentId)
    addParam(params, 'page_size', capNumber(props.pageSize, 25, 250))
    addParam(params, 'after', props.after)
    return incidentIoRequest(getAuth(context.auth), `/v2/incident_updates${queryString(params)}`)
  },
})

const listActionsAction = createAction({
  name: 'list_actions',
  displayName: 'List Actions',
  description: 'List incident.io action items, optionally for a specific incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: false }),
    incidentMode: Property.StaticDropdown({
      displayName: 'Incident Mode',
      required: false,
      options: dropdownOptions(incidentModeOptions),
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { incidentId?: string; incidentMode?: string }
    const params = new URLSearchParams()
    addParam(params, 'incident_id', props.incidentId)
    addParam(params, 'incident_mode', props.incidentMode)
    return incidentIoRequest(getAuth(context.auth), `/v2/actions${queryString(params)}`)
  },
})

const getActionAction = createAction({
  name: 'get_action',
  displayName: 'Get Action',
  description: 'Get a single incident.io action item.',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', required: true }),
  },
  async run(context) {
    const { actionId } = context.propsValue as unknown as { actionId: string }
    return incidentIoRequest(getAuth(context.auth), `/v2/actions/${encodeURIComponent(actionId)}`)
  },
})

const listFollowUpsAction = createAction({
  name: 'list_follow_ups',
  displayName: 'List Follow-ups',
  description: 'List incident follow-ups, optionally filtered by incident, mode, or assignee team.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: false }),
    incidentMode: Property.StaticDropdown({
      displayName: 'Incident Mode',
      required: false,
      options: dropdownOptions(incidentModeOptions),
    }),
    assigneeTeamId: Property.ShortText({ displayName: 'Assignee Team ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { incidentId?: string; incidentMode?: string; assigneeTeamId?: string }
    const params = new URLSearchParams()
    addParam(params, 'incident_id', props.incidentId)
    addParam(params, 'incident_mode', props.incidentMode)
    addParam(params, 'assignee_team_id', props.assigneeTeamId)
    return incidentIoRequest(getAuth(context.auth), `/v2/follow_ups${queryString(params)}`)
  },
})

const getFollowUpAction = createAction({
  name: 'get_follow_up',
  displayName: 'Get Follow-up',
  description: 'Get a single incident follow-up.',
  requireAuth: true,
  props: {
    followUpId: Property.ShortText({ displayName: 'Follow-up ID', required: true }),
  },
  async run(context) {
    const { followUpId } = context.propsValue as unknown as { followUpId: string }
    return incidentIoRequest(getAuth(context.auth), `/v2/follow_ups/${encodeURIComponent(followUpId)}`)
  },
})

const webhookInstructions = `## Setup Instructions

1. In incident.io, open Settings -> Webhooks.
2. Create a webhook endpoint using the URL below.
3. Select the event types this trigger should receive.
4. Save the endpoint and send a test event if needed.

Webhook URL: \`{{webhookUrl}}\`

incident.io webhooks are powered by Svix and include webhook-id, webhook-timestamp, and webhook-signature headers. Svix signs the raw request body, but this trigger receives the parsed payload, so signature verification is not performed here.
`

function webhookBody(context: IncidentIoContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function webhookEventType(body: JsonObject): string {
  return String(body.event_type ?? body.eventType ?? body.type ?? '')
}

function webhookEventPayload(body: JsonObject): JsonObject {
  const eventType = webhookEventType(body)
  return objectValue(body[eventType]) ?? objectValue(body.data) ?? body
}

function webhookResourceId(body: JsonObject): string {
  const eventPayload = webhookEventPayload(body)
  const incident = objectValue(eventPayload.incident)
  const data = objectValue(body.data)
  return String(eventPayload.id ?? eventPayload.incident_id ?? incident?.id ?? data?.id ?? body.id ?? '')
}

function webhookDedupeKey(body: JsonObject): string {
  const eventType = webhookEventType(body) || 'incident_io.webhook'
  const resourceId = webhookResourceId(body) || JSON.stringify(body).slice(0, 120)
  return `${eventType}:${resourceId}`
}

function selectedEvents(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map((item) => String(item)).filter(Boolean)
  return values.length ? values : undefined
}

function filterWebhook(body: JsonObject, events?: string[], resourceId?: string): boolean {
  if (events?.length && !events.includes(webhookEventType(body))) return false
  if (resourceId && webhookResourceId(body) !== resourceId) return false
  return true
}

function webhookTrigger(name: string, displayName: string, description: string, events?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      instructions: Property.MarkDown({ value: webhookInstructions }),
      ...(events ? {} : {
        eventTypes: Property.Array({ displayName: 'Event Types', description: 'Optional exact event_type values to accept.', required: false }),
      }),
      resourceId: Property.ShortText({ displayName: 'Resource ID', description: 'Optional incident/action/follow-up ID filter.', required: false }),
    },
    sampleData: {
      event_type: events?.[0] ?? 'public_incident.incident_updated_v2',
      [events?.[0] ?? 'public_incident.incident_updated_v2']: {
        id: '01FDAG4SAP5TYPT98WGR2N7W91',
      },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const props = context.propsValue as unknown as { eventTypes?: unknown[]; resourceId?: string }
      const body = webhookBody(context as unknown as IncidentIoContext)
      const allowedEvents = events ?? selectedEvents(props.eventTypes)
      if (!filterWebhook(body, allowedEvents, props.resourceId)) return []
      return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
    },
  })
}

const incidentCreatedEvents = ['public_incident.incident_created_v2', 'private_incident.incident_created_v2']
const incidentUpdatedEvents = ['public_incident.incident_updated_v2', 'private_incident.incident_updated_v2']
const incidentStatusUpdatedEvents = ['public_incident.incident_status_updated_v2']

const webhookEventReceivedTrigger = webhookTrigger(
  'webhook_event_received',
  'Webhook Event Received',
  'Receive any incident.io webhook payload from a manually configured webhook endpoint.',
)

const incidentCreatedTrigger = webhookTrigger(
  'incident_created',
  'Incident Created',
  'Receive public or private incident created webhook events.',
  incidentCreatedEvents,
)

const incidentUpdatedTrigger = webhookTrigger(
  'incident_updated',
  'Incident Updated',
  'Receive public or private incident updated webhook events.',
  incidentUpdatedEvents,
)

const incidentStatusUpdatedTrigger = webhookTrigger(
  'incident_status_updated',
  'Incident Status Updated',
  'Receive public incident status updated webhook events.',
  incidentStatusUpdatedEvents,
)

export const incidentIo = createPiece({
  displayName: 'incident.io',
  description: 'Incident response, on-call, alerts, follow-ups, and status workflows.',
  logoUrl: 'https://weavz.io/integrations/incident-io.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth: incidentIoAuth,
  actions: [
    validateConnectionAction,
    listIncidentsAction,
    searchIncidentsAction,
    getIncidentAction,
    listSeveritiesAction,
    listIncidentStatusesAction,
    listIncidentTypesAction,
    listUsersAction,
    createIncidentAction,
    editIncidentAction,
    listIncidentUpdatesAction,
    listActionsAction,
    getActionAction,
    listFollowUpsAction,
    getFollowUpAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    incidentCreatedTrigger,
    incidentUpdatedTrigger,
    incidentStatusUpdatedTrigger,
  ],
})
