import { createAction, createPiece, PieceAuth, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps, secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type OpsgenieAuth = {
  apiKey: string
  region?: 'us' | 'eu'
}

const BASE_URLS: Record<'us' | 'eu', string> = {
  us: 'https://api.opsgenie.com',
  eu: 'https://api.eu.opsgenie.com',
}

function getAuth(auth: unknown): OpsgenieAuth {
  if (typeof auth === 'string' || (auth && typeof auth === 'object' && !Array.isArray(auth) && 'secret_text' in auth)) {
    return { apiKey: secretTextValue(auth, 'Opsgenie API key'), region: 'us' }
  }
  const props = customAuthProps<OpsgenieAuth>(auth, 'Opsgenie authentication')
  if (!props.apiKey) throw new Error('Opsgenie API key is required.')
  return { apiKey: props.apiKey, region: props.region === 'eu' ? 'eu' : 'us' }
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function clampLimit(value: unknown, defaultValue: number, max: number): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map((item) => String(item).trim()).filter(Boolean)
  return values.length ? values : undefined
}

function jsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${fieldName} must be a JSON object.`)
  return value as JsonObject
}

function jsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (!Array.isArray(value)) throw new Error(`${fieldName} must be a JSON array.`)
  return value
}

async function opsgenieRequest(auth: OpsgenieAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `GenieKey ${auth.apiKey}`,
  }
  if (body) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${BASE_URLS[auth.region || 'us']}${path}`, {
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
    throw new Error(`Opsgenie API error (${response.status}): ${text || response.statusText}`)
  }

  return parsed
}

function identifierTypeProperty(displayName = 'Identifier Type') {
  return Property.StaticDropdown({
    displayName,
    required: false,
    defaultValue: 'id',
    options: {
      options: [
        { label: 'ID', value: 'id' },
        { label: 'Alias', value: 'alias' },
        { label: 'Tiny ID', value: 'tiny' },
      ],
    },
  })
}

const createAlertAction = createAction({
  name: 'create_alert',
  displayName: 'Create Alert',
  description: 'Create a new Opsgenie alert for incident response.',
  requireAuth: true,
  props: {
    message: Property.ShortText({ displayName: 'Message', description: 'Alert message. Opsgenie limits this to 130 characters.', required: true }),
    alias: Property.ShortText({ displayName: 'Alias', description: 'Client-defined identifier used for deduplication.', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      defaultValue: 'P3',
      options: {
        options: [
          { label: 'P1 - Critical', value: 'P1' },
          { label: 'P2 - High', value: 'P2' },
          { label: 'P3 - Moderate', value: 'P3' },
          { label: 'P4 - Low', value: 'P4' },
          { label: 'P5 - Informational', value: 'P5' },
        ],
      },
    }),
    tags: Property.Array({ displayName: 'Tags', description: 'Alert tags.', required: false }),
    details: Property.Json({ displayName: 'Details', description: 'Optional key-value details object.', required: false }),
    responders: Property.Json({ displayName: 'Responders', description: 'Optional array of Opsgenie responder objects.', required: false }),
    visibleTo: Property.Json({ displayName: 'Visible To', description: 'Optional array of Opsgenie visibility objects.', required: false }),
    entity: Property.ShortText({ displayName: 'Entity', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    user: Property.ShortText({ displayName: 'User', description: 'Username to show as the alert actor.', required: false }),
    note: Property.ShortText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body: JsonObject = {
      message: props.message,
      priority: props.priority || 'P3',
    }
    if (props.alias) body.alias = props.alias
    if (props.description) body.description = props.description
    const tags = stringArray(props.tags)
    if (tags) body.tags = tags
    const details = jsonObject(props.details, 'Details')
    if (details) body.details = details
    const responders = jsonArray(props.responders, 'Responders')
    if (responders) body.responders = responders
    const visibleTo = jsonArray(props.visibleTo, 'Visible To')
    if (visibleTo) body.visibleTo = visibleTo
    if (props.entity) body.entity = props.entity
    if (props.source) body.source = props.source
    if (props.user) body.user = props.user
    if (props.note) body.note = props.note
    return opsgenieRequest(getAuth(context.auth), '/v2/alerts', 'POST', body)
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List Opsgenie alerts with official query, search, and pagination parameters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Opsgenie alert search query.', required: false }),
    searchIdentifier: Property.ShortText({ displayName: 'Search Identifier', description: 'Optional alert ID, alias, or tiny ID to search for.', required: false }),
    searchIdentifierType: identifierTypeProperty('Search Identifier Type'),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Pagination offset. Offset plus limit must stay within Opsgenie limits.', required: false, defaultValue: 0 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'createdAt',
      options: { options: [{ label: 'Created At', value: 'createdAt' }, { label: 'Updated At', value: 'updatedAt' }] },
    }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'query', props.query)
    addParam(params, 'searchIdentifier', props.searchIdentifier)
    if (props.searchIdentifier) addParam(params, 'searchIdentifierType', props.searchIdentifierType || 'id')
    addParam(params, 'limit', clampLimit(props.limit, 20, 100))
    addParam(params, 'offset', Math.max(0, Math.trunc(Number(props.offset ?? 0))))
    addParam(params, 'sort', props.sort)
    addParam(params, 'order', props.order)
    return opsgenieRequest(getAuth(context.auth), `/v2/alerts${queryString(params)}`)
  },
})

const getAlertAction = createAction({
  name: 'get_alert',
  displayName: 'Get Alert',
  description: 'Get details for one Opsgenie alert.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Alert ID, Alias, or Tiny ID', required: true }),
    identifierType: identifierTypeProperty(),
  },
  async run(context) {
    const { identifier, identifierType } = context.propsValue as { identifier: string; identifierType?: string }
    const params = new URLSearchParams()
    addParam(params, 'identifierType', identifierType || 'id')
    return opsgenieRequest(getAuth(context.auth), `/v2/alerts/${encodeURIComponent(identifier)}${queryString(params)}`)
  },
})

const acknowledgeAlertAction = createAction({
  name: 'acknowledge_alert',
  displayName: 'Acknowledge Alert',
  description: 'Explicitly acknowledge an Opsgenie alert.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Alert ID, Alias, or Tiny ID', required: true }),
    identifierType: identifierTypeProperty(),
    note: Property.ShortText({ displayName: 'Note', required: false }),
    user: Property.ShortText({ displayName: 'User', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
  },
  async run(context) {
    const { identifier, identifierType, note, user, source } = context.propsValue as {
      identifier: string
      identifierType?: string
      note?: string
      user?: string
      source?: string
    }
    const params = new URLSearchParams()
    addParam(params, 'identifierType', identifierType || 'id')
    const body: JsonObject = {}
    if (note) body.note = note
    if (user) body.user = user
    if (source) body.source = source
    return opsgenieRequest(getAuth(context.auth), `/v2/alerts/${encodeURIComponent(identifier)}/acknowledge${queryString(params)}`, 'POST', body)
  },
})

const closeAlertAction = createAction({
  name: 'close_alert',
  displayName: 'Close Alert',
  description: 'Explicitly close an Opsgenie alert.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Alert ID, Alias, or Tiny ID', required: true }),
    identifierType: identifierTypeProperty(),
    note: Property.ShortText({ displayName: 'Note', required: false }),
    user: Property.ShortText({ displayName: 'User', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
  },
  async run(context) {
    const { identifier, identifierType, note, user, source } = context.propsValue as {
      identifier: string
      identifierType?: string
      note?: string
      user?: string
      source?: string
    }
    const params = new URLSearchParams()
    addParam(params, 'identifierType', identifierType || 'id')
    const body: JsonObject = {}
    if (note) body.note = note
    if (user) body.user = user
    if (source) body.source = source
    return opsgenieRequest(getAuth(context.auth), `/v2/alerts/${encodeURIComponent(identifier)}/close${queryString(params)}`, 'POST', body)
  },
})

const getAlertRequestStatusAction = createAction({
  name: 'get_alert_request_status',
  displayName: 'Get Alert Request Status',
  description: 'Get the async request status returned by create, acknowledge, or close alert actions.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const { requestId } = context.propsValue as { requestId: string }
    return opsgenieRequest(getAuth(context.auth), `/v2/alerts/requests/${encodeURIComponent(requestId)}`)
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Opsgenie teams.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    addParam(params, 'limit', clampLimit(limit, 50, 100))
    addParam(params, 'offset', Math.max(0, Math.trunc(Number(offset ?? 0))))
    return opsgenieRequest(getAuth(context.auth), `/v2/teams${queryString(params)}`)
  },
})

const getTeamAction = createAction({
  name: 'get_team',
  displayName: 'Get Team',
  description: 'Get one Opsgenie team by ID or name.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Team ID or Name', required: true }),
    identifierType: Property.StaticDropdown({
      displayName: 'Identifier Type',
      required: false,
      defaultValue: 'id',
      options: { options: [{ label: 'ID', value: 'id' }, { label: 'Name', value: 'name' }] },
    }),
  },
  async run(context) {
    const { identifier, identifierType } = context.propsValue as { identifier: string; identifierType?: string }
    const params = new URLSearchParams()
    addParam(params, 'identifierType', identifierType || 'id')
    return opsgenieRequest(getAuth(context.auth), `/v2/teams/${encodeURIComponent(identifier)}${queryString(params)}`)
  },
})

const listSchedulesAction = createAction({
  name: 'list_schedules',
  displayName: 'List Schedules',
  description: 'List Opsgenie schedules.',
  requireAuth: true,
  props: {
    expand: Property.Array({ displayName: 'Expand', description: 'Optional expansion values such as rotation, rule, forwarding, or override.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    const expand = stringArray(props.expand)
    if (expand) addParam(params, 'expand', expand.join(','))
    addParam(params, 'limit', clampLimit(props.limit, 50, 100))
    addParam(params, 'offset', Math.max(0, Math.trunc(Number(props.offset ?? 0))))
    return opsgenieRequest(getAuth(context.auth), `/v2/schedules${queryString(params)}`)
  },
})

const getScheduleAction = createAction({
  name: 'get_schedule',
  displayName: 'Get Schedule',
  description: 'Get one Opsgenie schedule by ID or name.',
  requireAuth: true,
  props: {
    scheduleIdentifier: Property.ShortText({ displayName: 'Schedule ID or Name', required: true }),
    scheduleIdentifierType: Property.StaticDropdown({
      displayName: 'Schedule Identifier Type',
      required: false,
      defaultValue: 'id',
      options: { options: [{ label: 'ID', value: 'id' }, { label: 'Name', value: 'name' }] },
    }),
    expand: Property.Array({ displayName: 'Expand', description: 'Optional expansion values such as rotation, rule, forwarding, or override.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'identifierType', props.scheduleIdentifierType || 'id')
    const expand = stringArray(props.expand)
    if (expand) addParam(params, 'expand', expand.join(','))
    return opsgenieRequest(getAuth(context.auth), `/v2/schedules/${encodeURIComponent(String(props.scheduleIdentifier))}${queryString(params)}`)
  },
})

const getOnCallsAction = createAction({
  name: 'get_on_calls',
  displayName: 'Get On Calls',
  description: 'Get current on-call participants for a specific Opsgenie schedule.',
  requireAuth: true,
  props: {
    scheduleIdentifier: Property.ShortText({ displayName: 'Schedule ID or Name', required: true }),
    scheduleIdentifierType: Property.StaticDropdown({
      displayName: 'Schedule Identifier Type',
      required: false,
      defaultValue: 'id',
      options: { options: [{ label: 'ID', value: 'id' }, { label: 'Name', value: 'name' }] },
    }),
    flat: Property.Checkbox({ displayName: 'Flat Recipients', description: 'Return user names instead of nested participant objects.', required: false, defaultValue: true }),
    date: Property.ShortText({ displayName: 'Date', description: "Optional start date, for example 2017-01-15T08:00:00+02:00.", required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'scheduleIdentifierType', props.scheduleIdentifierType || 'id')
    addParam(params, 'flat', props.flat === false ? 'false' : 'true')
    addParam(params, 'date', props.date)
    return opsgenieRequest(getAuth(context.auth), `/v2/schedules/${encodeURIComponent(String(props.scheduleIdentifier))}/on-calls${queryString(params)}`)
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Opsgenie services.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    addParam(params, 'limit', clampLimit(limit, 50, 100))
    addParam(params, 'offset', Math.max(0, Math.trunc(Number(offset ?? 0))))
    return opsgenieRequest(getAuth(context.auth), `/v1/services${queryString(params)}`)
  },
})

const getServiceAction = createAction({
  name: 'get_service',
  displayName: 'Get Service',
  description: 'Get one Opsgenie service by ID.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  async run(context) {
    const { serviceId } = context.propsValue as { serviceId: string }
    return opsgenieRequest(getAuth(context.auth), `/v1/services/${encodeURIComponent(serviceId)}`)
  },
})

const newAlertTrigger = createTrigger({
  name: 'new_alert',
  displayName: 'New Alert',
  description: 'Triggers when an Opsgenie webhook integration sends a new alert event to Weavz.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    action: 'Create',
    alert: {
      alertId: '403c7b69-e853-4037-9026-b3e6c36a9f9a',
      message: 'Test alert',
      tags: ['critical'],
      tinyId: '1',
      alias: 'test-alert',
      createdAt: 1609459200000,
      updatedAt: 1609459200000,
      username: 'system',
      priority: 'P1',
    },
    source: {
      name: 'Weavz Integration',
      type: 'API',
    },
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

export const opsgenie = createPiece({
  displayName: 'Opsgenie',
  description: 'Incident management, alerts, schedules, teams, and services by Atlassian',
  logoUrl: 'https://weavz.io/integrations/opsgenie.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Opsgenie API Key',
    description: 'Opsgenie API integration key and account region used with the GenieKey authorization header.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: {
          options: [
            { label: 'US', value: 'us' },
            { label: 'EU', value: 'eu' },
          ],
        },
      }),
    },
  }),
  actions: [
    createAlertAction,
    listAlertsAction,
    getAlertAction,
    acknowledgeAlertAction,
    closeAlertAction,
    getAlertRequestStatusAction,
    listTeamsAction,
    getTeamAction,
    listSchedulesAction,
    getScheduleAction,
    getOnCallsAction,
    listServicesAction,
    getServiceAction,
  ],
  triggers: [newAlertTrigger],
})
