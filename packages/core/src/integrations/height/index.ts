import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.height.app'

async function heightRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `api-key ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Height API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in Height',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    listIds: Property.Json({ displayName: 'List IDs', description: 'JSON array of list IDs to add the task to', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    assigneesIds: Property.Json({ displayName: 'Assignee IDs', description: 'JSON array of user IDs to assign', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const { name, listIds, description, assigneesIds, status } = context.propsValue as unknown as {
      name: string; listIds: string[]; description?: string; assigneesIds?: string[]; status?: string
    }
    return heightRequest(context.auth as unknown as string, '/tasks', 'POST', {
      name,
      listIds,
      ...(description && { description }),
      ...(assigneesIds && { assigneesIds }),
      ...(status && { status }),
    })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List tasks, optionally filtered by list',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', description: 'Filter by list ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { listId, limit } = context.propsValue as unknown as { listId?: string; limit?: number }
    const params = new URLSearchParams()
    if (listId) params.set('listId', listId)
    if (limit) params.set('limit', String(limit))
    const query = params.toString()
    return heightRequest(context.auth as unknown as string, `/tasks${query ? `?${query}` : ''}`)
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a specific task by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    return heightRequest(context.auth as unknown as string, `/tasks/${id}`)
  },
})

const listListsAction = createAction({
  name: 'list_lists',
  displayName: 'List Lists',
  description: 'List all lists in Height',
  requireAuth: true,
  props: {},
  async run(context) {
    return heightRequest(context.auth as unknown as string, '/lists')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Height API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tasks)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return heightRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const taskCreatedTrigger = createTrigger({
  name: 'task_created',
  displayName: 'Task Created',
  description: 'Triggers when a new task is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'task.created',
    task: { id: 'task_123', name: 'New feature', status: 'backlog', listIds: ['list_abc'] },
    created_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await heightRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['task.created'],
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await heightRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const taskCompletedTrigger = createTrigger({
  name: 'task_completed',
  displayName: 'Task Completed',
  description: 'Triggers when a task is completed',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'task.completed',
    task: { id: 'task_123', name: 'Fix bug', status: 'done' },
    completed_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await heightRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['task.completed'],
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await heightRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const height = createPiece({
  displayName: 'Height',
  description: 'Project management tool for product teams',
  logoUrl: 'https://weavz.io/integrations/height.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Height API key',
    required: true,
  }),
  actions: [createTaskAction, listTasksAction, getTaskAction, listListsAction, customApiCallAction],
  triggers: [taskCreatedTrigger, taskCompletedTrigger],
})
