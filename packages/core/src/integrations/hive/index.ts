import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://app.hive.com/api/v1'

async function hiveRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Hive API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createActionAction = createAction({
  name: 'create_action',
  displayName: 'Create Action',
  description: 'Create a new action (task) in Hive',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    assignees: Property.Json({ displayName: 'Assignees', description: 'JSON array of user IDs', required: false }),
    deadline: Property.ShortText({ displayName: 'Deadline', description: 'ISO 8601 date', required: false }),
  },
  async run(context) {
    const { title, workspaceId, projectId, assignees, deadline } = context.propsValue as unknown as {
      title: string; workspaceId: string; projectId?: string; assignees?: string[]; deadline?: string
    }
    return hiveRequest(context.auth as unknown as string, '/actions', 'POST', {
      title,
      workspaceId,
      ...(projectId && { projectId }),
      ...(assignees && { assignees }),
      ...(deadline && { deadline }),
    })
  },
})

const listActionsAction = createAction({
  name: 'list_actions',
  displayName: 'List Actions',
  description: 'List actions (tasks) in Hive',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { workspaceId, projectId, limit } = context.propsValue as unknown as {
      workspaceId: string; projectId?: string; limit?: number
    }
    const params = new URLSearchParams({ workspaceId })
    if (projectId) params.set('projectId', projectId)
    if (limit) params.set('limit', String(limit))
    return hiveRequest(context.auth as unknown as string, `/actions?${params.toString()}`)
  },
})

const getActionAction = createAction({
  name: 'get_action',
  displayName: 'Get Action',
  description: 'Get a specific action by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Action ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    return hiveRequest(context.auth as unknown as string, `/actions/${id}`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId: string }
    return hiveRequest(context.auth as unknown as string, `/projects?workspaceId=${workspaceId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Hive API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /actions)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return hiveRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const actionCreatedTrigger = createTrigger({
  name: 'action_created',
  displayName: 'Action Created',
  description: 'Triggers when a new action is created in Hive',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
  },
  sampleData: {
    id: 'action_123',
    title: 'New task',
    workspaceId: 'ws_abc',
    createdAt: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId: string }
    const token = context.auth as unknown as string
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const res = (await hiveRequest(token, `/actions?workspaceId=${workspaceId}&sort=-createdAt&limit=100`)) as {
      actions?: Array<Record<string, unknown>>
    }
    const actions = res.actions || (Array.isArray(res) ? res : [])
    const newItems = lastPoll
      ? actions.filter((a: Record<string, unknown>) => {
          const createdAt = a.createdAt as string
          return createdAt && new Date(createdAt).getTime() > new Date(lastPoll).getTime()
        })
      : actions
    await context.store.put('lastPoll', new Date().toISOString())
    return newItems
  },
})

const actionCompletedTrigger = createTrigger({
  name: 'action_completed',
  displayName: 'Action Completed',
  description: 'Triggers when an action is completed in Hive',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
  },
  sampleData: {
    id: 'action_123',
    title: 'Done task',
    status: 'completed',
    completedAt: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { workspaceId } = context.propsValue as unknown as { workspaceId: string }
    const token = context.auth as unknown as string
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const res = (await hiveRequest(token, `/actions?workspaceId=${workspaceId}&status=completed&sort=-completedAt&limit=100`)) as {
      actions?: Array<Record<string, unknown>>
    }
    const actions = res.actions || (Array.isArray(res) ? res : [])
    const newItems = lastPoll
      ? actions.filter((a: Record<string, unknown>) => {
          const completedAt = a.completedAt as string
          return completedAt && new Date(completedAt).getTime() > new Date(lastPoll).getTime()
        })
      : actions
    await context.store.put('lastPoll', new Date().toISOString())
    return newItems
  },
})

export const hive = createPiece({
  displayName: 'Hive',
  description: 'Project management and collaboration platform',
  logoUrl: 'https://weavz.io/integrations/hive.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Hive API key',
    required: true,
  }),
  actions: [createActionAction, listActionsAction, getActionAction, listProjectsAction, customApiCallAction],
  triggers: [actionCreatedTrigger, actionCompletedTrigger],
})
