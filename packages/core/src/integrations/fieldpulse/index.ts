import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://ywe3crmpll.execute-api.us-east-2.amazonaws.com/stage'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

type FieldPulseResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  listName: string
}

const resources = {
  customers: { singular: 'customer', plural: 'customers', path: '/customers', displayName: 'Customer', listName: 'Customers' },
  jobs: { singular: 'job', plural: 'jobs', path: '/jobs', displayName: 'Job', listName: 'Jobs' },
  estimates: { singular: 'estimate', plural: 'estimates', path: '/estimates', displayName: 'Estimate', listName: 'Estimates' },
  invoices: { singular: 'invoice', plural: 'invoices', path: '/invoices', displayName: 'Invoice', listName: 'Invoices' },
  payments: { singular: 'payment', plural: 'payments', path: '/payments', displayName: 'Payment', listName: 'Payments' },
  projects: { singular: 'project', plural: 'projects', path: '/projects', displayName: 'Project', listName: 'Projects' },
} satisfies Record<string, FieldPulseResource>

function parseJsonObject(value: unknown, fieldName: string): Record<string, unknown> {
  if (!value) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object`)
  }
  return parsed as Record<string, unknown>
}

function appendQuery(path: string, params: Record<string, unknown>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

async function fieldPulseRequest(apiKey: string, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`FieldPulse API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[]
  if (!result || typeof result !== 'object') return []
  const value = result as Record<string, unknown>
  for (const key of ['data', 'items', 'records', 'results', 'rows']) {
    if (Array.isArray(value[key])) return value[key] as Record<string, unknown>[]
  }
  return []
}

function recordTimestamp(record: Record<string, unknown>) {
  for (const key of ['updated_at', 'updatedAt', 'modified_at', 'modifiedAt', 'created_at', 'createdAt', 'date_updated']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

function listResourceAction(resource: FieldPulseResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.listName}`,
    description: `List ${resource.listName.toLowerCase()} in FieldPulse.`,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 20 }),
      page: Property.Number({ displayName: 'Page', description: 'Page number starting at 1.', required: false, defaultValue: 1 }),
      search: Property.ShortText({ displayName: 'Search', required: false }),
      status: Property.ShortText({ displayName: 'Status', required: false }),
      filter: Property.ShortText({ displayName: 'Filter', description: 'FieldPulse filter expression when supported by the endpoint.', required: false }),
      sort: Property.ShortText({ displayName: 'Sort', description: 'FieldPulse sort expression when supported by the endpoint.', required: false }),
      rel: Property.ShortText({ displayName: 'Relations', description: 'Comma-separated relations to include when supported.', required: false }),
      calculate_count: Property.StaticDropdown({
        displayName: 'Calculate Count',
        required: false,
        options: { options: [{ label: 'False', value: 'false' }, { label: 'True', value: 'true' }] },
      }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return fieldPulseRequest(context.auth as unknown as string, appendQuery(resource.path, props))
    },
  })
}

function getResourceAction(resource: FieldPulseResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Retrieve a FieldPulse ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      rel: Property.ShortText({ displayName: 'Relations', description: 'Comma-separated relations to include when supported.', required: false }),
    },
    async run(context) {
      const { id, rel } = context.propsValue as { id: string; rel?: string }
      return fieldPulseRequest(context.auth as unknown as string, appendQuery(`${resource.path}/${id}`, { rel }))
    },
  })
}

function createResourceAction(resource: FieldPulseResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a FieldPulse ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: `FieldPulse ${resource.displayName.toLowerCase()} request body.`, required: true }),
    },
    async run(context) {
      return fieldPulseRequest(context.auth as unknown as string, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: FieldPulseResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a FieldPulse ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', description: `Fields to update on the ${resource.displayName.toLowerCase()}.`, required: true }),
    },
    async run(context) {
      const { id, body } = context.propsValue as { id: string; body: unknown }
      return fieldPulseRequest(context.auth as unknown as string, `${resource.path}/${id}`, 'PUT', parseJsonObject(body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: FieldPulseResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a FieldPulse ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return fieldPulseRequest(context.auth as unknown as string, `${resource.path}/${id}`, 'DELETE')
    },
  })
}

function pollingTrigger(resource: FieldPulseResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll FieldPulse for newly created or updated ${resource.listName.toLowerCase()} after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      status: Property.ShortText({ displayName: 'Status', required: false }),
      search: Property.ShortText({ displayName: 'Search', required: false }),
    },
    sampleData: { id: '123', updated_at: '2026-06-21T12:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const path = appendQuery(resource.path, {
        limit: 100,
        page: 1,
        status: context.propsValue.status,
        search: context.propsValue.search,
        sort: '-updated_at',
      })
      const result = await fieldPulseRequest(context.auth as unknown as string, path)
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTimestamp(record) > since)
    },
  })
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List FieldPulse users.',
  requireAuth: true,
  props: {},
  async run(context) {
    return fieldPulseRequest(context.auth as unknown as string, '/users')
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List FieldPulse company teams.',
  requireAuth: true,
  props: {},
  async run(context) {
    return fieldPulseRequest(context.auth as unknown as string, '/teams')
  },
})

const listJobStatusesAction = createAction({
  name: 'list_job_statuses',
  displayName: 'List Job Statuses',
  description: 'List FieldPulse job status workflows or workflow statuses.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', description: 'Optional workflow ID to list statuses for one workflow.', required: false }),
  },
  async run(context) {
    const { workflowId } = context.propsValue as { workflowId?: string }
    return fieldPulseRequest(context.auth as unknown as string, workflowId ? `/job-status-workflows/${workflowId}/statuses` : '/job-status-workflows')
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List FieldPulse comments, optionally filtered by object.',
  requireAuth: true,
  props: {
    object_id: Property.ShortText({ displayName: 'Object ID', required: false }),
    object_type: Property.ShortText({ displayName: 'Object Type', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    return fieldPulseRequest(context.auth as unknown as string, appendQuery('/comments', context.propsValue as Record<string, unknown>))
  },
})

const getCommentAction = createAction({
  name: 'get_comment',
  displayName: 'Get Comment',
  description: 'Retrieve a FieldPulse comment by ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return fieldPulseRequest(context.auth as unknown as string, `/comments/${id}`)
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a FieldPulse comment on a supported object.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Body', description: 'FieldPulse comment request body.', required: true }),
  },
  async run(context) {
    return fieldPulseRequest(context.auth as unknown as string, '/comments', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const updateCommentAction = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update a FieldPulse comment by exact ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Comment ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Fields to update on the comment.', required: true }),
  },
  async run(context) {
    const { id, body } = context.propsValue as { id: string; body: unknown }
    return fieldPulseRequest(context.auth as unknown as string, `/comments/${id}`, 'PUT', parseJsonObject(body, 'Body'))
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a FieldPulse comment by exact ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return fieldPulseRequest(context.auth as unknown as string, `/comments/${id}`, 'DELETE')
  },
})

const resourceList = Object.values(resources)

export const fieldpulse = createPiece({
  displayName: 'FieldPulse',
  description: 'Field service platform for customers, jobs, estimates, invoices, payments, and scheduling operations',
  logoUrl: 'https://weavz.io/integrations/fieldpulse.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your FieldPulse API key from FieldPulse support.',
    required: true,
  }),
  actions: [
    ...resourceList.flatMap((resource) => [
      listResourceAction(resource),
      getResourceAction(resource),
      createResourceAction(resource),
      updateResourceAction(resource),
      deleteResourceAction(resource),
    ]),
    listUsersAction,
    listTeamsAction,
    listJobStatusesAction,
    listCommentsAction,
    getCommentAction,
    createCommentAction,
    updateCommentAction,
    deleteCommentAction,
  ],
  triggers: [
    pollingTrigger(resources.customers),
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.estimates),
    pollingTrigger(resources.invoices),
    pollingTrigger(resources.payments),
  ],
})
