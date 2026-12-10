import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken, secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type Store = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }

const BASE_URL = 'https://api.todoist.com/api/v1'

const todoistOAuth = PieceAuth.OAuth2({
  displayName: 'Todoist OAuth2',
  required: true,
  authUrl: 'https://app.todoist.com/oauth/authorize',
  tokenUrl: 'https://api.todoist.com/oauth/access_token',
  scope: ['data:read_write', 'data:delete', 'project:delete'],
})

const todoistTokenAuth = PieceAuth.SecretText({
  displayName: 'Todoist API Token',
  description: 'Personal API token from Todoist settings, or an OAuth access token.',
  required: true,
})

function tokenFrom(auth: unknown): string {
  try {
    return oauthAccessToken(auth, 'Todoist OAuth access token')
  } catch {
    return secretTextValue(auth, 'Todoist API token')
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function todoistRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Todoist API path must start with /.')
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenFrom(auth)}`,
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Todoist API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function requireConfirm(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function recordsFrom(data: unknown): JsonObject[] {
  if (Array.isArray(data)) return data.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const object = objectValue(data)
  for (const key of ['results', 'tasks', 'comments', 'projects', 'sections', 'data']) {
    const value = object?.[key]
    if (Array.isArray(value)) return value.filter((item): item is JsonObject => Boolean(objectValue(item)))
  }
  return []
}

function recordVersion(record: JsonObject): string {
  return String(record.updated_at ?? record.added_at ?? record.created_at ?? record.completed_at ?? record.content ?? record.name ?? JSON.stringify(record))
}

async function emitChanges(store: Store, key: string, records: JsonObject[], prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(key)) ?? {}
  const next: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: JsonObject[] = []
  records.forEach((record, index) => {
    const id = String(record.id ?? index)
    const version = recordVersion(record)
    const prior = previous[id]
    next[id] = version
    if (!hasValue(prior) || prior !== version) changed.push({ ...record, _change_type: hasValue(prior) ? 'updated' : 'created', _dedupe_key: `${prefix}:${id}:${version}` })
  })
  await store.put(key, next)
  return Object.keys(previous).length ? changed : []
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List active Todoist projects with cursor pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/projects', 'GET', undefined, compact({ limit: props.limit, cursor: props.cursor }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a Todoist project by ID.',
  requireAuth: true,
  props: { projectId: Property.ShortText({ displayName: 'Project ID', required: true }) },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return todoistRequest(context.auth, `/projects/${encodeURIComponent(projectId)}`)
  },
})

const searchProjectsAction = createAction({
  name: 'search_projects',
  displayName: 'Search Projects',
  description: 'Search Todoist projects by query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/projects/search', 'GET', undefined, compact({ query: props.query, limit: props.limit, cursor: props.cursor }))
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a Todoist project.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    parentId: Property.ShortText({ displayName: 'Parent Project ID', required: false }),
    color: Property.ShortText({ displayName: 'Color', required: false }),
    viewStyle: Property.StaticDropdown({ displayName: 'View Style', required: false, options: { options: [{ label: 'List', value: 'list' }, { label: 'Board', value: 'board' }, { label: 'Calendar', value: 'calendar' }] } }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/projects', 'POST', compact({ ...objectValue(props.additionalFields), name: props.name, description: props.description, parent_id: props.parentId, color: props.color, view_style: props.viewStyle }))
  },
})

const updateProjectAction = createAction({
  name: 'update_project',
  displayName: 'Update Project',
  description: 'Update a Todoist project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    color: Property.ShortText({ displayName: 'Color', required: false }),
    viewStyle: Property.StaticDropdown({ displayName: 'View Style', required: false, options: { options: [{ label: 'List', value: 'list' }, { label: 'Board', value: 'board' }, { label: 'Calendar', value: 'calendar' }] } }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}`, 'POST', compact({ ...objectValue(props.additionalFields), name: props.name, description: props.description, color: props.color, view_style: props.viewStyle }))
  },
})

const archiveProjectAction = createAction({
  name: 'archive_project',
  displayName: 'Archive Project',
  description: 'Archive one exact Todoist project. Requires confirmation.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    confirmArchive: Property.Checkbox({ displayName: 'Confirm Archive', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmArchive, 'Enable Confirm Archive before archiving this project.')
    return todoistRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}/archive`, 'POST')
  },
})

const deleteProjectAction = createAction({
  name: 'delete_project',
  displayName: 'Delete Project',
  description: 'Delete one exact Todoist project. Requires confirmation.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this project.')
    return todoistRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}`, 'DELETE')
  },
})

const listSectionsAction = createAction({
  name: 'list_sections',
  displayName: 'List Sections',
  description: 'List Todoist sections, optionally within a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/sections', 'GET', undefined, compact({ project_id: props.projectId, limit: props.limit, cursor: props.cursor }))
  },
})

const createSectionAction = createAction({
  name: 'create_section',
  displayName: 'Create Section',
  description: 'Create a Todoist project section.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    order: Property.Number({ displayName: 'Order', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/sections', 'POST', compact({ project_id: props.projectId, name: props.name, order: props.order }))
  },
})

const updateSectionAction = createAction({
  name: 'update_section',
  displayName: 'Update Section',
  description: 'Update a Todoist section name.',
  requireAuth: true,
  props: {
    sectionId: Property.ShortText({ displayName: 'Section ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, `/sections/${encodeURIComponent(String(props.sectionId))}`, 'POST', { name: props.name })
  },
})

const deleteSectionAction = createAction({
  name: 'delete_section',
  displayName: 'Delete Section',
  description: 'Delete one exact Todoist section. Requires confirmation.',
  requireAuth: true,
  props: {
    sectionId: Property.ShortText({ displayName: 'Section ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this section.')
    return todoistRequest(context.auth, `/sections/${encodeURIComponent(String(props.sectionId))}`, 'DELETE')
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Todoist tasks using project, section, label, ids, or filter parameters.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    sectionId: Property.ShortText({ displayName: 'Section ID', required: false }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Todoist filter query such as today or p1.', required: false }),
    ids: Property.ShortText({ displayName: 'Task IDs', description: 'Comma-separated IDs.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/tasks', 'GET', undefined, compact({ project_id: props.projectId, section_id: props.sectionId, label: props.label, filter: props.filter, ids: props.ids, limit: props.limit, cursor: props.cursor }))
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a Todoist task by ID.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(taskId)}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Todoist task.',
  requireAuth: true,
  props: {
    content: Property.ShortText({ displayName: 'Content', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    sectionId: Property.ShortText({ displayName: 'Section ID', required: false }),
    parentId: Property.ShortText({ displayName: 'Parent Task ID', required: false }),
    dueString: Property.ShortText({ displayName: 'Due String', description: 'Natural-language due date, e.g. tomorrow at 9.', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD or ISO date/time.', required: false }),
    priority: Property.Number({ displayName: 'Priority', description: '1-4, where 4 is very urgent in the API.', required: false }),
    labels: Property.Array({ displayName: 'Labels', required: false }),
    assigneeId: Property.ShortText({ displayName: 'Assignee User ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/tasks', 'POST', compact({ ...objectValue(props.additionalFields), content: props.content, description: props.description, project_id: props.projectId, section_id: props.sectionId, parent_id: props.parentId, due_string: props.dueString, due_date: props.dueDate, priority: props.priority, labels: props.labels, assignee_id: props.assigneeId }))
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update Todoist task content, dates, priority, labels, assignee, and other task fields.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    content: Property.ShortText({ displayName: 'Content', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    dueString: Property.ShortText({ displayName: 'Due String', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', required: false }),
    priority: Property.Number({ displayName: 'Priority', required: false }),
    labels: Property.Array({ displayName: 'Labels', required: false }),
    assigneeId: Property.ShortText({ displayName: 'Assignee User ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`, 'POST', compact({ ...objectValue(props.additionalFields), content: props.content, description: props.description, due_string: props.dueString, due_date: props.dueDate, priority: props.priority, labels: props.labels, assignee_id: props.assigneeId }))
  },
})

const moveTaskAction = createAction({
  name: 'move_task',
  displayName: 'Move Task',
  description: 'Move a Todoist task to another project, section, parent task, or order.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    sectionId: Property.ShortText({ displayName: 'Section ID', required: false }),
    parentId: Property.ShortText({ displayName: 'Parent Task ID', required: false }),
    order: Property.Number({ displayName: 'Order', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}/move`, 'POST', compact({ project_id: props.projectId, section_id: props.sectionId, parent_id: props.parentId, order: props.order }))
  },
})

const closeTaskAction = createAction({
  name: 'close_task',
  displayName: 'Close Task',
  description: 'Close or complete a Todoist task.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(taskId)}/close`, 'POST')
  },
})

const reopenTaskAction = createAction({
  name: 'reopen_task',
  displayName: 'Reopen Task',
  description: 'Reopen a closed Todoist task.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(taskId)}/reopen`, 'POST')
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete one exact Todoist task. Requires confirmation.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this task.')
    return todoistRequest(context.auth, `/tasks/${encodeURIComponent(String(props.taskId))}`, 'DELETE')
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List Todoist comments for a task or project.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/comments', 'GET', undefined, compact({ task_id: props.taskId, project_id: props.projectId, limit: props.limit, cursor: props.cursor }))
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a Todoist comment to a task or project.',
  requireAuth: true,
  props: {
    content: Property.LongText({ displayName: 'Content', required: true }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, '/comments', 'POST', compact({ content: props.content, task_id: props.taskId, project_id: props.projectId }))
  },
})

const updateCommentAction = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update a Todoist comment.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return todoistRequest(context.auth, `/comments/${encodeURIComponent(String(props.commentId))}`, 'POST', { content: props.content })
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete one exact Todoist comment. Requires confirmation.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this comment.')
    return todoistRequest(context.auth, `/comments/${encodeURIComponent(String(props.commentId))}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Todoist API v1 call. DELETE requests require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm DELETE', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.method === 'DELETE') requireConfirm(props.confirmDelete, 'Enable Confirm DELETE before sending a DELETE request.')
    return todoistRequest(context.auth, String(props.path), String(props.method), objectValue(props.body), objectValue(props.query))
  },
})

const taskChangedTrigger = createTrigger({
  name: 'new_or_updated_task',
  displayName: 'New or Updated Task',
  description: 'Poll Todoist tasks and emit created or changed tasks after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'task-id', content: 'Review plan', updated_at: '2026-06-21T10:00:00Z', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('taskState', {})
  },
  async onDisable(context) {
    await context.store.delete('taskState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const data = await todoistRequest(ctx.auth, '/tasks', 'GET', undefined, compact({ project_id: ctx.propsValue.projectId, filter: ctx.propsValue.filter, limit: ctx.propsValue.limit ?? 50 }))
    return emitChanges(ctx.store, 'taskState', recordsFrom(data), 'todoist:task')
  },
})

const commentChangedTrigger = createTrigger({
  name: 'new_or_updated_comment',
  displayName: 'New or Updated Comment',
  description: 'Poll Todoist comments for a task or project and emit created or changed comments after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'comment-id', content: 'Looks good', posted_at: '2026-06-21T10:00:00Z', _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('commentState', {})
  },
  async onDisable(context) {
    await context.store.delete('commentState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const data = await todoistRequest(ctx.auth, '/comments', 'GET', undefined, compact({ task_id: ctx.propsValue.taskId, project_id: ctx.propsValue.projectId, limit: ctx.propsValue.limit ?? 50 }))
    return emitChanges(ctx.store, 'commentState', recordsFrom(data), 'todoist:comment')
  },
})

export const todoist = createPiece({
  displayName: 'Todoist',
  description: 'Manage Todoist projects, sections, tasks, comments, and task polling through the current Todoist API v1.',
  logoUrl: 'https://weavz.io/integrations/todoist.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: [todoistOAuth, todoistTokenAuth],
  actions: [
    listProjectsAction,
    getProjectAction,
    searchProjectsAction,
    createProjectAction,
    updateProjectAction,
    archiveProjectAction,
    deleteProjectAction,
    listSectionsAction,
    createSectionAction,
    updateSectionAction,
    deleteSectionAction,
    listTasksAction,
    getTaskAction,
    createTaskAction,
    updateTaskAction,
    moveTaskAction,
    closeTaskAction,
    reopenTaskAction,
    deleteTaskAction,
    listCommentsAction,
    addCommentAction,
    updateCommentAction,
    deleteCommentAction,
    customApiCallAction,
  ],
  triggers: [taskChangedTrigger, commentChangedTrigger],
})
