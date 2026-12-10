import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH'

const BASE_URL = 'https://developer.rakenapp.com/api'

type RakenResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  canCreate?: boolean
  canUpdate?: boolean
  timestampKeys: string[]
}

const resources = {
  projects: { singular: 'project', plural: 'projects', path: '/projects', displayName: 'Project', canCreate: true, canUpdate: true, timestampKeys: ['updatedAt', 'changedAt', 'modifiedAt'] },
  members: { singular: 'member', plural: 'members', path: '/members', displayName: 'Member', canCreate: true, canUpdate: true, timestampKeys: ['updatedAt', 'changedAt', 'modifiedAt'] },
  costCodes: { singular: 'cost_code', plural: 'cost_codes', path: '/costCodes', displayName: 'Cost Code', timestampKeys: ['updatedAt', 'changedAt', 'modifiedAt'] },
  workLogs: { singular: 'work_log', plural: 'work_logs', path: '/workLogs', displayName: 'Work Log', timestampKeys: ['updatedAt', 'workDate', 'date'] },
  equipmentLogs: { singular: 'equipment_log', plural: 'equipment_logs', path: '/equipmentLogs', displayName: 'Equipment Log', timestampKeys: ['updatedAt', 'workDate', 'date'] },
  equipment: { singular: 'equipment', plural: 'equipment', path: '/equipment', displayName: 'Equipment', timestampKeys: ['updatedAt', 'changedAt', 'modifiedAt'] },
  dailyReports: { singular: 'daily_report', plural: 'daily_reports', path: '/dailyReports', displayName: 'Daily Report', timestampKeys: ['updatedAt', 'reportDate', 'date'] },
  timeCards: { singular: 'time_card', plural: 'time_cards', path: '/timeCards', displayName: 'Time Card', timestampKeys: ['updatedAt', 'workDate', 'date'] },
} satisfies Record<string, RakenResource>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) search.append(key, String(item))
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function rakenRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = oauthAccessToken(auth, 'Raken OAuth access token')
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method !== 'GET' && body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Raken API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['content', 'data', 'items', 'results', 'projects', 'members', 'workLogs', 'dailyReports', 'timeCards']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated Raken status values when the endpoint supports status filtering.', required: false }),
  projectUuid: Property.ShortText({ displayName: 'Project UUID', required: false }),
  fromDate: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD for date-scoped Raken resources.', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD for date-scoped Raken resources.', required: false }),
  changedSince: Property.ShortText({ displayName: 'Changed Since', description: 'ISO timestamp for resources that support changedSince.', required: false }),
  changedUntil: Property.ShortText({ displayName: 'Changed Until', description: 'ISO timestamp for resources that support changedUntil.', required: false }),
  extraQuery: Property.Json({ displayName: 'Extra Query Parameters', description: 'Optional JSON object of documented Raken query parameters.', required: false }),
}

function queryFromProps(props: JsonObject) {
  const { extraQuery, ...base } = props
  return { ...base, ...parseJsonObject(extraQuery, 'Extra Query Parameters') }
}

function listResourceAction(resource: RakenResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}${resource.plural === 'equipment' ? '' : 's'}`,
    description: `List Raken ${resource.displayName.toLowerCase()} records using documented pagination and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      return rakenRequest(context.auth, resource.path, 'GET', undefined, queryFromProps(context.propsValue as JsonObject))
    },
  })
}

function getResourceAction(resource: RakenResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Raken ${resource.displayName.toLowerCase()} by UUID.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
    },
    async run(context) {
      const { uuid } = context.propsValue as { uuid: string }
      return rakenRequest(context.auth, `${resource.path}/${encodeURIComponent(uuid)}`)
    },
  })
}

function createResourceAction(resource: RakenResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Raken ${resource.displayName.toLowerCase()} with the documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return rakenRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: RakenResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Raken ${resource.displayName.toLowerCase()} by exact UUID with the documented JSON request body.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { uuid: string; body: unknown }
      return rakenRequest(context.auth, `${resource.path}/${encodeURIComponent(props.uuid)}`, 'PATCH', parseJsonObject(props.body, 'Body'))
    },
  })
}

function pollingTrigger(resource: RakenResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Raken ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: listProps,
    sampleData: { uuid: '5ca6293a-48a6-4ec3-b199-9146f7723e7e', updatedAt: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await rakenRequest(context.auth, resource.path, 'GET', undefined, queryFromProps({ ...context.propsValue, limit: 100 }))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const listProjectNotesAction = createAction({
  name: 'list_project_notes',
  displayName: 'List Project Notes',
  description: 'List Raken project notes for a project and date range.',
  requireAuth: true,
  props: {
    projectUuid: Property.ShortText({ displayName: 'Project UUID', required: true }),
    fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { projectUuid, ...query } = context.propsValue as JsonObject & { projectUuid: string }
    return rakenRequest(context.auth, `/projects/${encodeURIComponent(projectUuid)}/notes`, 'GET', undefined, query)
  },
})

const listProjectMembersAction = createAction({
  name: 'list_project_members',
  displayName: 'List Project Members',
  description: 'List team members assigned to a Raken project.',
  requireAuth: true,
  props: {
    projectUuid: Property.ShortText({ displayName: 'Project UUID', required: true }),
    statuses: Property.ShortText({ displayName: 'Statuses', required: false }),
    roles: Property.ShortText({ displayName: 'Roles', required: false }),
    classificationUuids: Property.ShortText({ displayName: 'Classification UUIDs', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { projectUuid, ...query } = context.propsValue as JsonObject & { projectUuid: string }
    return rakenRequest(context.auth, `/projects/${encodeURIComponent(projectUuid)}/members`, 'GET', undefined, query)
  },
})

const getProjectProductionInsightsAction = createAction({
  name: 'get_project_production_insights',
  displayName: 'Get Project Production Insights',
  description: 'Retrieve Raken production insights for a project, date range, cost code, and material filters.',
  requireAuth: true,
  props: {
    projectUuid: Property.ShortText({ displayName: 'Project UUID', required: true }),
    fromDate: Property.ShortText({ displayName: 'From Date', required: true }),
    toDate: Property.ShortText({ displayName: 'To Date', required: true }),
    manualTracking: Property.Checkbox({ displayName: 'Manual Tracking', required: false }),
    costCodeUuid: Property.ShortText({ displayName: 'Cost Code UUID', required: false }),
    costCodeDivision: Property.ShortText({ displayName: 'Cost Code Division', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { projectUuid, ...query } = context.propsValue as JsonObject & { projectUuid: string }
    return rakenRequest(context.auth, `/projects/${encodeURIComponent(projectUuid)}/productionInsights`, 'GET', undefined, query)
  },
})

function actionsForResource(resource: RakenResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
  ]
}

export const raken = createPiece({
  displayName: 'Raken',
  description: 'Construction daily reports, time cards, work logs, members, equipment, and project operations.',
  logoUrl: 'https://weavz.io/integrations/raken.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Raken OAuth2',
    description: 'Connect Raken through its OAuth 2.0 authorization-code flow.',
    required: true,
    authUrl: 'https://app.rakenapp.com/oauth/authorize',
    tokenUrl: 'https://app.rakenapp.com/oauth/token',
    scope: [],
  }),
  actions: [
    ...actionsForResource(resources.projects),
    ...actionsForResource(resources.members),
    ...actionsForResource(resources.costCodes),
    ...actionsForResource(resources.workLogs),
    ...actionsForResource(resources.equipmentLogs),
    ...actionsForResource(resources.equipment),
    ...actionsForResource(resources.dailyReports),
    ...actionsForResource(resources.timeCards),
    listProjectNotesAction,
    listProjectMembersAction,
    getProjectProductionInsightsAction,
  ],
  triggers: [
    pollingTrigger(resources.projects),
    pollingTrigger(resources.members),
    pollingTrigger(resources.workLogs),
    pollingTrigger(resources.dailyReports),
    pollingTrigger(resources.timeCards),
  ],
})
