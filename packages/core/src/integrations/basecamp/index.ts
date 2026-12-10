import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Basecamp — Project management and team communication platform
// ============================================================================

const API_BASE = 'https://3.basecampapi.com'

async function basecampRequest(token: string, accountId: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${API_BASE}/${accountId}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Basecamp API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createTodoAction = createAction({
  name: 'create_todo',
  displayName: 'Create To-Do',
  description: 'Create a new to-do item in a Basecamp to-do list',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    todolistId: Property.ShortText({ displayName: 'To-Do List ID', required: true }),
    content: Property.ShortText({ displayName: 'Content', description: 'To-do item text', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    assignee_ids: Property.Json({ displayName: 'Assignee IDs', description: 'Array of person IDs (e.g. [123, 456])', required: false }),
    due_on: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD format', required: false }),
  },
  async run(context) {
    const { accountId, projectId, todolistId, content, description, assignee_ids, due_on } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = { content }
    if (description) body.description = description
    if (assignee_ids) body.assignee_ids = assignee_ids
    if (due_on) body.due_on = due_on
    return basecampRequest(token, accountId, `/buckets/${projectId}/todolists/${todolistId}/todos.json`, 'POST', body)
  },
})

const listTodosAction = createAction({
  name: 'list_todos',
  displayName: 'List To-Dos',
  description: 'List to-do items in a to-do list',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    todolistId: Property.ShortText({ displayName: 'To-Do List ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Completed', value: 'completed' },
      ]},
    }),
  },
  async run(context) {
    const { accountId, projectId, todolistId, status } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = status ? `?status=${status}` : ''
    return basecampRequest(token, accountId, `/buckets/${projectId}/todolists/${todolistId}/todos.json${params}`)
  },
})

const createMessageAction = createAction({
  name: 'create_message',
  displayName: 'Create Message',
  description: 'Post a new message to a Basecamp message board',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    boardId: Property.ShortText({ displayName: 'Message Board ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    content: Property.LongText({ displayName: 'Content', required: false }),
  },
  async run(context) {
    const { accountId, projectId, boardId, subject, content } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = { subject }
    if (content) body.content = content
    return basecampRequest(token, accountId, `/buckets/${projectId}/message_boards/${boardId}/messages.json`, 'POST', body)
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List messages in a message board',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    boardId: Property.ShortText({ displayName: 'Message Board ID', required: true }),
  },
  async run(context) {
    const { accountId, projectId, boardId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return basecampRequest(token, accountId, `/buckets/${projectId}/message_boards/${boardId}/messages.json`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in the Basecamp account',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return basecampRequest(token, accountId, '/projects.json')
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Add a comment to any Basecamp recording (to-do, message, etc.)',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    recordingId: Property.ShortText({ displayName: 'Recording ID', description: 'ID of the to-do, message, or other recording', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
  },
  async run(context) {
    const { accountId, projectId, recordingId, content } = context.propsValue as any
    const token = (context.auth as any).access_token
    return basecampRequest(token, accountId, `/buckets/${projectId}/recordings/${recordingId}/comments.json`, 'POST', { content })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Basecamp API',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /projects.json)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { accountId, method, path, body, queryParams } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return basecampRequest(token, accountId, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newTodoTrigger = createTrigger({
  name: 'new_todo',
  displayName: 'New To-Do',
  description: 'Triggers when a new to-do item is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    todolistId: Property.ShortText({ displayName: 'To-Do List ID', required: true }),
  },
  sampleData: { id: 12345, content: 'Sample to-do', completed: false, created_at: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { accountId, projectId, todolistId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const todos = await basecampRequest(token, accountId, `/buckets/${projectId}/todolists/${todolistId}/todos.json`)
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(todos) ? todos : []
    return items
      .filter((t: any) => new Date(t.created_at) > new Date(lastPoll))
      .map((todo: Record<string, unknown>) => ({ ...todo, _triggerEvent: 'new_todo' }))
  },
})

const newCommentTrigger = createTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new comment is added to a recording',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    recordingId: Property.ShortText({ displayName: 'Recording ID', required: true }),
  },
  sampleData: { id: 67890, content: 'Sample comment', created_at: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { accountId, projectId, recordingId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const comments = await basecampRequest(token, accountId, `/buckets/${projectId}/recordings/${recordingId}/comments.json`)
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(comments) ? comments : []
    return items
      .filter((c: any) => new Date(c.created_at) > new Date(lastPoll))
      .map((comment: Record<string, unknown>) => ({ ...comment, _triggerEvent: 'new_comment' }))
  },
})

// --- Piece ---

export const basecamp = createPiece({
  displayName: 'Basecamp',
  description: 'Project management and team communication platform',
  logoUrl: 'https://weavz.io/integrations/basecamp.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Basecamp OAuth2',
    required: true,
    authUrl: 'https://launchpad.37signals.com/authorization/new?type=web_server',
    tokenUrl: 'https://launchpad.37signals.com/authorization/token',
    scope: [],
  }),
  actions: [
    createTodoAction, listTodosAction, createMessageAction,
    listMessagesAction, listProjectsAction, createCommentAction,
    customApiCallAction,
  ],
  triggers: [newTodoTrigger, newCommentTrigger],
})
