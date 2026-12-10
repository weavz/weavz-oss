import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.statuspage.io/v1'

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

async function statuspageRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `OAuth ${apiKey}`,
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
    throw new Error(`Statuspage API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function pageIdProp(required = true) {
  return Property.ShortText({ displayName: 'Page ID', description: 'Statuspage page identifier from the Manage API page.', required })
}

const componentStatusOptions = ['operational', 'degraded_performance', 'partial_outage', 'major_outage', 'under_maintenance']
const incidentStatusOptions = ['investigating', 'identified', 'monitoring', 'resolved', 'scheduled', 'in_progress', 'verifying', 'completed']
const impactOptions = ['none', 'minor', 'major', 'critical', 'maintenance']

function dropdown(values: string[]) {
  return { options: values.map((value) => ({ label: value, value })) }
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Statuspage API key by listing pages.',
  requireAuth: true,
  props: {},
  async run(context) {
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), '/pages')
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List Statuspage pages available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), '/pages')
  },
})

const getPageAction = createAction({
  name: 'get_page',
  displayName: 'Get Page',
  description: 'Get a Statuspage page profile.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
  },
  async run(context) {
    const { pageId } = context.propsValue as { pageId: string }
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(pageId)}`)
  },
})

const listComponentsAction = createAction({
  name: 'list_components',
  displayName: 'List Components',
  description: 'List components for a Statuspage page.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
  },
  async run(context) {
    const { pageId } = context.propsValue as { pageId: string }
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(pageId)}/components`)
  },
})

const getComponentAction = createAction({
  name: 'get_component',
  displayName: 'Get Component',
  description: 'Get a Statuspage component by ID.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    componentId: Property.ShortText({ displayName: 'Component ID', required: true }),
  },
  async run(context) {
    const { pageId, componentId } = context.propsValue as { pageId: string; componentId: string }
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(pageId)}/components/${encodeURIComponent(componentId)}`)
  },
})

const createComponentAction = createAction({
  name: 'create_component',
  displayName: 'Create Component',
  description: 'Create a Statuspage component.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, defaultValue: 'operational', options: dropdown(componentStatusOptions) }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
    onlyShowIfDegraded: Property.Checkbox({ displayName: 'Only Show If Degraded', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(String(props.pageId))}/components`, 'POST', {
      component: cleanObject({
        name: props.name,
        description: props.description,
        status: props.status || 'operational',
        group_id: props.groupId,
        only_show_if_degraded: props.onlyShowIfDegraded === true,
      }),
    })
  },
})

const updateComponentAction = createAction({
  name: 'update_component',
  displayName: 'Update Component',
  description: 'Update selected Statuspage component fields.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    componentId: Property.ShortText({ displayName: 'Component ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: dropdown(componentStatusOptions) }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
    onlyShowIfDegraded: Property.Checkbox({ displayName: 'Only Show If Degraded', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(String(props.pageId))}/components/${encodeURIComponent(String(props.componentId))}`, 'PATCH', {
      component: cleanObject({
        name: props.name,
        description: props.description,
        status: props.status,
        group_id: props.groupId,
        only_show_if_degraded: props.onlyShowIfDegraded,
      }),
    })
  },
})

function incidentPath(props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'page', props.page)
  addParam(params, 'per_page', capNumber(props.perPage, 25, 100))
  addParam(params, 'q', props.query)
  return `/pages/${encodeURIComponent(String(props.pageId))}/incidents${queryString(params)}`
}

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List incidents for a Statuspage page.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), incidentPath(context.propsValue as JsonObject))
  },
})

const getIncidentAction = createAction({
  name: 'get_incident',
  displayName: 'Get Incident',
  description: 'Get one Statuspage incident by ID.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { pageId, incidentId } = context.propsValue as { pageId: string; incidentId: string }
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(pageId)}/incidents/${encodeURIComponent(incidentId)}`)
  },
})

function incidentPayload(props: JsonObject): JsonObject {
  return {
    incident: cleanObject({
      name: props.name,
      status: props.status,
      impact_override: props.impactOverride,
      body: props.body,
      component_ids: jsonArray(props.componentIds, 'Component IDs'),
      components: jsonObject(props.components, 'Components'),
      deliver_notifications: props.deliverNotifications,
      scheduled_for: props.scheduledFor,
      scheduled_until: props.scheduledUntil,
      scheduled_remind_prior: props.scheduledRemindPrior,
      scheduled_auto_in_progress: props.scheduledAutoInProgress,
      scheduled_auto_completed: props.scheduledAutoCompleted,
      metadata: jsonObject(props.metadata, 'Metadata'),
    }),
  }
}

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a Statuspage incident or scheduled maintenance. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: true, defaultValue: 'investigating', options: dropdown(incidentStatusOptions) }),
    impactOverride: Property.StaticDropdown({ displayName: 'Impact Override', required: false, options: dropdown(impactOptions) }),
    body: Property.LongText({ displayName: 'Initial Update Body', required: false }),
    componentIds: Property.Json({ displayName: 'Component IDs', description: 'JSON array of affected component IDs.', required: false }),
    components: Property.Json({ displayName: 'Component Statuses', description: 'JSON object mapping component ID to component status.', required: false }),
    deliverNotifications: Property.Checkbox({ displayName: 'Deliver Notifications', description: 'Send subscriber notifications for the new incident.', required: false, defaultValue: false }),
    scheduledFor: Property.ShortText({ displayName: 'Scheduled For', description: 'ISO 8601 start time for scheduled maintenance.', required: false }),
    scheduledUntil: Property.ShortText({ displayName: 'Scheduled Until', description: 'ISO 8601 end time for scheduled maintenance.', required: false }),
    scheduledRemindPrior: Property.Checkbox({ displayName: 'Scheduled Remind Prior', required: false }),
    scheduledAutoInProgress: Property.Checkbox({ displayName: 'Scheduled Auto In Progress', required: false }),
    scheduledAutoCompleted: Property.Checkbox({ displayName: 'Scheduled Auto Completed', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Incident', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCreate !== true) throw new Error('Confirm Create Incident must be checked before creating a Statuspage incident.')
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(String(props.pageId))}/incidents`, 'POST', incidentPayload(props))
  },
})

const updateIncidentAction = createAction({
  name: 'update_incident',
  displayName: 'Update Incident',
  description: 'Update a Statuspage incident and optionally post a new update body.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: dropdown(incidentStatusOptions) }),
    impactOverride: Property.StaticDropdown({ displayName: 'Impact Override', required: false, options: dropdown(impactOptions) }),
    body: Property.LongText({ displayName: 'Update Body', required: false }),
    componentIds: Property.Json({ displayName: 'Component IDs', description: 'JSON array of affected component IDs.', required: false }),
    components: Property.Json({ displayName: 'Component Statuses', description: 'JSON object mapping component ID to component status.', required: false }),
    deliverNotifications: Property.Checkbox({ displayName: 'Deliver Notifications', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(String(props.pageId))}/incidents/${encodeURIComponent(String(props.incidentId))}`, 'PATCH', incidentPayload(props))
  },
})

const listIncidentUpdatesAction = createAction({
  name: 'list_incident_updates',
  displayName: 'List Incident Updates',
  description: 'List updates for a Statuspage incident.',
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    incidentId: Property.ShortText({ displayName: 'Incident ID', required: true }),
  },
  async run(context) {
    const { pageId, incidentId } = context.propsValue as { pageId: string; incidentId: string }
    return statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), `/pages/${encodeURIComponent(pageId)}/incidents/${encodeURIComponent(incidentId)}/incident_updates`)
  },
})

const newOrUpdatedIncidentTrigger = createTrigger({
  name: 'new_or_updated_incident',
  displayName: 'New or Updated Incident',
  description: 'Poll Statuspage for incidents updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageId: pageIdProp(),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  sampleData: {
    id: 'l3z1qz8s1s6h',
    name: 'API availability',
    status: 'investigating',
    updated_at: '2026-06-21T12:00:00Z',
    _dedupe_key: 'l3z1qz8s1s6h:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const cutoff = lastPoll ? new Date(lastPoll) : new Date(0)
    const now = new Date().toISOString()
    const incidents = await statuspageRequest(secretTextValue(context.auth, 'Statuspage API key'), incidentPath(context.propsValue as JsonObject)) as JsonObject[]
    await context.store.put('lastPoll', now)
    return (Array.isArray(incidents) ? incidents : [])
      .filter((incident) => new Date(String(incident.updated_at ?? incident.created_at ?? 0)) > cutoff)
      .map((incident) => ({ ...incident, _dedupe_key: `${incident.id ?? 'incident'}:${incident.updated_at ?? now}` }))
  },
})

export const statuspage = createPiece({
  displayName: 'Atlassian Statuspage',
  description: 'Public status pages, components, incidents, and maintenance updates',
  logoUrl: 'https://weavz.io/integrations/statuspage.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Statuspage API key. Sent as Authorization: OAuth <apiKey>.',
    required: true,
  }),
  actions: [
    validateConnectionAction,
    listPagesAction,
    getPageAction,
    listComponentsAction,
    getComponentAction,
    createComponentAction,
    updateComponentAction,
    listIncidentsAction,
    getIncidentAction,
    createIncidentAction,
    updateIncidentAction,
    listIncidentUpdatesAction,
  ],
  triggers: [newOrUpdatedIncidentTrigger],
})
