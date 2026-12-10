import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.pagerduty.com'

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

function addRepeatedParam(params: URLSearchParams, key: string, value: unknown) {
  if (!Array.isArray(value)) return
  for (const item of value) {
    if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
  }
}

function clampLimit(value: unknown, defaultValue = 25, max = 100): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function pagerdutyRequest(
  apiKey: string,
  path: string,
  method = 'GET',
  body?: JsonObject,
  fromEmail?: string,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Token token=${apiKey}`,
    Accept: 'application/vnd.pagerduty+json;version=2',
  }
  if (body) headers['Content-Type'] = 'application/json'
  if (fromEmail) headers.From = fromEmail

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
    throw new Error(`PagerDuty API error (${response.status}): ${text || response.statusText}`)
  }

  return parsed
}

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List incidents with optional status, service, team, and time filters.',
  requireAuth: true,
  props: {
    statuses: Property.Array({ displayName: 'Statuses', description: 'Values such as triggered, acknowledged, or resolved.', required: false }),
    serviceIds: Property.Array({ displayName: 'Service IDs', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO-8601 start time. PagerDuty defaults to the last month.', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'ISO-8601 end time.', required: false }),
    urgency: Property.StaticDropdown({
      displayName: 'Urgency',
      required: false,
      options: { options: [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addRepeatedParam(params, 'statuses[]', props.statuses)
    addRepeatedParam(params, 'service_ids[]', props.serviceIds)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addRepeatedParam(params, 'user_ids[]', props.userIds)
    addParam(params, 'since', props.since)
    addParam(params, 'until', props.until)
    addParam(params, 'urgencies[]', props.urgency)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/incidents${queryString(params)}`)
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get details for a specific incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID or Number', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/incidents/${encodeURIComponent(incidentId)}`)
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a PagerDuty incident on a service.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    fromEmail: Property.ShortText({ displayName: 'From Email', description: 'Email of the PagerDuty user making the change. Sent as the required From header.', required: true }),
    urgency: Property.StaticDropdown({
      displayName: 'Urgency',
      required: false,
      defaultValue: 'high',
      options: { options: [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }] },
    }),
    body: Property.LongText({ displayName: 'Details', required: false }),
    incidentKey: Property.ShortText({ displayName: 'Incident Key', description: 'Optional deduplication key.', required: false }),
  },
  async run(context) {
    const { title, serviceId, urgency, body, fromEmail, incidentKey } = context.propsValue as {
      title: string
      serviceId: string
      urgency?: string
      body?: string
      fromEmail: string
      incidentKey?: string
    }
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), '/incidents', 'POST', {
      incident: {
        type: 'incident',
        title,
        service: { id: serviceId, type: 'service_reference' },
        urgency: urgency ?? 'high',
        ...(incidentKey ? { incident_key: incidentKey } : {}),
        ...(body ? { body: { type: 'incident_body', details: body } } : {}),
      },
    }, fromEmail)
  },
})

function incidentStatusAction(status: 'acknowledged' | 'resolved') {
  return createAction({
    name: status === 'acknowledged' ? 'acknowledge_incident' : 'resolve_incident',
    displayName: status === 'acknowledged' ? 'Acknowledge Incident' : 'Resolve Incident',
    description: status === 'acknowledged' ? 'Explicitly acknowledge one incident.' : 'Explicitly resolve one incident.',
    requireAuth: true,
    props: {
      incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
      fromEmail: Property.ShortText({ displayName: 'From Email', description: 'Email of the PagerDuty user making the change. Sent as the required From header.', required: true }),
    },
    async run(context) {
      const { incidentId, fromEmail } = context.propsValue as { incidentId: string; fromEmail: string }
      return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), '/incidents', 'PUT', {
        incidents: [{ id: incidentId, type: 'incident_reference', status }],
      }, fromEmail)
    },
  })
}

const acknowledgeIncidentAction = incidentStatusAction('acknowledged')
const resolveIncidentAction = incidentStatusAction('resolved')

const listIncidentNotesAction = createAction({
  name: 'list_incident_notes',
  displayName: 'List Incident Notes',
  description: 'List notes on a PagerDuty incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { incidentId } = context.propsValue as { incidentId: string }
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/incidents/${encodeURIComponent(incidentId)}/notes`)
  },
})

const addIncidentNoteAction = createAction({
  name: 'add_incident_note',
  displayName: 'Add Incident Note',
  description: 'Add a note to a PagerDuty incident.',
  requireAuth: true,
  props: {
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    content: Property.LongText({ displayName: 'Note Content', required: true }),
    fromEmail: Property.ShortText({ displayName: 'From Email', description: 'Email of the PagerDuty user adding the note. Sent as the required From header.', required: true }),
  },
  async run(context) {
    const { incidentId, content, fromEmail } = context.propsValue as { incidentId: string; content: string; fromEmail: string }
    return pagerdutyRequest(
      secretTextValue(context.auth, 'PagerDuty API token'),
      `/incidents/${encodeURIComponent(incidentId)}/notes`,
      'POST',
      { note: { content } },
      fromEmail,
    )
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List PagerDuty services.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    include: Property.Array({ displayName: 'Include', description: 'Optional related resources such as integrations or teams.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addRepeatedParam(params, 'include[]', props.include)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/services${queryString(params)}`)
  },
})

const getServiceAction = createAction({
  name: 'get_service',
  displayName: 'Get Service',
  description: 'Get a PagerDuty service by ID.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    include: Property.Array({ displayName: 'Include', required: false }),
  },
  async run(context) {
    const { serviceId, include } = context.propsValue as { serviceId: string; include?: string[] }
    const params = new URLSearchParams()
    addRepeatedParam(params, 'include[]', include)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/services/${encodeURIComponent(serviceId)}${queryString(params)}`)
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List PagerDuty users.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    include: Property.Array({ displayName: 'Include', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addRepeatedParam(params, 'include[]', props.include)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/users${queryString(params)}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a PagerDuty user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    include: Property.Array({ displayName: 'Include', required: false }),
  },
  async run(context) {
    const { userId, include } = context.propsValue as { userId: string; include?: string[] }
    const params = new URLSearchParams()
    addRepeatedParam(params, 'include[]', include)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/users/${encodeURIComponent(userId)}${queryString(params)}`)
  },
})

const listOnCallsAction = createAction({
  name: 'list_on_calls',
  displayName: 'List On-Calls',
  description: 'List current or historical on-call entries.',
  requireAuth: true,
  props: {
    scheduleIds: Property.Array({ displayName: 'Schedule IDs', required: false }),
    escalationPolicyIds: Property.Array({ displayName: 'Escalation Policy IDs', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO-8601 start time.', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'ISO-8601 end time.', required: false }),
    earliest: Property.Checkbox({ displayName: 'Earliest Only', description: 'Return only the earliest on-call entry for each escalation policy.', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addRepeatedParam(params, 'schedule_ids[]', props.scheduleIds)
    addRepeatedParam(params, 'escalation_policy_ids[]', props.escalationPolicyIds)
    addRepeatedParam(params, 'user_ids[]', props.userIds)
    addParam(params, 'since', props.since)
    addParam(params, 'until', props.until)
    addParam(params, 'earliest', props.earliest ? 'true' : undefined)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/oncalls${queryString(params)}`)
  },
})

const listEscalationPoliciesAction = createAction({
  name: 'list_escalation_policies',
  displayName: 'List Escalation Policies',
  description: 'List PagerDuty escalation policies.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    include: Property.Array({ displayName: 'Include', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addRepeatedParam(params, 'user_ids[]', props.userIds)
    addRepeatedParam(params, 'include[]', props.include)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/escalation_policies${queryString(params)}`)
  },
})

const getEscalationPolicyAction = createAction({
  name: 'get_escalation_policy',
  displayName: 'Get Escalation Policy',
  description: 'Get a PagerDuty escalation policy by ID.',
  requireAuth: true,
  props: {
    escalationPolicyId: Property.ShortText({ displayName: 'Escalation Policy ID', required: true }),
    include: Property.Array({ displayName: 'Include', required: false }),
  },
  async run(context) {
    const { escalationPolicyId, include } = context.propsValue as { escalationPolicyId: string; include?: string[] }
    const params = new URLSearchParams()
    addRepeatedParam(params, 'include[]', include)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/escalation_policies/${encodeURIComponent(escalationPolicyId)}${queryString(params)}`)
  },
})

const listSchedulesAction = createAction({
  name: 'list_schedules',
  displayName: 'List Schedules',
  description: 'List PagerDuty schedules with optional query, team, and user filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    include: Property.Array({ displayName: 'Include', description: 'Optional related resources such as schedule_layers.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addRepeatedParam(params, 'user_ids[]', props.userIds)
    addRepeatedParam(params, 'include[]', props.include)
    addParam(params, 'limit', clampLimit(props.limit))
    addParam(params, 'offset', props.offset ?? 0)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/schedules${queryString(params)}`)
  },
})

const getScheduleAction = createAction({
  name: 'get_schedule',
  displayName: 'Get Schedule',
  description: 'Get a PagerDuty schedule by ID, optionally scoped to a time window.',
  requireAuth: true,
  props: {
    scheduleId: Property.ShortText({ displayName: 'Schedule ID', required: true }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO-8601 start time.', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'ISO-8601 end time.', required: false }),
    include: Property.Array({ displayName: 'Include', description: 'Optional related resources such as schedule_layers.', required: false }),
  },
  async run(context) {
    const { scheduleId, since, until, include } = context.propsValue as { scheduleId: string; since?: string; until?: string; include?: string[] }
    const params = new URLSearchParams()
    addParam(params, 'since', since)
    addParam(params, 'until', until)
    addRepeatedParam(params, 'include[]', include)
    return pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/schedules/${encodeURIComponent(scheduleId)}${queryString(params)}`)
  },
})

const newOrUpdatedIncidentTrigger = createTrigger({
  name: 'new_or_updated_incident',
  displayName: 'New or Updated Incident',
  description: 'Poll PagerDuty for incidents updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    statuses: Property.Array({ displayName: 'Statuses', description: 'Values such as triggered, acknowledged, or resolved.', required: false }),
    serviceIds: Property.Array({ displayName: 'Service IDs', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    urgency: Property.StaticDropdown({
      displayName: 'Urgency',
      required: false,
      options: { options: [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }] },
    }),
  },
  sampleData: {
    id: 'PINCIDENT',
    incident_number: 123,
    title: 'Checkout outage',
    status: 'triggered',
    updated_at: '2026-06-21T12:00:00Z',
    _dedupe_key: 'PINCIDENT:2026-06-21T12:00:00Z',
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
    const params = new URLSearchParams()
    addRepeatedParam(params, 'statuses[]', props.statuses)
    addRepeatedParam(params, 'service_ids[]', props.serviceIds)
    addRepeatedParam(params, 'team_ids[]', props.teamIds)
    addParam(params, 'urgencies[]', props.urgency)
    addParam(params, 'since', lastPoll)
    addParam(params, 'until', now)
    addParam(params, 'sort_by', 'updated_at:desc')
    addParam(params, 'limit', 100)
    const result = await pagerdutyRequest(secretTextValue(context.auth, 'PagerDuty API token'), `/incidents${queryString(params)}`) as JsonObject
    await context.store.put('lastPoll', now)
    const incidents = Array.isArray(result.incidents) ? result.incidents as JsonObject[] : []
    return incidents.map((incident) => ({ ...incident, _dedupe_key: `${incident.id ?? incident.incident_number ?? 'incident'}:${incident.updated_at ?? now}` }))
  },
})

export const pagerduty = createPiece({
  displayName: 'PagerDuty',
  description: 'Incident response, service ownership, and on-call scheduling platform',
  logoUrl: 'https://weavz.io/integrations/pagerduty.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'REST API Token',
    description: 'PagerDuty REST API key. Write actions also require a From Email action input.',
    required: true,
  }),
  actions: [
    listIncidentsAction,
    getIncidentAction,
    createIncidentAction,
    acknowledgeIncidentAction,
    resolveIncidentAction,
    listIncidentNotesAction,
    addIncidentNoteAction,
    listServicesAction,
    getServiceAction,
    listUsersAction,
    getUserAction,
    listOnCallsAction,
    listEscalationPoliciesAction,
    getEscalationPolicyAction,
    listSchedulesAction,
    getScheduleAction,
  ],
  triggers: [newOrUpdatedIncidentTrigger],
})
