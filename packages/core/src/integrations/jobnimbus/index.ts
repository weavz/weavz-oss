import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type HttpMethod = 'GET' | 'POST' | 'PUT'

type JobNimbusResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  listName: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const BASE_URL = 'https://app.jobnimbus.com'

const resources = {
  contacts: { singular: 'contact', plural: 'contacts', path: '/api1/contacts', displayName: 'Contact', listName: 'Contacts', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  jobs: { singular: 'job', plural: 'jobs', path: '/api1/jobs', displayName: 'Job', listName: 'Jobs', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  tasks: { singular: 'task', plural: 'tasks', path: '/api1/tasks', displayName: 'Task', listName: 'Tasks', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  activities: { singular: 'activity', plural: 'activities', path: '/api1/activities', displayName: 'Activity', listName: 'Activities', canCreate: true, timestampKeys: ['date_updated', 'date_created'] },
  products: { singular: 'product', plural: 'products', path: '/api1/v2/products', displayName: 'Product', listName: 'Products', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  materialOrders: { singular: 'material_order', plural: 'material_orders', path: '/api1/v2/materialorders', displayName: 'Material Order', listName: 'Material Orders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  workOrders: { singular: 'work_order', plural: 'work_orders', path: '/api1/v2/workorders', displayName: 'Work Order', listName: 'Work Orders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  estimates: { singular: 'estimate', plural: 'estimates', path: '/api1/v2/estimates', displayName: 'Estimate', listName: 'Estimates', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  invoices: { singular: 'invoice', plural: 'invoices', path: '/api1/v2/invoices', displayName: 'Invoice', listName: 'Invoices', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['date_updated', 'date_created'] },
  payments: { singular: 'payment', plural: 'payments', path: '/api1/payments', displayName: 'Payment', listName: 'Payments', timestampKeys: ['date_updated', 'date_created'] },
} satisfies Record<string, JobNimbusResource>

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
    if (key === 'filter' && typeof value !== 'string') {
      search.set(key, JSON.stringify(value))
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function jobNimbusRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'JobNimbus API token')
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`JobNimbus API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['results', 'data', 'items', 'records']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = typeof value === 'number' && value < 100000000000 ? value * 1000 : new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  size: Property.Number({ displayName: 'Size', description: 'Range 1-1000.', required: false, defaultValue: 100 }),
  from: Property.Number({ displayName: 'From', description: 'Zero-based pagination offset.', required: false, defaultValue: 0 }),
  sort_field: Property.ShortText({ displayName: 'Sort Field', required: false, defaultValue: 'date_created' }),
  sort_direction: Property.StaticDropdown({
    displayName: 'Sort Direction',
    required: false,
    defaultValue: 'desc',
    options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
  }),
  fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated field names.', required: false }),
  filter: Property.Json({ displayName: 'Filter', description: 'ElasticSearch-style JobNimbus filter object.', required: false }),
  actor: Property.ShortText({ displayName: 'Actor Email', description: 'Optional JobNimbus user email for delegated actor context.', required: false }),
}

function listResourceAction(resource: JobNimbusResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.listName}`,
    description: `List JobNimbus ${resource.listName.toLowerCase()} with documented pagination and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      return jobNimbusRequest(context.auth, resource.path, 'GET', undefined, context.propsValue as JsonObject)
    },
  })
}

function getResourceAction(resource: JobNimbusResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a JobNimbus ${resource.displayName.toLowerCase()} by JNID.`,
    requireAuth: true,
    props: {
      jnid: Property.ShortText({ displayName: 'JNID', required: true }),
      actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { jnid: string; actor?: string }
      return jobNimbusRequest(context.auth, `${resource.path}/${encodeURIComponent(props.jnid)}`, 'GET', undefined, { actor: props.actor })
    },
  })
}

function createResourceAction(resource: JobNimbusResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a JobNimbus ${resource.displayName.toLowerCase()} using the documented JSON request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
      actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
      bulk: Property.Checkbox({ displayName: 'Bulk Mode', required: false }),
      skip: Property.ShortText({ displayName: 'Skip', description: 'Comma-separated skip values, such as automation,notification.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { body: unknown; actor?: string; bulk?: boolean; skip?: string }
      return jobNimbusRequest(context.auth, resource.path, 'POST', parseJsonObject(props.body, 'Body'), {
        actor: props.actor,
        bulk: props.bulk,
        skip: props.skip,
      })
    },
  })
}

function updateResourceAction(resource: JobNimbusResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a JobNimbus ${resource.displayName.toLowerCase()} by JNID.`,
    requireAuth: true,
    props: {
      jnid: Property.ShortText({ displayName: 'JNID', required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
      actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
      skip: Property.ShortText({ displayName: 'Skip', description: 'Comma-separated skip values, such as automation,notification.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { jnid: string; body: unknown; actor?: string; skip?: string }
      return jobNimbusRequest(context.auth, `${resource.path}/${encodeURIComponent(props.jnid)}`, 'PUT', parseJsonObject(props.body, 'Body'), {
        actor: props.actor,
        skip: props.skip,
      })
    },
  })
}

function deleteResourceAction(resource: JobNimbusResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Soft-delete a JobNimbus ${resource.displayName.toLowerCase()} by setting is_active=false on the exact JNID.`,
    requireAuth: true,
    props: {
      jnid: Property.ShortText({ displayName: 'JNID', required: true }),
      actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
      skip: Property.ShortText({ displayName: 'Skip', description: 'Comma-separated skip values, such as automation,notification.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { jnid: string; actor?: string; skip?: string }
      return jobNimbusRequest(context.auth, `${resource.path}/${encodeURIComponent(props.jnid)}`, 'PUT', { is_active: false }, {
        actor: props.actor,
        skip: props.skip,
      })
    },
  })
}

function actionsForResource(resource: JobNimbusResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a JobNimbus payment using the documented API v2 payment endpoint.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Body', required: true }),
    actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { body: unknown; actor?: string }
    return jobNimbusRequest(context.auth, '/api2/v2/payments', 'POST', parseJsonObject(props.body, 'Body'), { actor: props.actor })
  },
})

const listAccountSettingsAction = createAction({
  name: 'list_account_settings',
  displayName: 'List Account Settings',
  description: 'Retrieve JobNimbus account settings, groups, users, or units of measure.',
  requireAuth: true,
  props: {
    field: Property.StaticDropdown({
      displayName: 'Field',
      required: false,
      options: {
        options: [
          { label: 'All Settings', value: '' },
          { label: 'Groups', value: 'groups' },
          { label: 'Users', value: 'users' },
          { label: 'Units of Measure', value: 'uoms' },
        ],
      },
    }),
  },
  async run(context) {
    const { field } = context.propsValue as { field?: string }
    if (field === 'users') return jobNimbusRequest(context.auth, '/api1/account/users')
    if (field === 'uoms') return jobNimbusRequest(context.auth, '/api1/utility/uoms')
    return jobNimbusRequest(context.auth, '/api1/account/settings', 'GET', undefined, { field })
  },
})

function settingsCreateAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `Create ${displayName.toLowerCase()} in JobNimbus account settings.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return jobNimbusRequest(context.auth, path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

const createWorkflowStatusAction = createAction({
  name: 'create_workflow_status',
  displayName: 'Create Workflow Status',
  description: 'Create a status within a JobNimbus workflow.',
  requireAuth: true,
  props: {
    workflow_id: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { workflow_id: string; body: unknown }
    return jobNimbusRequest(
      context.auth,
      `/api1/account/workflow/${encodeURIComponent(props.workflow_id)}/status`,
      'POST',
      parseJsonObject(props.body, 'Body'),
    )
  },
})

function pollingTrigger(resource: JobNimbusResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll JobNimbus ${resource.listName.toLowerCase()} after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      actor: Property.ShortText({ displayName: 'Actor Email', required: false }),
    },
    sampleData: { jnid: 'abc123', date_updated: 1747900000 },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const sinceSeconds = Math.floor(new Date(lastPoll).getTime() / 1000)
      const result = await jobNimbusRequest(context.auth, resource.path, 'GET', undefined, {
        actor: context.propsValue.actor,
        size: 100,
        sort_field: 'date_updated',
        sort_direction: 'asc',
        filter: { must: [{ range: { date_updated: { gte: sinceSeconds } } }] },
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

export const jobnimbus = createPiece({
  displayName: 'JobNimbus',
  description: 'Contractor CRM and project operations for contacts, jobs, tasks, work orders, invoices, payments, and account setup.',
  logoUrl: 'https://weavz.io/integrations/jobnimbus.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'JobNimbus API Token',
    required: true,
  }),
  actions: [
    ...actionsForResource(resources.contacts),
    ...actionsForResource(resources.jobs),
    ...actionsForResource(resources.tasks),
    ...actionsForResource(resources.activities),
    ...actionsForResource(resources.products),
    ...actionsForResource(resources.materialOrders),
    ...actionsForResource(resources.workOrders),
    ...actionsForResource(resources.estimates),
    ...actionsForResource(resources.invoices),
    listResourceAction(resources.payments),
    createPaymentAction,
    listAccountSettingsAction,
    settingsCreateAction('create_workflow', 'Create Workflow', '/api1/account/workflow'),
    createWorkflowStatusAction,
    settingsCreateAction('create_lead_source', 'Create Lead Source', '/api1/account/leadsource'),
    settingsCreateAction('create_custom_field', 'Create Custom Field', '/api1/account/customfield'),
    settingsCreateAction('create_file_type', 'Create File Type', '/api1/account/filetype'),
    settingsCreateAction('create_task_type', 'Create Task Type', '/api1/account/tasktype'),
    settingsCreateAction('create_activity_type', 'Create Activity Type', '/api1/account/activitytype'),
    settingsCreateAction('create_location', 'Create Location', '/api1/account/location'),
  ],
  triggers: [
    pollingTrigger(resources.contacts),
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.tasks),
    pollingTrigger(resources.activities),
    pollingTrigger(resources.invoices),
  ],
})
