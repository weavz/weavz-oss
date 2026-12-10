import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://tasks.googleapis.com/tasks/v1'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function tasksRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Tasks API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listTaskListsAction = createAction({
  name: 'list_task_lists',
  displayName: 'List Task Lists',
  description: 'List all task lists for the authenticated user',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { maxResults, pageToken } = context.propsValue as unknown as { maxResults?: number; pageToken?: string }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 20) })
    if (pageToken) params.set('pageToken', pageToken)
    return tasksRequest(token, `/users/@me/lists?${params}`)
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List all tasks in a specific task list',
  requireAuth: true,
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
    showCompleted: Property.Checkbox({ displayName: 'Show Completed', required: false, defaultValue: true }),
    showHidden: Property.Checkbox({ displayName: 'Show Hidden', required: false, defaultValue: false }),
    dueMin: Property.ShortText({ displayName: 'Due After', description: 'RFC 3339 timestamp', required: false }),
    dueMax: Property.ShortText({ displayName: 'Due Before', description: 'RFC 3339 timestamp', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { taskListId, maxResults, showCompleted, showHidden, dueMin, dueMax, pageToken } = context.propsValue as unknown as {
      taskListId: string; maxResults?: number; showCompleted?: boolean; showHidden?: boolean; dueMin?: string; dueMax?: string; pageToken?: string
    }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 100) })
    if (showCompleted !== undefined) params.set('showCompleted', String(showCompleted))
    if (showHidden !== undefined) params.set('showHidden', String(showHidden))
    if (dueMin) params.set('dueMin', dueMin)
    if (dueMax) params.set('dueMax', dueMax)
    if (pageToken) params.set('pageToken', pageToken)
    return tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks?${params}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in a task list',
  requireAuth: true,
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    due: Property.ShortText({ displayName: 'Due Date', description: 'RFC 3339 timestamp (e.g., 2024-01-01T00:00:00.000Z)', required: false }),
    parent: Property.ShortText({ displayName: 'Parent Task ID', description: 'Create as subtask under this task', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { taskListId, title, notes, due, parent } = context.propsValue as unknown as {
      taskListId: string; title: string; notes?: string; due?: string; parent?: string
    }
    const task: Record<string, unknown> = { title }
    if (notes) task.notes = notes
    if (due) task.due = due
    const params = new URLSearchParams()
    if (parent) params.set('parent', parent)
    const qs = params.toString() ? `?${params}` : ''
    return tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks${qs}`, 'POST', task)
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update an existing task',
  requireAuth: true,
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    due: Property.ShortText({ displayName: 'Due Date', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Needs Action', value: 'needsAction' },
        { label: 'Completed', value: 'completed' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { taskListId, taskId, title, notes, due, status } = context.propsValue as unknown as {
      taskListId: string; taskId: string; title?: string; notes?: string; due?: string; status?: string
    }
    const patch: Record<string, unknown> = {}
    if (title) patch.title = title
    if (notes !== undefined) patch.notes = notes
    if (due) patch.due = due
    if (status) patch.status = status
    return tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks/${taskId}`, 'PATCH', patch)
  },
})

const completeTaskAction = createAction({
  name: 'complete_task',
  displayName: 'Complete Task',
  description: 'Mark a task as completed',
  requireAuth: true,
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { taskListId, taskId } = context.propsValue as unknown as { taskListId: string; taskId: string }
    return tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks/${taskId}`, 'PATCH', {
      status: 'completed',
    })
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a task from a task list',
  requireAuth: true,
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { taskListId, taskId } = context.propsValue as unknown as { taskListId: string; taskId: string }
    await tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks/${taskId}`, 'DELETE')
    return { success: true, deletedTaskId: taskId }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Tasks API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const newTaskTrigger = createTrigger({
  name: 'new_task',
  displayName: 'New Task',
  description: 'Triggers when a new task is created',
  props: {
    taskListId: Property.ShortText({ displayName: 'Task List ID', required: true, defaultValue: '@default' }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'task123', title: 'Buy groceries', status: 'needsAction', updated: '2024-01-01T00:00:00.000Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const { taskListId } = context.propsValue as unknown as { taskListId: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    const params = new URLSearchParams({
      updatedMin: lastPoll,
      showCompleted: 'true',
      showHidden: 'true',
      maxResults: '100',
    })
    const result = await tasksRequest(token, `/lists/${encodeURIComponent(taskListId)}/tasks?${params}`) as { items?: any[] }
    const now = new Date().toISOString()
    await context.store.put('lastPoll', now)
    return result.items ?? []
  },
})

export const googleTasks = createPiece({
  displayName: 'Google Tasks',
  description: 'Manage tasks and to-do lists with Google Tasks',
  logoUrl: 'https://weavz.io/integrations/google-tasks.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/tasks'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listTaskListsAction,
    listTasksAction,
    createTaskAction,
    updateTaskAction,
    completeTaskAction,
    deleteTaskAction,
    customApiCallAction,
  ],
  triggers: [newTaskTrigger],
})
