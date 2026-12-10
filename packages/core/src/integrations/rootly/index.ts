import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.rootly.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function addFilter(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(`filter[${key}]`, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function capNumber(value: unknown, defaultValue: number, max: number): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function jsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (!Array.isArray(value)) throw new Error(`${fieldName} must be a JSON array.`)
  return value
}

function cleanAttributes(values: JsonObject): JsonObject {
  const attrs: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && !value.length) continue
    attrs[key] = value
  }
  return attrs
}

function jsonApiBody(type: string, attributes: JsonObject): JsonObject {
  return { data: { type, attributes: cleanAttributes(attributes) } }
}

async function rootlyRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject): Promise<JsonObject> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.api+json',
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/vnd.api+json',
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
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
    throw new Error(`Rootly API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function incidentListPath(props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'page[number]', props.pageNumber)
  addParam(params, 'page[size]', capNumber(props.pageSize, 25, 100))
  addParam(params, 'page[after]', props.afterCursor)
  addFilter(params, 'search', props.search)
  addFilter(params, 'kind', props.kind)
  addFilter(params, 'status', props.status)
  addFilter(params, 'private', props.privateIncident)
  addFilter(params, 'severity_id', props.severityId)
  addFilter(params, 'service_ids', props.serviceIds)
  addFilter(params, 'environment_ids', props.environmentIds)
  addFilter(params, 'team_ids', props.teamIds)
  addFilter(params, 'created_at_gte', props.createdAtGte)
  addFilter(params, 'created_at_lte', props.createdAtLte)
  addFilter(params, 'updated_at_gte', props.updatedAtGte)
  addFilter(params, 'updated_at_lte', props.updatedAtLte)
  return `/v1/incidents${queryString(params)}`
}

const kindOptions = ['normal', 'test', 'example', 'scheduled', 'backfilled', 'normal_sub', 'test_sub', 'example_sub', 'scheduled_sub']
const statusOptions = ['started', 'mitigated', 'resolved', 'cancelled', 'triaged']

function dropdown(values: string[]) {
  return { options: values.map((value) => ({ label: value, value })) }
}

const incidentFilters = {
  search: Property.ShortText({ displayName: 'Search', required: false }),
  kind: Property.StaticDropdown({ displayName: 'Kind', required: false, options: dropdown(kindOptions) }),
  status: Property.StaticDropdown({ displayName: 'Status', required: false, options: dropdown(statusOptions) }),
  privateIncident: Property.Checkbox({ displayName: 'Private Incident', required: false }),
  severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
  serviceIds: Property.ShortText({ displayName: 'Service IDs Filter', description: 'Comma-separated Rootly service IDs.', required: false }),
  environmentIds: Property.ShortText({ displayName: 'Environment IDs Filter', description: 'Comma-separated Rootly environment IDs.', required: false }),
  teamIds: Property.ShortText({ displayName: 'Team IDs Filter', description: 'Comma-separated Rootly group/team IDs.', required: false }),
  createdAtGte: Property.ShortText({ displayName: 'Created At On Or After', description: 'ISO 8601 timestamp.', required: false }),
  createdAtLte: Property.ShortText({ displayName: 'Created At On Or Before', description: 'ISO 8601 timestamp.', required: false }),
  updatedAtGte: Property.ShortText({ displayName: 'Updated At On Or After', description: 'ISO 8601 timestamp.', required: false }),
  updatedAtLte: Property.ShortText({ displayName: 'Updated At On Or Before', description: 'ISO 8601 timestamp.', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
  pageNumber: Property.Number({ displayName: 'Page Number', required: false }),
  afterCursor: Property.ShortText({ displayName: 'After Cursor', description: 'Cursor from response meta.next_cursor.', required: false }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Rootly API key by listing severities.',
  requireAuth: true,
  props: {},
  async run(context) {
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), '/v1/severities?page[size]=1')
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List Rootly incidents with JSON:API filters and pagination.',
  requireAuth: true,
  props: incidentFilters,
  async run(context) {
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), incidentListPath(context.propsValue as JsonObject))
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Retrieve a Rootly incident by ID.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/incidents/${encodeURIComponent(incidentId)}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a Rootly incident. Relationship IDs should be Rootly IDs from list helper actions.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    kind: Property.StaticDropdown({ displayName: 'Kind', required: false, defaultValue: 'normal', options: dropdown(kindOptions) }),
    privateIncident: Property.Checkbox({ displayName: 'Private Incident', description: 'Rootly private incidents cannot be made public later.', required: false, defaultValue: false }),
    severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
    publicTitle: Property.ShortText({ displayName: 'Public Title', required: false }),
    userId: Property.ShortText({ displayName: 'Creator User ID', required: false }),
    serviceIds: Property.Json({ displayName: 'Service IDs', description: 'JSON array of Rootly service IDs.', required: false }),
    environmentIds: Property.Json({ displayName: 'Environment IDs', description: 'JSON array of Rootly environment IDs.', required: false }),
    incidentTypeIds: Property.Json({ displayName: 'Incident Type IDs', description: 'JSON array of Rootly incident type IDs.', required: false }),
    groupIds: Property.Json({ displayName: 'Team IDs', description: 'JSON array of Rootly group/team IDs.', required: false }),
    alertIds: Property.Json({ displayName: 'Alert IDs', description: 'JSON array of Rootly alert IDs to attach.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), '/v1/incidents', 'POST', jsonApiBody('incidents', {
      title: props.title,
      summary: props.summary,
      kind: props.kind || 'normal',
      private: props.privateIncident === true,
      severity_id: props.severityId,
      public_title: props.publicTitle,
      user_id: props.userId,
      service_ids: jsonArray(props.serviceIds, 'Service IDs'),
      environment_ids: jsonArray(props.environmentIds, 'Environment IDs'),
      incident_type_ids: jsonArray(props.incidentTypeIds, 'Incident Type IDs'),
      group_ids: jsonArray(props.groupIds, 'Team IDs'),
      alert_ids: jsonArray(props.alertIds, 'Alert IDs'),
    }))
  },
})

const updateIncidentAction = createAction({
  name: 'update_incident',
  displayName: 'Update Incident',
  description: 'Update selected Rootly incident fields.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    severityId: Property.ShortText({ displayName: 'Severity ID', required: false }),
    serviceIds: Property.Json({ displayName: 'Service IDs', description: 'JSON array replacing attached service IDs when supplied.', required: false }),
    environmentIds: Property.Json({ displayName: 'Environment IDs', description: 'JSON array replacing attached environment IDs when supplied.', required: false }),
    groupIds: Property.Json({ displayName: 'Team IDs', description: 'JSON array replacing attached team IDs when supplied.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const incidentId = String(props.incidentId)
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/incidents/${encodeURIComponent(incidentId)}`, 'PUT', jsonApiBody('incidents', {
      title: props.title,
      summary: props.summary,
      severity_id: props.severityId,
      service_ids: jsonArray(props.serviceIds, 'Service IDs'),
      environment_ids: jsonArray(props.environmentIds, 'Environment IDs'),
      group_ids: jsonArray(props.groupIds, 'Team IDs'),
    }))
  },
})

function lifecycleAction(name: string, displayName: string, pathSuffix: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in Rootly by exact incident ID. Requires exact incident ID confirmation.`,
    requireAuth: true,
    props: {
      incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
      confirmIncidentId: Property.ShortText({ displayName: 'Confirm Incident ID', description: 'Must exactly match Incident ID.', required: true }),
    },
    async run(context) {
      const { incidentId, confirmIncidentId } = context.propsValue as { incidentId: string; confirmIncidentId: string }
      if (confirmIncidentId !== incidentId) throw new Error('Confirm Incident ID must exactly match Incident ID.')
      return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/incidents/${encodeURIComponent(incidentId)}/${pathSuffix}`, 'PUT')
    },
  })
}

const mitigateIncidentAction = lifecycleAction('mitigate_incident', 'Mitigate Incident', 'mitigate')
const resolveIncidentAction = lifecycleAction('resolve_incident', 'Resolve Incident', 'resolve')
const cancelIncidentAction = lifecycleAction('cancel_incident', 'Cancel Incident', 'cancel')

const listIncidentEventsAction = createAction({
  name: 'list_incident_events',
  displayName: 'List Incident Events',
  description: 'List timeline events for a Rootly incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page[size]', capNumber(props.pageSize, 25, 100))
    addParam(params, 'page[number]', props.pageNumber)
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/incidents/${encodeURIComponent(String(props.incidentId))}/events${queryString(params)}`)
  },
})

const createIncidentEventAction = createAction({
  name: 'create_incident_event',
  displayName: 'Create Incident Event',
  description: 'Add a timeline event to a Rootly incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    event: Property.LongText({ displayName: 'Event', description: 'Summary/body for the incident event.', required: true }),
  },
  async run(context) {
    const { incidentId, event } = context.propsValue as { incidentId: string; event: string }
    return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/incidents/${encodeURIComponent(incidentId)}/events`, 'POST', jsonApiBody('incident_events', {
      event,
    }))
  },
})

function listResourceAction(name: string, displayName: string, resource: string) {
  return createAction({
    name,
    displayName,
    description: `List Rootly ${displayName.toLowerCase()}.`,
    requireAuth: true,
    props: {
      search: Property.ShortText({ displayName: 'Search', required: false }),
      pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
      pageNumber: Property.Number({ displayName: 'Page Number', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const params = new URLSearchParams()
      addFilter(params, 'search', props.search)
      addParam(params, 'page[size]', capNumber(props.pageSize, 25, 100))
      addParam(params, 'page[number]', props.pageNumber)
      return rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), `/v1/${resource}${queryString(params)}`)
    },
  })
}

const listServicesAction = listResourceAction('list_services', 'Services', 'services')
const listSeveritiesAction = listResourceAction('list_severities', 'Severities', 'severities')
const listUsersAction = listResourceAction('list_users', 'Users', 'users')
const listTeamsAction = listResourceAction('list_teams', 'Teams', 'groups')

const newOrUpdatedIncidentTrigger = createTrigger({
  name: 'new_or_updated_incident',
  displayName: 'New or Updated Incident',
  description: 'Poll Rootly for incidents updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: dropdown(statusOptions) }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  sampleData: {
    id: '01J00000000000000000000000',
    type: 'incidents',
    attributes: { title: 'Checkout outage', status: 'started', updated_at: '2026-06-21T12:00:00Z' },
    _dedupe_key: '01J00000000000000000000000:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const now = new Date().toISOString()
    const props = context.propsValue as JsonObject
    const result = await rootlyRequest(secretTextValue(context.auth, 'Rootly API key'), incidentListPath({
      status: props.status,
      updatedAtGte: lastPoll,
      pageSize: props.pageSize,
    }))
    await context.store.put('lastPoll', now)
    const data = Array.isArray(result.data) ? result.data as JsonObject[] : []
    return data.map((incident) => {
      const attrs = (incident.attributes && typeof incident.attributes === 'object' ? incident.attributes : {}) as JsonObject
      return { ...incident, _dedupe_key: `${incident.id ?? 'incident'}:${attrs.updated_at ?? attrs.updatedAt ?? now}` }
    })
  },
})

export const rootly = createPiece({
  displayName: 'Rootly',
  description: 'Incident management, on-call, alerts, and retrospectives',
  logoUrl: 'https://weavz.io/integrations/rootly.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Rootly API key. Sent as Authorization: Bearer <token>.',
    required: true,
  }),
  actions: [
    validateConnectionAction,
    listIncidentsAction,
    getIncidentAction,
    createIncidentAction,
    updateIncidentAction,
    mitigateIncidentAction,
    resolveIncidentAction,
    cancelIncidentAction,
    listIncidentEventsAction,
    createIncidentEventAction,
    listServicesAction,
    listSeveritiesAction,
    listUsersAction,
    listTeamsAction,
  ],
  triggers: [newOrUpdatedIncidentTrigger],
})
