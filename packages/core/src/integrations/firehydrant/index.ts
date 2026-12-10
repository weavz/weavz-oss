import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.firehydrant.io'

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

function capNumber(value: unknown, defaultValue: number, max: number): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function jsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${fieldName} must be a JSON object.`)
  return value as JsonObject
}

function jsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (!Array.isArray(value)) throw new Error(`${fieldName} must be a JSON array.`)
  return value
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && !value.length) continue
    cleaned[key] = value
  }
  return cleaned
}

async function firehydrantRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject): Promise<JsonObject> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  }
  if (body) headers['Content-Type'] = 'application/json'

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
    throw new Error(`FireHydrant API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function incidentListPath(props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'page', props.page)
  addParam(params, 'per_page', capNumber(props.perPage, 25, 200))
  addParam(params, 'query', props.query)
  addParam(params, 'statuses', props.statuses)
  addParam(params, 'milestones', props.milestones)
  addParam(params, 'severity', props.severity)
  addParam(params, 'priority', props.priority)
  addParam(params, 'tag', props.tag)
  addParam(params, 'created_after', props.createdAfter)
  addParam(params, 'updated_after', props.updatedAfter)
  return `/v1/incidents${queryString(params)}`
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the FireHydrant bot token by listing incidents.',
  requireAuth: true,
  props: {},
  async run(context) {
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), '/v1/incidents?per_page=1')
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List FireHydrant incidents with pagination and common operational filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated status or milestone filter accepted by FireHydrant.', required: false }),
    milestones: Property.ShortText({ displayName: 'Milestones', description: 'Comma-separated milestone slugs.', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 timestamp.', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 timestamp.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), incidentListPath(context.propsValue as JsonObject))
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Retrieve one FireHydrant incident by ID.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `/v1/incidents/${encodeURIComponent(incidentId)}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a FireHydrant incident with narrow, documented fields.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    customerImpactSummary: Property.LongText({ displayName: 'Customer Impact Summary', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', required: false }),
    severityConditionId: Property.ShortText({ displayName: 'Severity Condition ID', required: false }),
    severityImpactId: Property.ShortText({ displayName: 'Severity Impact ID', required: false }),
    restricted: Property.Checkbox({ displayName: 'Restricted', description: 'Create a restricted incident if supported by the account.', required: false, defaultValue: false }),
    tagList: Property.Json({ displayName: 'Tag List', description: 'JSON array of incident tags.', required: false }),
    teamIds: Property.Json({ displayName: 'Team IDs', description: 'JSON array of team IDs to assign.', required: false }),
    runbookIds: Property.Json({ displayName: 'Runbook IDs', description: 'JSON array of runbook IDs to attach.', required: false }),
    alertIds: Property.Json({ displayName: 'Alert IDs', description: 'JSON array of alert IDs to associate.', required: false }),
    labels: Property.Json({ displayName: 'Labels', description: 'JSON object of key/value labels.', required: false }),
    impacts: Property.Json({ displayName: 'Impacts', description: 'JSON array of impacted infrastructure objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), '/v1/incidents', 'POST', cleanObject({
      name: props.name,
      summary: props.summary,
      description: props.description,
      customer_impact_summary: props.customerImpactSummary,
      priority: props.priority,
      severity: props.severity,
      severity_condition_id: props.severityConditionId,
      severity_impact_id: props.severityImpactId,
      restricted: props.restricted === true,
      tag_list: jsonArray(props.tagList, 'Tag List'),
      team_ids: jsonArray(props.teamIds, 'Team IDs'),
      runbook_ids: jsonArray(props.runbookIds, 'Runbook IDs'),
      alert_ids: jsonArray(props.alertIds, 'Alert IDs'),
      labels: jsonObject(props.labels, 'Labels'),
      impacts: jsonArray(props.impacts, 'Impacts'),
    }))
  },
})

const updateIncidentAction = createAction({
  name: 'update_incident',
  displayName: 'Update Incident',
  description: 'Update selected FireHydrant incident fields.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    customerImpactSummary: Property.LongText({ displayName: 'Customer Impact Summary', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', required: false }),
    tagList: Property.Json({ displayName: 'Tag List', description: 'JSON array replacing incident tags when supplied.', required: false }),
    labels: Property.Json({ displayName: 'Labels', description: 'JSON object replacing labels when supplied.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const incidentId = String(props.incidentId)
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `/v1/incidents/${encodeURIComponent(incidentId)}`, 'PATCH', cleanObject({
      name: props.name,
      summary: props.summary,
      description: props.description,
      customer_impact_summary: props.customerImpactSummary,
      priority: props.priority,
      severity: props.severity,
      tag_list: jsonArray(props.tagList, 'Tag List'),
      labels: jsonObject(props.labels, 'Labels'),
    }))
  },
})

function incidentPostAction(name: string, displayName: string, path: string, method = 'PUT') {
  return createAction({
    name,
    displayName,
    description: `${displayName} in FireHydrant by exact incident ID. Requires exact incident ID confirmation.`,
    requireAuth: true,
    props: {
      incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
      confirmIncidentId: Property.ShortText({ displayName: 'Confirm Incident ID', description: 'Must exactly match Incident ID.', required: true }),
    },
    async run(context) {
      const { incidentId, confirmIncidentId } = context.propsValue as { incidentId: string; confirmIncidentId: string }
      if (confirmIncidentId !== incidentId) throw new Error('Confirm Incident ID must exactly match Incident ID.')
      return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `/v1/incidents/${encodeURIComponent(incidentId)}/${path}`, method)
    },
  })
}

const resolveIncidentAction = incidentPostAction('resolve_incident', 'Resolve Incident', 'resolve')
const closeIncidentAction = incidentPostAction('close_incident', 'Close Incident', 'close')

const addIncidentNoteAction = createAction({
  name: 'add_incident_note',
  displayName: 'Add Incident Note',
  description: 'Add a note to a FireHydrant incident timeline.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    body: Property.LongText({ displayName: 'Note Body', required: true }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      defaultValue: 'private',
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
  },
  async run(context) {
    const { incidentId, body, visibility } = context.propsValue as { incidentId: string; body: string; visibility?: string }
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `/v1/incidents/${encodeURIComponent(incidentId)}/notes`, 'POST', cleanObject({ body, visibility }))
  },
})

const listIncidentEventsAction = createAction({
  name: 'list_incident_events',
  displayName: 'List Incident Events',
  description: 'List FireHydrant timeline events for an incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    type: Property.ShortText({ displayName: 'Event Type', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'type', props.type)
    addParam(params, 'page', props.page)
    addParam(params, 'per_page', capNumber(props.perPage, 25, 200))
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `/v1/incidents/${encodeURIComponent(String(props.incidentId))}/events${queryString(params)}`)
  },
})

function listResourceAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `List FireHydrant ${displayName.toLowerCase()}.`,
    requireAuth: true,
    props: {
      query: Property.ShortText({ displayName: 'Query', required: false }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 25 }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const params = new URLSearchParams()
      addParam(params, 'query', props.query)
      addParam(params, 'page', props.page)
      addParam(params, 'per_page', capNumber(props.perPage, 25, 200))
      return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), `${path}${queryString(params)}`)
    },
  })
}

const listServicesAction = listResourceAction('list_services', 'Services', '/v1/services')
const listIncidentTypesAction = listResourceAction('list_incident_types', 'Incident Types', '/v1/incident_types')
const listIncidentRolesAction = listResourceAction('list_incident_roles', 'Incident Roles', '/v1/incident_roles')
const listTeamsAction = listResourceAction('list_teams', 'Teams', '/v1/teams')

const listSeverityMatrixAction = createAction({
  name: 'list_severity_matrix',
  displayName: 'List Severity Matrix',
  description: 'Retrieve FireHydrant severity matrix, impacts, conditions, and severities.',
  requireAuth: true,
  props: {},
  async run(context) {
    return firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), '/v1/severity_matrix')
  },
})

const newOrUpdatedIncidentTrigger = createTrigger({
  name: 'new_or_updated_incident',
  displayName: 'New or Updated Incident',
  description: 'Poll FireHydrant for incidents updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 50 }),
  },
  sampleData: {
    id: 'f8125cf4-b3a7-4f88-b5ab-57a60b9ed89b',
    name: 'Checkout outage',
    updated_at: '2026-06-21T12:00:00Z',
    _dedupe_key: 'f8125cf4-b3a7-4f88-b5ab-57a60b9ed89b:2026-06-21T12:00:00Z',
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
    const result = await firehydrantRequest(secretTextValue(context.auth, 'FireHydrant bot token'), incidentListPath({
      query: props.query,
      updatedAfter: lastPoll,
      perPage: props.perPage,
    }))
    await context.store.put('lastPoll', now)
    const data = Array.isArray(result.data) ? result.data as JsonObject[] : []
    return data.map((incident) => ({ ...incident, _dedupe_key: `${incident.id ?? 'incident'}:${incident.updated_at ?? now}` }))
  },
})

export const firehydrant = createPiece({
  displayName: 'FireHydrant',
  description: 'Incident response, service catalog, runbooks, and retrospectives',
  logoUrl: 'https://weavz.io/integrations/firehydrant.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Bot Token',
    description: 'FireHydrant bot token. Sent as Authorization: Bearer <token>.',
    required: true,
  }),
  actions: [
    validateConnectionAction,
    listIncidentsAction,
    getIncidentAction,
    createIncidentAction,
    updateIncidentAction,
    resolveIncidentAction,
    closeIncidentAction,
    addIncidentNoteAction,
    listIncidentEventsAction,
    listServicesAction,
    listIncidentTypesAction,
    listIncidentRolesAction,
    listTeamsAction,
    listSeverityMatrixAction,
  ],
  triggers: [newOrUpdatedIncidentTrigger],
})
