import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// ClickUp — Manage tasks, projects, and teams
// ============================================================================

// --- Auth ---

const clickupAuth = PieceAuth.OAuth2({
  displayName: 'ClickUp OAuth2',
  required: true,
  authUrl: 'https://app.clickup.com/api',
  tokenUrl: 'https://api.clickup.com/api/v2/oauth/token',
  scope: [],
})

// --- Helpers ---

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function clickupRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const res = await fetch(`https://api.clickup.com/api/v2${path}`, {
    method,
    headers: {
      'Authorization': token,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json()
  if (!res.ok) throw new Error(`ClickUp API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

/** Page-based pagination for ClickUp tasks (max items capped) */
async function clickupPaginatedTasks(token: string, path: string, maxItems = 200): Promise<any[]> {
  const results: any[] = []
  let page = 0
  while (results.length < maxItems) {
    const sep = path.includes('?') ? '&' : '?'
    const data = await clickupRequest(token, `${path}${sep}page=${page}`)
    const tasks = data.tasks || []
    results.push(...tasks)
    if (tasks.length === 0 || data.last_page) break
    page++
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const statusDropdown = Property.Dropdown({
  displayName: 'Status',
  required: false,
  refreshers: ['list'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const listId = ctx?.input?.list as string
    if (!token || !listId) return { disabled: true, placeholder: 'Select list first', options: [] }
    const data = await clickupRequest(token, `/list/${listId}`)
    const statuses = data.statuses || []
    return {
      disabled: false,
      options: statuses.map((s: any) => ({ label: s.status, value: s.status })),
    }
  },
} as any)

const customFieldDropdown = Property.Dropdown({
  displayName: 'Custom Field',
  required: false,
  refreshers: ['list'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const listId = ctx?.input?.list as string
    if (!token || !listId) return { disabled: true, placeholder: 'Select list first', options: [] }
    const data = await clickupRequest(token, `/list/${listId}/field`)
    const fields = data.fields || []
    return {
      disabled: false,
      options: fields.map((f: any) => ({ label: f.name, value: f.id })),
    }
  },
} as any)

const workspaceDropdown = Property.Dropdown({
  displayName: 'Workspace',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect ClickUp first', options: [] }
    const data = await clickupRequest(token, '/team')
    const teams = data.teams || []
    return {
      disabled: false,
      options: teams.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const spaceDropdown = Property.Dropdown({
  displayName: 'Space',
  required: true,
  refreshers: ['workspace'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const workspaceId = ctx?.input?.workspace as string
    if (!token || !workspaceId) return { disabled: true, placeholder: 'Select workspace first', options: [] }
    const data = await clickupRequest(token, `/team/${workspaceId}/space?archived=false`)
    const spaces = data.spaces || []
    return {
      disabled: false,
      options: spaces.map((s: any) => ({ label: s.name, value: s.id })),
    }
  },
} as any)

const listDropdown = Property.Dropdown({
  displayName: 'List',
  required: true,
  refreshers: ['space'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const spaceId = ctx?.input?.space as string
    if (!token || !spaceId) return { disabled: true, placeholder: 'Select space first', options: [] }

    const allLists: { label: string; value: string }[] = []

    // Fetch folders and their lists
    const foldersData = await clickupRequest(token, `/space/${spaceId}/folder?archived=false`)
    const folders = foldersData.folders || []
    for (const folder of folders) {
      const folderLists = folder.lists || []
      for (const list of folderLists) {
        allLists.push({ label: `${folder.name} / ${list.name}`, value: list.id })
      }
    }

    // Fetch folderless lists
    const folderlessData = await clickupRequest(token, `/space/${spaceId}/list?archived=false`)
    const folderlessLists = folderlessData.lists || []
    for (const list of folderlessLists) {
      allLists.push({ label: list.name, value: list.id })
    }

    return { disabled: false, options: allLists }
  },
} as any)

const taskDropdown = Property.Dropdown({
  displayName: 'Task',
  required: true,
  refreshers: ['list'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const listId = ctx?.input?.list as string
    if (!token || !listId) return { disabled: true, placeholder: 'Select list first', options: [] }
    const tasks = await clickupPaginatedTasks(token, `/list/${listId}/task?archived=false`, 200)
    return {
      disabled: false,
      options: tasks.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Tasks (5)
// ============================================================================

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in a ClickUp list',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
    list: listDropdown,
    name: Property.ShortText({ displayName: 'Task Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    assignees: Property.ShortText({ displayName: 'Assignees', description: 'Comma-separated user IDs', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'Urgent', value: '1' },
        { label: 'High', value: '2' },
        { label: 'Normal', value: '3' },
        { label: 'Low', value: '4' },
      ] },
    }),
    status_dropdown: statusDropdown,
    status: Property.ShortText({ displayName: 'Status', description: 'Status name (used in code mode)', required: false }),
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'Due date as Unix timestamp in milliseconds or ISO date string', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag names', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { list, name, description, assignees, priority, status_dropdown, status, due_date, tags } = context.propsValue as any
    const body: Record<string, unknown> = { name }
    if (description) body.description = description
    if (assignees) body.assignees = assignees.split(',').map((id: string) => Number(id.trim()))
    if (priority) body.priority = Number(priority)
    const resolvedStatus = status_dropdown || status
    if (resolvedStatus) body.status = resolvedStatus
    if (due_date) {
      const ms = Number(due_date)
      body.due_date = isNaN(ms) ? String(new Date(due_date).getTime()) : String(ms)
    }
    if (tags) body.tags = tags.split(',').map((t: string) => t.trim())
    return clickupRequest(token, `/list/${list}/task`, 'POST', body)
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update an existing ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
    name: Property.ShortText({ displayName: 'Task Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workspace: { ...workspaceDropdown, required: false } as any,
    space: { ...spaceDropdown, required: false } as any,
    list: { ...listDropdown, required: false } as any,
    status_dropdown: statusDropdown,
    status: Property.ShortText({ displayName: 'Status', description: 'Status name (used in code mode)', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'Urgent', value: '1' },
        { label: 'High', value: '2' },
        { label: 'Normal', value: '3' },
        { label: 'Low', value: '4' },
      ] },
    }),
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'Due date as Unix timestamp in milliseconds or ISO date string', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id, name, description, status_dropdown, status, priority, due_date } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (name !== undefined && name !== '') body.name = name
    if (description !== undefined && description !== '') body.description = description
    const resolvedStatus = status_dropdown || status
    if (resolvedStatus !== undefined && resolvedStatus !== '') body.status = resolvedStatus
    if (priority) body.priority = Number(priority)
    if (due_date !== undefined && due_date !== '') {
      const ms = Number(due_date)
      body.due_date = isNaN(ms) ? String(new Date(due_date).getTime()) : String(ms)
    }
    return clickupRequest(token, `/task/${task_id}`, 'PUT', body)
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get details of a specific ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id } = context.propsValue as any
    return clickupRequest(token, `/task/${task_id}`)
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id } = context.propsValue as any
    return clickupRequest(token, `/task/${task_id}`, 'DELETE')
  },
})

const createSubtaskAction = createAction({
  name: 'create_subtask',
  displayName: 'Create Subtask',
  description: 'Create a subtask under a parent task',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
    list: listDropdown,
    task: taskDropdown,
    parent_task_id: Property.ShortText({ displayName: 'Parent Task ID', description: 'Parent task ID (used in code mode)', required: false }),
    name: Property.ShortText({ displayName: 'Subtask Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { task, parent_task_id, list, name, description } = context.propsValue as any
    const parentId = task || parent_task_id
    if (!parentId) throw new Error('Either task (dropdown) or parent_task_id must be provided')
    const body: Record<string, unknown> = { name, parent: parentId }
    if (description) body.description = description
    return clickupRequest(token, `/list/${list}/task`, 'POST', body)
  },
})

// ============================================================================
// Actions — Comments (2)
// ============================================================================

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
    comment_text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id, comment_text } = context.propsValue as any
    return clickupRequest(token, `/task/${task_id}/comment`, 'POST', { comment_text })
  },
})

const getCommentsAction = createAction({
  name: 'get_comments',
  displayName: 'Get Comments',
  description: 'Get all comments on a ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id } = context.propsValue as any
    const data = await clickupRequest(token, `/task/${task_id}/comment`)
    return data.comments || []
  },
})

// ============================================================================
// Actions — Lists & Tasks Queries (3)
// ============================================================================

const getListTasksAction = createAction({
  name: 'get_list_tasks',
  displayName: 'Get List Tasks',
  description: 'Get all tasks in a ClickUp list',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
    list: listDropdown,
    statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated status names to filter', required: false }),
    assignees: Property.ShortText({ displayName: 'Assignees', description: 'Comma-separated assignee IDs', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const token = getToken(context)
    const { list, statuses, assignees, limit } = context.propsValue as any
    let path = `/list/${list}/task?archived=false`
    if (statuses) {
      const statusList = statuses.split(',').map((s: string) => s.trim())
      for (const s of statusList) {
        path += `&statuses[]=${encodeURIComponent(s)}`
      }
    }
    if (assignees) {
      const assigneeList = assignees.split(',').map((a: string) => a.trim())
      for (const a of assigneeList) {
        path += `&assignees[]=${encodeURIComponent(a)}`
      }
    }
    return clickupPaginatedTasks(token, path, limit ?? 100)
  },
})

const getSpacesAction = createAction({
  name: 'get_spaces',
  displayName: 'Get Spaces',
  description: 'Get all spaces in a ClickUp workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const data = await clickupRequest(token, `/team/${workspace}/space?archived=false`)
    return data.spaces || []
  },
})

const getListsAction = createAction({
  name: 'get_lists',
  displayName: 'Get Lists',
  description: 'Get all lists in a ClickUp space (including foldered and folderless)',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { space } = context.propsValue as any
    const allLists: any[] = []

    // Fetch folders and their lists
    const foldersData = await clickupRequest(token, `/space/${space}/folder?archived=false`)
    const folders = foldersData.folders || []
    for (const folder of folders) {
      const folderLists = folder.lists || []
      for (const list of folderLists) {
        allLists.push({ ...list, folder_name: folder.name })
      }
    }

    // Fetch folderless lists
    const folderlessData = await clickupRequest(token, `/space/${space}/list?archived=false`)
    const folderlessLists = folderlessData.lists || []
    allLists.push(...folderlessLists)

    return allLists
  },
})

// ============================================================================
// Actions — Custom Fields (2)
// ============================================================================

const getCustomFieldsAction = createAction({
  name: 'get_custom_fields',
  displayName: 'Get Custom Fields',
  description: 'Get custom fields for a ClickUp list',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
    list: listDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { list } = context.propsValue as any
    const data = await clickupRequest(token, `/list/${list}/field`)
    return data.fields || []
  },
})

const setCustomFieldAction = createAction({
  name: 'set_custom_field',
  displayName: 'Set Custom Field',
  description: 'Set a custom field value on a ClickUp task',
  requireAuth: true,
  props: {
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'ClickUp task ID', required: true }),
    workspace: workspaceDropdown,
    space: spaceDropdown,
    list: listDropdown,
    custom_field: customFieldDropdown,
    field_id: Property.ShortText({ displayName: 'Field ID', description: 'Custom field ID (used in code mode)', required: false }),
    value: Property.ShortText({ displayName: 'Value', description: 'Field value — format depends on field type', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { task_id, custom_field, field_id, value } = context.propsValue as any
    const resolvedFieldId = custom_field || field_id
    if (!resolvedFieldId) throw new Error('Either custom_field (dropdown) or field_id must be provided')
    return clickupRequest(token, `/task/${task_id}/field/${resolvedFieldId}`, 'POST', { value })
  },
})

// ============================================================================
// Actions — List Management (1)
// ============================================================================

const createListAction = createAction({
  name: 'create_list',
  displayName: 'Create List',
  description: 'Create a new list in a ClickUp space',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    space: spaceDropdown,
    name: Property.ShortText({ displayName: 'List Name', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { space, name } = context.propsValue as any
    return clickupRequest(token, `/space/${space}/list`, 'POST', { name })
  },
})

// ============================================================================
// Actions — Workspace Tasks (1)
// ============================================================================

const getWorkspaceTasksAction = createAction({
  name: 'get_workspace_tasks',
  displayName: 'Get Workspace Tasks',
  description: 'Get tasks across an entire ClickUp workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    assignees: Property.ShortText({ displayName: 'Assignees', description: 'Comma-separated assignee IDs', required: false }),
    statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated status names to filter', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const token = getToken(context)
    const { workspace, assignees, statuses, limit } = context.propsValue as any
    let basePath = `/team/${workspace}/task?archived=false`
    if (assignees) {
      const assigneeList = assignees.split(',').map((a: string) => a.trim())
      for (const a of assigneeList) {
        basePath += `&assignees[]=${encodeURIComponent(a)}`
      }
    }
    if (statuses) {
      const statusList = statuses.split(',').map((s: string) => s.trim())
      for (const s of statusList) {
        basePath += `&statuses[]=${encodeURIComponent(s)}`
      }
    }
    const cap = limit ?? 100
    const results: any[] = []
    let page = 0
    while (results.length < cap) {
      const data = await clickupRequest(token, `${basePath}&page=${page}`)
      const tasks = data.tasks || []
      results.push(...tasks)
      if (tasks.length === 0 || data.last_page) break
      page++
    }
    return results.slice(0, cap)
  },
})

// ============================================================================
// Actions — Time Entries (1)
// ============================================================================

const getTimeEntriesAction = createAction({
  name: 'get_time_entries',
  displayName: 'Get Time Entries',
  description: 'Get time tracking entries for a ClickUp workspace',
  requireAuth: true,
  props: {
    workspace: workspaceDropdown,
    task_id: Property.ShortText({ displayName: 'Task ID', description: 'Filter by task ID (optional)', required: false }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'Unix timestamp in milliseconds', required: false }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'Unix timestamp in milliseconds', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { workspace, task_id, start_date, end_date } = context.propsValue as any
    const params = new URLSearchParams()
    if (start_date) params.set('start_date', start_date)
    if (end_date) params.set('end_date', end_date)
    const qs = params.toString()
    const path = `/team/${workspace}/time_entries${qs ? `?${qs}` : ''}`
    const data = await clickupRequest(token, path)
    const entries = data.data || []
    if (task_id) {
      return entries.filter((e: any) => e.task?.id === task_id)
    }
    return entries
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ClickUp API',
  requireAuth: true,
  props: {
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
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /api/v2, e.g. /task/abc123', required: true }),
    body: Property.LongText({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.LongText({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params) {
      try {
        const parsed = JSON.parse(query_params)
        const params = new URLSearchParams(parsed)
        fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
      } catch {
        throw new Error('Invalid JSON in query parameters')
      }
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      try {
        parsedBody = JSON.parse(body)
      } catch {
        throw new Error('Invalid JSON in request body')
      }
    }
    return clickupRequest(token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (5 — polling)
// ============================================================================

const taskCreatedTrigger = createTrigger({
  name: 'task_created',
  displayName: 'Task Created',
  description: 'Triggers when a new task is created in a workspace',
  type: TriggerStrategy.POLLING,
  props: {
    workspace: workspaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(new Date(lastPoll).getTime())

    const data = await clickupRequest(token, `/team/${workspace}/task?order_by=created&reverse=true&date_created_gt=${lastPollUnix}&page=0`)
    await context.store.put('lastPoll', new Date().toISOString())

    return data.tasks || []
  },
})

const taskUpdatedTrigger = createTrigger({
  name: 'task_updated',
  displayName: 'Task Updated',
  description: 'Triggers when a task is updated in a workspace',
  type: TriggerStrategy.POLLING,
  props: {
    workspace: workspaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(new Date(lastPoll).getTime())

    const data = await clickupRequest(token, `/team/${workspace}/task?order_by=updated&reverse=true&date_updated_gt=${lastPollUnix}&page=0`)
    await context.store.put('lastPoll', new Date().toISOString())

    return data.tasks || []
  },
})

const taskStatusChangedTrigger = createTrigger({
  name: 'task_status_changed',
  displayName: 'Task Status Changed',
  description: 'Triggers when a task status changes in a workspace',
  type: TriggerStrategy.POLLING,
  props: {
    workspace: workspaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    await context.store.put('statusMap', '{}')
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
    await context.store.delete('statusMap')
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(new Date(lastPoll).getTime())

    const data = await clickupRequest(token, `/team/${workspace}/task?order_by=updated&reverse=true&date_updated_gt=${lastPollUnix}&page=0`)
    const tasks = data.tasks || []
    await context.store.put('lastPoll', new Date().toISOString())

    // Load stored status map
    const storedRaw = (await context.store.get('statusMap')) as string || '{}'
    const statusMap: Record<string, string> = JSON.parse(storedRaw)

    const changed: any[] = []
    for (const task of tasks) {
      const currentStatus = task.status?.status || ''
      const previousStatus = statusMap[task.id]
      if (previousStatus !== undefined && previousStatus !== currentStatus) {
        changed.push({ ...task, previous_status: previousStatus })
      }
      statusMap[task.id] = currentStatus
    }

    await context.store.put('statusMap', JSON.stringify(statusMap))
    return changed
  },
})

const taskCommentPostedTrigger = createTrigger({
  name: 'task_comment_posted',
  displayName: 'Task Comment Posted',
  description: 'Triggers when a new comment is posted on a task in a workspace',
  type: TriggerStrategy.POLLING,
  props: {
    workspace: workspaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const lastPollUnix = String(new Date(lastPoll).getTime())
    const lastPollDate = new Date(lastPoll)

    // Fetch 10 most recently updated tasks to check for new comments
    const data = await clickupRequest(token, `/team/${workspace}/task?order_by=updated&reverse=true&date_updated_gt=${lastPollUnix}&page=0&subtasks=true`)
    const tasks = (data.tasks || []).slice(0, 10)
    await context.store.put('lastPoll', new Date().toISOString())

    const newComments: any[] = []
    for (const task of tasks) {
      try {
        const commentsData = await clickupRequest(token, `/task/${task.id}/comment`)
        const comments = commentsData.comments || []
        for (const comment of comments) {
          const commentDate = new Date(Number(comment.date))
          if (commentDate > lastPollDate) {
            newComments.push({ ...comment, task_id: task.id, task_name: task.name })
          }
        }
      } catch {
        // Skip tasks where comment fetch fails
      }
    }

    return newComments
  },
})

const taskDeletedTrigger = createTrigger({
  name: 'task_deleted',
  displayName: 'Task Deleted',
  description: 'Triggers when a task is deleted from a workspace (approximate — compares known tasks)',
  type: TriggerStrategy.POLLING,
  props: {
    workspace: workspaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    // Store initial set of known task IDs
    const token = getToken(context)
    const { workspace } = context.propsValue as any
    const data = await clickupRequest(token, `/team/${workspace}/task?page=0&archived=false`)
    const taskIds = (data.tasks || []).map((t: any) => t.id)
    await context.store.put('knownTaskIds', JSON.stringify(taskIds))
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
    await context.store.delete('knownTaskIds')
  },
  async run(context) {
    const token = getToken(context)
    const { workspace } = context.propsValue as any

    // Load known task IDs
    const storedRaw = (await context.store.get('knownTaskIds')) as string || '[]'
    const knownTaskIds: string[] = JSON.parse(storedRaw)

    // Fetch current tasks
    const results: any[] = []
    let page = 0
    while (true) {
      const data = await clickupRequest(token, `/team/${workspace}/task?page=${page}&archived=false`)
      const tasks = data.tasks || []
      results.push(...tasks)
      if (tasks.length === 0 || data.last_page) break
      page++
      if (results.length > 1000) break // Safety cap
    }

    const currentTaskIds = new Set(results.map((t: any) => t.id))
    await context.store.put('lastPoll', new Date().toISOString())

    // Find deleted tasks (in known set but not in current set)
    const deletedIds = knownTaskIds.filter((id: string) => !currentTaskIds.has(id))
    const deletedTasks = deletedIds.map((id: string) => ({ id, deleted: true }))

    // Update known set to current
    await context.store.put('knownTaskIds', JSON.stringify(Array.from(currentTaskIds)))

    return deletedTasks
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const clickup = createPiece({
  displayName: 'ClickUp',
  description: 'Manage tasks, projects, and teams with ClickUp',
  logoUrl: 'https://weavz.io/integrations/clickup.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: clickupAuth,
  actions: [
    createTaskAction,
    updateTaskAction,
    getTaskAction,
    deleteTaskAction,
    createSubtaskAction,
    addCommentAction,
    getCommentsAction,
    getListTasksAction,
    getSpacesAction,
    getListsAction,
    getCustomFieldsAction,
    setCustomFieldAction,
    createListAction,
    getWorkspaceTasksAction,
    getTimeEntriesAction,
    customApiCallAction,
  ],
  triggers: [
    taskCreatedTrigger,
    taskUpdatedTrigger,
    taskStatusChangedTrigger,
    taskCommentPostedTrigger,
    taskDeletedTrigger,
  ],
})
