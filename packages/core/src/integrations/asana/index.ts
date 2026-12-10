import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Asana — Work management platform for teams
// ============================================================================

const BASE_URL = 'https://app.asana.com/api/1.0'

async function asanaRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify({ data: body }) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Asana API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

/** Capped pagination for Asana dropdowns (max 200 items) */
async function asanaPaginatedFetch(token: string, path: string): Promise<any[]> {
  const MAX_PAGES = 2
  const LIMIT = 100
  const results: any[] = []
  let nextOffset: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const offsetParam = nextOffset ? `&offset=${nextOffset}` : ''
    const resp = await asanaRequest(token, `${path}${sep}limit=${LIMIT}${offsetParam}`)
    const items = resp.data || []
    results.push(...items)
    nextOffset = resp.next_page?.offset
    if (!nextOffset || items.length < LIMIT) break
  }
  return results
}

// --- Shared Dropdowns ---

const workspaceDropdown = Property.Dropdown({
  displayName: 'Workspace',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Asana first', options: [] }
    const workspaces = await asanaPaginatedFetch(token, '/workspaces')
    return {
      disabled: false,
      options: workspaces.map((w: any) => ({ label: w.name, value: w.gid })),
    }
  },
} as any)

const projectDropdown = Property.Dropdown({
  displayName: 'Project',
  required: true,
  refreshers: ['workspace'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const workspaceGid = ctx?.input?.workspace as string
    if (!token || !workspaceGid) return { disabled: true, placeholder: 'Select workspace first', options: [] }
    const projects = await asanaPaginatedFetch(token, `/workspaces/${workspaceGid}/projects`)
    return {
      disabled: false,
      options: projects.map((p: any) => ({ label: p.name, value: p.gid })),
    }
  },
} as any)

const projectDropdownOptional = { ...projectDropdown, required: false } as any

const assigneeDropdown = Property.Dropdown({
  displayName: 'Assignee',
  required: false,
  refreshers: ['workspace'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const workspaceGid = ctx?.input?.workspace as string
    if (!token || !workspaceGid) return { disabled: true, placeholder: 'Select workspace first', options: [] }
    const users = await asanaPaginatedFetch(token, `/workspaces/${workspaceGid}/users`)
    return {
      disabled: false,
      options: users.map((u: any) => ({ label: u.name, value: u.gid })),
    }
  },
} as any)

// --- Actions ---

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in Asana',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    name: Property.ShortText({ displayName: 'Task Name', required: true }),
    workspaceId: Property.ShortText({ displayName: 'Workspace GID', description: 'Workspace GID (code-mode)', required: false }),
    project: projectDropdownOptional,
    projects: Property.ShortText({ displayName: 'Project GIDs', description: 'Comma-separated project GIDs (code-mode)', required: false }),
    assignee_dropdown: assigneeDropdown,
    assignee: Property.ShortText({ displayName: 'Assignee', description: 'Assignee GID or email (code-mode)', required: false }),
    due_on: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const { name, workspace, workspaceId, project, projects, assignee_dropdown, assignee, due_on, notes } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedWorkspace = workspace || workspaceId
    const body: Record<string, unknown> = { name, workspace: resolvedWorkspace }
    const resolvedProject = project || projects
    if (resolvedProject) {
      body.projects = resolvedProject.includes(',')
        ? resolvedProject.split(',').map((p: string) => p.trim())
        : [resolvedProject]
    }
    const resolvedAssignee = assignee_dropdown || assignee
    if (resolvedAssignee) body.assignee = resolvedAssignee
    if (due_on) body.due_on = due_on
    if (notes) body.notes = notes
    return asanaRequest(token, '/tasks', 'POST', body)
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List tasks in a project',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    project: projectDropdown,
    projectId: Property.ShortText({ displayName: 'Project GID', description: 'Project GID (code-mode)', required: false }),
    opt_fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return', required: false, defaultValue: 'name,completed,assignee,due_on,created_at' }),
  },
  async run(context) {
    const { project, projectId, opt_fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedProject = project || projectId
    const params = new URLSearchParams({ project: resolvedProject })
    if (opt_fields) params.set('opt_fields', opt_fields)
    return asanaRequest(token, `/tasks?${params}`)
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get task details by ID',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task GID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return asanaRequest(token, `/tasks/${taskId}`)
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update an existing task',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task GID', required: true }),
    name: Property.ShortText({ displayName: 'Task Name', required: false }),
    completed: Property.Checkbox({ displayName: 'Completed', required: false }),
    workspace: { ...workspaceDropdown, required: false, description: 'Select workspace to enable assignee dropdown' } as any,
    assignee_dropdown: assigneeDropdown,
    assignee: Property.ShortText({ displayName: 'Assignee', description: 'Assignee GID or email (code-mode)', required: false }),
    due_on: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const { taskId, name, completed, assignee_dropdown, assignee, due_on, notes } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = {}
    if (name !== undefined && name !== '') body.name = name
    if (completed !== undefined) body.completed = completed
    const resolvedAssignee = assignee_dropdown || assignee
    if (resolvedAssignee) body.assignee = resolvedAssignee
    if (due_on !== undefined && due_on !== '') body.due_on = due_on
    if (notes !== undefined && notes !== '') body.notes = notes
    return asanaRequest(token, `/tasks/${taskId}`, 'PUT', body)
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a task',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task GID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const { taskId, text } = context.propsValue as any
    const token = (context.auth as any).access_token
    return asanaRequest(token, `/tasks/${taskId}/stories`, 'POST', { text })
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects in a workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    workspaceId: Property.ShortText({ displayName: 'Workspace GID', description: 'Workspace GID (code-mode)', required: false }),
  },
  async run(context) {
    const { workspace, workspaceId } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedWorkspace = workspace || workspaceId
    return asanaRequest(token, `/projects?workspace=${resolvedWorkspace}`)
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a new project in a workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    workspaceId: Property.ShortText({ displayName: 'Workspace GID', description: 'Workspace GID (code-mode)', required: false }),
    name: Property.ShortText({ displayName: 'Project Name', required: true }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    color: Property.ShortText({ displayName: 'Color', description: 'Color name (e.g. light-green, dark-blue)', required: false }),
  },
  async run(context) {
    const { workspace, workspaceId, name, notes, color } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedWorkspace = workspace || workspaceId
    const body: Record<string, unknown> = { workspace: resolvedWorkspace, name }
    if (notes) body.notes = notes
    if (color) body.color = color
    return asanaRequest(token, '/projects', 'POST', body)
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search tasks or projects in a workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    workspaceId: Property.ShortText({ displayName: 'Workspace GID', description: 'Workspace GID (code-mode)', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    resource_type: Property.StaticDropdown({
      displayName: 'Resource Type', required: false, defaultValue: 'task',
      options: { options: [
        { label: 'Task', value: 'task' },
        { label: 'Project', value: 'project' },
      ]},
    }),
  },
  async run(context) {
    const { workspace, workspaceId, query, resource_type } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedWorkspace = workspace || workspaceId
    const params = new URLSearchParams({ query })
    if (resource_type) params.set('resource_type', resource_type)
    return asanaRequest(token, `/workspaces/${resolvedWorkspace}/typeahead?${params}`)
  },
})

const assignTaskAction = createAction({
  name: 'assign_task',
  displayName: 'Assign Task',
  description: 'Assign a task to a user',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task GID', required: true }),
    workspace: workspaceDropdown,
    assignee_dropdown: assigneeDropdown,
    assignee: Property.ShortText({ displayName: 'Assignee', description: 'User GID or email (code-mode)', required: false }),
  },
  async run(context) {
    const { taskId, assignee_dropdown, assignee } = context.propsValue as any
    const token = (context.auth as any).access_token
    const resolvedAssignee = assignee_dropdown || assignee
    return asanaRequest(token, `/tasks/${taskId}`, 'PUT', { assignee: resolvedAssignee })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Asana API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tasks/12345)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return asanaRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newTaskTrigger = createTrigger({
  name: 'new_task',
  displayName: 'New Task',
  description: 'Triggers when a new task is created in a project',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    project: projectDropdown,
    projectId: Property.ShortText({ displayName: 'Project GID', description: 'Project GID (code-mode)', required: false }),
  },
  sampleData: { data: { gid: '12345', name: 'Sample Task', completed: false, created_at: '2025-01-01T00:00:00.000Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { project, projectId } = context.propsValue as any
    const resolvedProject = project || projectId
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      project: resolvedProject,
      opt_fields: 'name,completed,assignee,due_on,created_at',
      'created_at.after': lastPoll,
    })
    const result = await asanaRequest(token, `/tasks?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const tasks = result.data || []
    return tasks.map((task: Record<string, unknown>) => ({ ...task, _triggerEvent: 'new_task' }))
  },
})

const taskCompletedTrigger = createTrigger({
  name: 'task_completed',
  displayName: 'Task Completed',
  description: 'Triggers when a task is completed in a project',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    project: projectDropdown,
    projectId: Property.ShortText({ displayName: 'Project GID', description: 'Project GID (code-mode)', required: false }),
  },
  sampleData: { data: { gid: '12345', name: 'Sample Task', completed: true, completed_at: '2025-01-01T00:00:00.000Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { project, projectId } = context.propsValue as any
    const resolvedProject = project || projectId
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      project: resolvedProject,
      completed_since: lastPoll,
      opt_fields: 'name,completed,completed_at,assignee,due_on,created_at',
    })
    const result = await asanaRequest(token, `/tasks?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const tasks = (result.data || []).filter((t: any) => t.completed)
    return tasks.map((task: Record<string, unknown>) => ({ ...task, _triggerEvent: 'task_completed' }))
  },
})

// --- Piece ---

export const asana = createPiece({
  displayName: 'Asana',
  description: 'Work management platform for teams to organize, track, and manage projects and tasks',
  logoUrl: 'https://weavz.io/integrations/asana.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Asana OAuth2',
    required: true,
    authUrl: 'https://app.asana.com/-/oauth_authorize',
    tokenUrl: 'https://app.asana.com/-/oauth_token',
    scope: ['default'],
  }),
  actions: [
    createTaskAction, listTasksAction, getTaskAction, updateTaskAction,
    addCommentAction, listProjectsAction, createProjectAction,
    searchAction, assignTaskAction, customApiCallAction,
  ],
  triggers: [newTaskTrigger, taskCompletedTrigger],
})
