import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const BASE_URL = 'https://api.workyard.com'

type WorkyardResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  idParam?: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  updateMethod?: 'PATCH' | 'PUT'
  timestampKeys: string[]
}

const resources = {
  customers: { singular: 'customer', plural: 'customers', path: '/customers', displayName: 'Customer', idParam: 'org_customer_id', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'updatedAt', 'modified_at'] },
  projects: { singular: 'project', plural: 'projects', path: '/projects', displayName: 'Project', idParam: 'org_project_id', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'updatedAt', 'modified_at'] },
  tasks: { singular: 'task', plural: 'tasks', path: '/tasks', displayName: 'Task', idParam: 'task_id', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'updatedAt', 'modified_at', 'start_dt_unix', 'due_dt_unix'] },
  timeCards: { singular: 'time_card', plural: 'time_cards', path: '/time_cards', displayName: 'Time Card', idParam: 'time_card_id', canCreate: true, canUpdate: true, canDelete: true, updateMethod: 'PUT', timestampKeys: ['updated_at', 'updatedAt', 'start_dt_unix'] },
  employees: { singular: 'employee', plural: 'employees', path: '/employees.v2', displayName: 'Employee', idParam: 'employee_id', timestampKeys: ['updated_at', 'updatedAt', 'modified_at'] },
  geofences: { singular: 'geofence', plural: 'geofences', path: '/geofences', displayName: 'Geofence', idParam: 'geofence_id', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'updatedAt', 'modified_at'] },
  tags: { singular: 'tag', plural: 'tags', path: '/tags', displayName: 'Tag', idParam: 'tag_id', canUpdate: true, canDelete: true, timestampKeys: ['updated_at', 'updatedAt', 'modified_at'] },
} satisfies Record<string, WorkyardResource>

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

function orgPath(orgId: string, path: string) {
  return `/orgs/${encodeURIComponent(orgId)}${path}`
}

async function workyardRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'Workyard API token')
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
  if (!response.ok) throw new Error(`Workyard API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'items', 'results', 'records', 'customers', 'projects', 'tasks', 'time_cards', 'employees', 'geofences']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && key.endsWith('_unix')) return value * 1000
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const orgProp = {
  org_id: Property.ShortText({ displayName: 'Organization ID', required: true }),
}

const listProps = {
  ...orgProp,
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  id: Property.ShortText({ displayName: 'ID Filter', required: false }),
  search: Property.ShortText({ displayName: 'Search', required: false }),
  sort_by: Property.ShortText({ displayName: 'Sort By', required: false }),
  extraQuery: Property.Json({ displayName: 'Extra Query Parameters', description: 'Optional JSON object of documented Workyard query parameters.', required: false }),
}

function queryFromProps(props: JsonObject) {
  const { org_id, extraQuery, ...base } = props
  return { ...base, ...parseJsonObject(extraQuery, 'Extra Query Parameters') }
}

function listResourceAction(resource: WorkyardResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List Workyard ${resource.displayName.toLowerCase()} records using documented pagination and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as JsonObject & { org_id: string }
      return workyardRequest(context.auth, orgPath(props.org_id, resource.path), 'GET', undefined, queryFromProps(props))
    },
  })
}

function getResourceAction(resource: WorkyardResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Workyard ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      ...orgProp,
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { org_id: string; id: string }
      return workyardRequest(context.auth, orgPath(props.org_id, `${resource.path}/${encodeURIComponent(props.id)}`))
    },
  })
}

function createResourceAction(resource: WorkyardResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Workyard ${resource.displayName.toLowerCase()} with the documented JSON request body.`,
    requireAuth: true,
    props: { ...orgProp, body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      const props = context.propsValue as { org_id: string; body: unknown }
      return workyardRequest(context.auth, orgPath(props.org_id, resource.path), 'POST', parseJsonObject(props.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: WorkyardResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Workyard ${resource.displayName.toLowerCase()} by exact ID with the documented JSON request body.`,
    requireAuth: true,
    props: {
      ...orgProp,
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { org_id: string; id: string; body: unknown }
      return workyardRequest(
        context.auth,
        orgPath(props.org_id, `${resource.path}/${encodeURIComponent(props.id)}`),
        resource.updateMethod ?? 'PATCH',
        parseJsonObject(props.body, 'Body'),
      )
    },
  })
}

function deleteResourceAction(resource: WorkyardResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Workyard ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      ...orgProp,
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      extraQuery: Property.Json({ displayName: 'Extra Query Parameters', description: 'Optional documented delete query parameters, such as substitution strategy.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { org_id: string; id: string }
      return workyardRequest(
        context.auth,
        orgPath(props.org_id, `${resource.path}/${encodeURIComponent(props.id)}`),
        'DELETE',
        undefined,
        parseJsonObject(props.extraQuery, 'Extra Query Parameters'),
      )
    },
  })
}

function pollingTrigger(resource: WorkyardResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Workyard ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: listProps,
    sampleData: { id: '123', updated_at: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { org_id: string }
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await workyardRequest(context.auth, orgPath(props.org_id, resource.path), 'GET', undefined, queryFromProps({ ...props, limit: 100 }))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Workyard organizations available to the API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return workyardRequest(context.auth, '/orgs')
  },
})

const approveTimeCardAction = createAction({
  name: 'approve_time_card',
  displayName: 'Approve Time Card',
  description: 'Approve a single Workyard time card by ID.',
  requireAuth: true,
  props: {
    ...orgProp,
    time_card_id: Property.ShortText({ displayName: 'Time Card ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { org_id: string; time_card_id: string }
    return workyardRequest(context.auth, orgPath(props.org_id, `/time_cards/${encodeURIComponent(props.time_card_id)}/approve`), 'PATCH')
  },
})

const createTaskNoteAction = createAction({
  name: 'create_task_note',
  displayName: 'Create Task Note',
  description: 'Create a note on a Workyard task.',
  requireAuth: true,
  props: {
    ...orgProp,
    task_id: Property.ShortText({ displayName: 'Task ID', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { org_id: string; task_id: string; body: unknown }
    return workyardRequest(context.auth, orgPath(props.org_id, `/tasks/${encodeURIComponent(props.task_id)}/notes`), 'POST', parseJsonObject(props.body, 'Body'))
  },
})

function actionsForResource(resource: WorkyardResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

export const workyard = createPiece({
  displayName: 'Workyard',
  description: 'Construction workforce, project, task, geofence, and time-card operations.',
  logoUrl: 'https://weavz.io/integrations/workyard.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Workyard API Token',
    description: 'Generate an API token from Integrations > API Token in Workyard.',
    required: true,
  }),
  actions: [
    listOrganizationsAction,
    ...actionsForResource(resources.customers),
    ...actionsForResource(resources.projects),
    ...actionsForResource(resources.tasks),
    ...actionsForResource(resources.timeCards),
    ...actionsForResource(resources.employees),
    ...actionsForResource(resources.geofences),
    ...actionsForResource(resources.tags),
    approveTimeCardAction,
    createTaskNoteAction,
  ],
  triggers: [
    pollingTrigger(resources.projects),
    pollingTrigger(resources.tasks),
    pollingTrigger(resources.timeCards),
    pollingTrigger(resources.customers),
  ],
})
