import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type KickservAuth = {
  accountSlug?: string
  apiToken?: string
}

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

type KickservResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  listName: string
  nested?: {
    parentName: string
    parentParam: string
    pathPrefix: string
  }
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
}

const resources = {
  customers: { singular: 'customer', plural: 'customers', path: '/customers', displayName: 'Customer', listName: 'Customers', canCreate: true, canUpdate: true, canDelete: true },
  jobs: { singular: 'job', plural: 'jobs', path: '/jobs', displayName: 'Job', listName: 'Jobs', canCreate: true, canUpdate: true, canDelete: true },
  employees: { singular: 'employee', plural: 'employees', path: '/employees', displayName: 'Employee', listName: 'Employees', canCreate: true, canUpdate: true },
  items: { singular: 'item', plural: 'items', path: '/items', displayName: 'Item', listName: 'Items' },
  tasks: { singular: 'task', plural: 'tasks', path: '/tasks', displayName: 'Task', listName: 'Tasks', canCreate: true, canUpdate: true, canDelete: true },
  customerNotes: {
    singular: 'customer_note',
    plural: 'customer_notes',
    path: '/notes',
    displayName: 'Customer Note',
    listName: 'Customer Notes',
    nested: { parentName: 'Customer Number', parentParam: 'customer_number', pathPrefix: '/customers/{parent}/notes' },
    canCreate: true,
    canUpdate: true,
    canDelete: true,
  },
  jobNotes: {
    singular: 'job_note',
    plural: 'job_notes',
    path: '/notes',
    displayName: 'Job Note',
    listName: 'Job Notes',
    nested: { parentName: 'Job Number', parentParam: 'job_number', pathPrefix: '/jobs/{parent}/notes' },
    canCreate: true,
    canUpdate: true,
    canDelete: true,
  },
  timeEntries: {
    singular: 'time_entry',
    plural: 'time_entries',
    path: '/time_entries',
    displayName: 'Time Entry',
    listName: 'Time Entries',
    nested: { parentName: 'Job Number', parentParam: 'job_number', pathPrefix: '/jobs/{parent}/time_entries' },
    canCreate: true,
    canUpdate: true,
    canDelete: true,
  },
} satisfies Record<string, KickservResource>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function kickservAuth(auth: unknown): { accountSlug: string; apiToken: string } {
  const props = customAuthProps<KickservAuth>(auth, 'Kickserv authentication')
  if (!props.accountSlug?.trim()) throw new Error('Kickserv account slug is required.')
  if (!props.apiToken?.trim()) throw new Error('Kickserv API token is required.')
  return { accountSlug: props.accountSlug.trim(), apiToken: props.apiToken.trim() }
}

function basicToken(value: string): string {
  return globalThis.btoa(`${value}:${value}`)
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

function resourcePath(resource: KickservResource, parentId?: string) {
  if (resource.nested) {
    if (!parentId) throw new Error(`${resource.nested.parentName} is required.`)
    return resource.nested.pathPrefix.replace('{parent}', encodeURIComponent(parentId))
  }
  return resource.path
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  return { body: text }
}

async function kickservRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: string, query?: JsonObject) {
  const { accountSlug, apiToken } = kickservAuth(auth)
  const url = `https://app.kickserv.com/${encodeURIComponent(accountSlug)}${appendQuery(`${path}.xml`, query)}`
  const response = await fetch(url, {
    method,
    headers: {
      Accept: 'application/xml',
      Authorization: `Basic ${basicToken(apiToken)}`,
      ...(method !== 'GET' && body ? { 'Content-Type': 'application/xml' } : {}),
    },
    ...(method !== 'GET' && body ? { body } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Kickserv API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listProps = {
  page: Property.Number({ displayName: 'Page', description: 'Kickserv list endpoints return 30 records at a time.', required: false, defaultValue: 1 }),
  scheduled: Property.Checkbox({ displayName: 'Scheduled Jobs Only', required: false }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
  employee_number: Property.ShortText({ displayName: 'Employee Number', required: false }),
}

function listResourceAction(resource: KickservResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.listName}`,
    description: `List Kickserv ${resource.listName.toLowerCase()}. XML is returned as provider response text.`,
    requireAuth: true,
    props: {
      ...(resource.nested ? { [resource.nested.parentParam]: Property.ShortText({ displayName: resource.nested.parentName, required: true }) } : {}),
      ...listProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const parentId = resource.nested ? String(props[resource.nested.parentParam]) : undefined
      return kickservRequest(context.auth, resourcePath(resource, parentId), 'GET', undefined, props)
    },
  })
}

function getResourceAction(resource: KickservResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Kickserv ${resource.displayName.toLowerCase()}. XML is returned as provider response text.`,
    requireAuth: true,
    props: {
      ...(resource.nested ? { [resource.nested.parentParam]: Property.ShortText({ displayName: resource.nested.parentName, required: true }) } : {}),
      id: Property.ShortText({ displayName: `${resource.displayName} ID or Number`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { id: string }
      const parentId = resource.nested ? String(props[resource.nested.parentParam]) : undefined
      return kickservRequest(context.auth, `${resourcePath(resource, parentId)}/${encodeURIComponent(props.id)}`)
    },
  })
}

function createResourceAction(resource: KickservResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Kickserv ${resource.displayName.toLowerCase()} with the documented XML request body.`,
    requireAuth: true,
    props: {
      ...(resource.nested ? { [resource.nested.parentParam]: Property.ShortText({ displayName: resource.nested.parentName, required: true }) } : {}),
      xmlBody: Property.LongText({ displayName: 'XML Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { xmlBody: string }
      const parentId = resource.nested ? String(props[resource.nested.parentParam]) : undefined
      return kickservRequest(context.auth, resourcePath(resource, parentId), 'POST', props.xmlBody)
    },
  })
}

function updateResourceAction(resource: KickservResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Kickserv ${resource.displayName.toLowerCase()} by exact ID or number with the documented XML body.`,
    requireAuth: true,
    props: {
      ...(resource.nested ? { [resource.nested.parentParam]: Property.ShortText({ displayName: resource.nested.parentName, required: true }) } : {}),
      id: Property.ShortText({ displayName: `${resource.displayName} ID or Number`, required: true }),
      xmlBody: Property.LongText({ displayName: 'XML Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { id: string; xmlBody: string }
      const parentId = resource.nested ? String(props[resource.nested.parentParam]) : undefined
      return kickservRequest(context.auth, `${resourcePath(resource, parentId)}/${encodeURIComponent(props.id)}`, 'PATCH', props.xmlBody)
    },
  })
}

function deleteResourceAction(resource: KickservResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Kickserv ${resource.displayName.toLowerCase()} by exact ID or number.`,
    requireAuth: true,
    props: {
      ...(resource.nested ? { [resource.nested.parentParam]: Property.ShortText({ displayName: resource.nested.parentName, required: true }) } : {}),
      id: Property.ShortText({ displayName: `${resource.displayName} ID or Number`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { id: string }
      const parentId = resource.nested ? String(props[resource.nested.parentParam]) : undefined
      return kickservRequest(context.auth, `${resourcePath(resource, parentId)}/${encodeURIComponent(props.id)}`, 'DELETE')
    },
  })
}

function actionsForResource(resource: KickservResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

const createJobChargeAction = createAction({
  name: 'create_job_charge',
  displayName: 'Create Job Charge',
  description: 'Create a Kickserv charge on a job with the documented XML request body.',
  requireAuth: true,
  props: {
    job_number: Property.ShortText({ displayName: 'Job Number', required: true }),
    xmlBody: Property.LongText({ displayName: 'XML Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { job_number: string; xmlBody: string }
    return kickservRequest(context.auth, `/jobs/${encodeURIComponent(props.job_number)}/job_charges`, 'POST', props.xmlBody)
  },
})

const jobPollingTrigger = createTrigger({
  name: 'jobs_polled',
  displayName: 'Jobs Polled',
  description: 'Poll Kickserv jobs after an initial baseline. XML responses are returned as provider text.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: listProps,
  sampleData: { body: '<jobs></jobs>' },
  async onEnable(context) {
    await context.store.put('jobs:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('jobs:lastPoll')
  },
  async run(context) {
    await context.store.put('jobs:lastPoll', new Date().toISOString())
    return [await kickservRequest(context.auth, '/jobs', 'GET', undefined, context.propsValue as JsonObject)]
  },
})

export const kickserv = createPiece({
  displayName: 'Kickserv',
  description: 'Field service customers, jobs, notes, employees, items, tasks, charges, and time entries.',
  logoUrl: 'https://weavz.io/integrations/kickserv.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Kickserv API Token',
    required: true,
    props: {
      accountSlug: Property.ShortText({ displayName: 'Account Slug', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    ...actionsForResource(resources.customers),
    ...actionsForResource(resources.jobs),
    ...actionsForResource(resources.customerNotes),
    ...actionsForResource(resources.jobNotes),
    ...actionsForResource(resources.employees),
    ...actionsForResource(resources.items),
    createJobChargeAction,
    ...actionsForResource(resources.tasks),
    ...actionsForResource(resources.timeEntries),
  ],
  triggers: [jobPollingTrigger],
})
