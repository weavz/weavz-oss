import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ClockifyAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>
type RequestBody = JsonObject | unknown[]
type ClockifyContext = {
  auth?: unknown
  propsValue: JsonObject
  payload?: unknown
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<unknown>
    delete(key: string): Promise<unknown>
  }
}

const BASE_URL = 'https://api.clockify.me/api/v1'

// Official Clockify docs checked 2026-06-20:
// https://docs.clockify.me/ (OpenAPI 3.0.1, info.version v1)
// https://clockify.me/help/administration/api-webhook-settings
// https://clockify.me/help/getting-started/clockify-api-overview
// https://brand.cake.com/clockify-2/

const authMarkdown = `
## Clockify API key setup

Create a Clockify API key from Profile settings > Advanced > API keys and paste it here.

Clockify API keys are sent as the \`X-Api-Key\` request header. Free plan workspaces are limited to 30 API requests per hour per workspace.
`

export const clockifyAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Clockify API key. Sent as the X-Api-Key request header.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await clockifyRequest(getAuth(auth), '/user')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Clockify API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): ClockifyAuth {
  if (typeof auth === 'string') return { apiKey: auth.trim() }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: JsonObject }).props
    : auth as JsonObject | undefined
  const apiKey = value?.apiKey ?? value?.secret_text
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Clockify API key is required.')
  return { apiKey: apiKey.trim() }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function cleanBody(body: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const items = value.filter(hasValue)
      if (items.length) cleaned[key] = items
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function addParam(params: URLSearchParams, key: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) params.append(key, String(item))
    }
    return
  }
  if (hasValue(value)) params.set(key, String(value))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) addParam(params, key, value)
  const query = params.toString()
  if (!query) return path
  return `${path}${path.includes('?') ? '&' : '?'}${query}`
}

function parseBody(text: string): unknown {
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function errorMessage(parsed: unknown, text: string, response: Response): string {
  const object = objectValue(parsed)
  const nestedError = objectValue(object?.error)
  const message = object?.message ?? object?.description ?? nestedError?.message ?? object?.error ?? text
  return String(message || response.statusText)
}

async function clockifyRequest(
  auth: ClockifyAuth,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: JsonObject,
): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Clockify API path must start with /')
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Api-Key': auth.apiKey,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  const parsed = parseBody(text)
  if (!response.ok) throw new Error(`Clockify API error (${response.status}): ${errorMessage(parsed, text, response)}`)
  return parsed
}

async function clockifyListRequest(
  auth: ClockifyAuth,
  path: string,
  queryParams?: JsonObject,
  pagination?: { page?: unknown; pageSize?: unknown },
): Promise<JsonObject> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Api-Key': auth.apiKey,
    },
  })

  const text = await response.text()
  const parsed = parseBody(text)
  if (!response.ok) throw new Error(`Clockify API error (${response.status}): ${errorMessage(parsed, text, response)}`)

  const lastPageHeader = response.headers.get('Last-Page')
  return {
    data: parsed,
    pagination: cleanBody({
      page: pagination?.page,
      pageSize: pagination?.pageSize,
      lastPage: lastPageHeader === null ? undefined : lastPageHeader.toLowerCase() === 'true',
    }),
  }
}

async function currentUserId(auth: ClockifyAuth): Promise<string> {
  const user = await clockifyRequest(auth, '/user')
  const userId = objectValue(user)?.id
  if (!hasValue(userId)) throw new Error('Clockify current user response did not include an id.')
  return String(userId)
}

function pageQuery(props: JsonObject, pageSizeKey: 'page-size' | 'pageSize' = 'page-size'): JsonObject {
  return cleanBody({
    page: props.page,
    [pageSizeKey]: props.pageSize,
  })
}

function workspacePath(workspaceId: unknown, suffix = ''): string {
  return `/workspaces/${encodeSegment(String(workspaceId))}${suffix}`
}

function firstString(object: JsonObject | undefined, keys: string[]): string {
  for (const key of keys) {
    const value = object?.[key]
    if (hasValue(value)) return String(value)
  }
  return ''
}

function webhookBody(context: ClockifyContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function webhookEvent(body: JsonObject): string {
  return firstString(body, ['webhookEvent', 'event', 'eventType', 'type'])
}

function webhookSourceId(body: JsonObject): string {
  const data = objectValue(body.data)
  return firstString(body, ['sourceId', 'entityId', 'timeEntryId', 'projectId', 'taskId', 'id'])
    || firstString(data, ['sourceId', 'entityId', 'timeEntryId', 'projectId', 'taskId', 'id'])
}

function webhookTimestamp(body: JsonObject): string {
  return firstString(body, ['timestamp', 'occurredAt', 'createdAt', 'updatedAt'])
}

function webhookDedupeKey(body: JsonObject): string {
  const event = webhookEvent(body) || 'webhook'
  const sourceId = webhookSourceId(body) || JSON.stringify(body).slice(0, 120)
  const timestamp = webhookTimestamp(body)
  return `clockify:${event}:${sourceId}:${timestamp}`
}

function filterWebhook(body: JsonObject, props: { webhookEvent?: string; sourceId?: string; workspaceId?: string; userId?: string }): boolean {
  if (props.webhookEvent && webhookEvent(body) !== props.webhookEvent) return false
  if (props.sourceId && webhookSourceId(body) !== props.sourceId) return false
  if (props.workspaceId && firstString(body, ['workspaceId']) !== props.workspaceId) return false
  if (props.userId && firstString(body, ['userId']) !== props.userId) return false
  return true
}

function webhookHeaders(context: ClockifyContext): JsonObject | undefined {
  return objectValue(objectValue(context.payload)?.headers)
}

function headerMatchesToken(value: unknown, token: string): boolean {
  if (Array.isArray(value)) return value.some(item => headerMatchesToken(item, token))
  if (!hasValue(value)) return false
  const text = String(value).trim()
  return text === token || text === `Bearer ${token}` || text.split(/[,\s]+/).includes(token)
}

function webhookTokenVerified(context: ClockifyContext, token: unknown): boolean | undefined {
  if (!hasValue(token)) return undefined
  const headers = webhookHeaders(context)
  if (!headers) return false
  return Object.values(headers).some(value => headerMatchesToken(value, String(token)))
}

function webhookSource(props: JsonObject): { triggerSourceType: string; triggerSource: string[]; filterSourceId?: string } {
  const candidates = [
    { key: 'projectId', type: 'PROJECT_ID' },
    { key: 'userId', type: 'USER_ID' },
    { key: 'taskId', type: 'TASK_ID' },
  ]
  for (const candidate of candidates) {
    const value = props[candidate.key]
    if (hasValue(value)) return { triggerSourceType: candidate.type, triggerSource: [String(value)], filterSourceId: String(value) }
  }
  return { triggerSourceType: 'WORKSPACE_ID', triggerSource: [String(props.workspaceId)] }
}

function webhookResponseObject(response: unknown): JsonObject | undefined {
  const responseObject = objectValue(response)
  return objectValue(responseObject?.webhook) ?? responseObject
}

const workspaceIdProp = Property.ShortText({
  displayName: 'Workspace ID',
  description: 'Clockify workspace ID.',
  required: true,
})

const projectIdProp = Property.ShortText({
  displayName: 'Project ID',
  required: true,
})

const taskIdProp = Property.ShortText({
  displayName: 'Task ID',
  required: true,
})

const timeEntryIdProp = Property.ShortText({
  displayName: 'Time Entry ID',
  required: true,
})

const pageProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
}

const managedWebhookProps = {
  workspaceId: workspaceIdProp,
  projectId: Property.ShortText({ displayName: 'Project ID', description: 'Optional project source filter for the Clockify webhook.', required: false }),
  userId: Property.ShortText({ displayName: 'User ID', description: 'Optional user source filter for the Clockify webhook.', required: false }),
  taskId: Property.ShortText({ displayName: 'Task ID', description: 'Optional task source filter for the Clockify webhook.', required: false }),
  requireClockifyToken: Property.Checkbox({
    displayName: 'Require Clockify Token',
    description: 'Only emit events when the webhook request includes the token returned by Clockify during webhook registration.',
    required: false,
    defaultValue: true,
  }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Clockify API key with a minimal authenticated request.',
  requireAuth: true,
  props: {},
  async run(context) {
    return clockifyRequest(getAuth(context.auth), '/user')
  },
})

const getCurrentUserAction = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the currently authenticated Clockify user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return clockifyRequest(getAuth(context.auth), '/user')
  },
})

const listWorkspacesAction = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Clockify workspaces available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return clockifyRequest(getAuth(context.auth), '/workspaces')
  },
})

const getWorkspaceAction = createAction({
  name: 'get_workspace',
  displayName: 'Get Workspace',
  description: 'Get a Clockify workspace by ID.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(getAuth(context.auth), workspacePath(props.workspaceId))
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Clockify users in a workspace with optional status and search filters.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    email: Property.ShortText({ displayName: 'Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'ACTIVE' },
          { label: 'Inactive', value: 'INACTIVE' },
          { label: 'Pending', value: 'PENDING' },
        ],
      },
    }),
    memberships: Property.StaticDropdown({
      displayName: 'Memberships',
      required: false,
      options: {
        options: [
          { label: 'All', value: 'ALL' },
          { label: 'Only Project Members', value: 'PROJECT' },
          { label: 'No Project Membership', value: 'NONE' },
        ],
      },
    }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, '/users'),
      cleanBody({
        ...pageQuery(props),
        email: props.email,
        name: props.name,
        status: props.status,
        memberships: props.memberships,
      }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List Clockify clients in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, '/clients'),
      cleanBody({ ...pageQuery(props), name: props.name, archived: props.archived }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Clockify projects in a workspace with common filters.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    billable: Property.Checkbox({ displayName: 'Billable', required: false }),
    hydrated: Property.Checkbox({ displayName: 'Hydrated', description: 'Include additional project fields when supported by Clockify.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, '/projects'),
      cleanBody({
        ...pageQuery(props),
        name: props.name,
        archived: props.archived,
        billable: props.billable,
        hydrated: props.hydrated,
      }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a Clockify project by ID.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    projectId: projectIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(getAuth(context.auth), workspacePath(props.workspaceId, `/projects/${encodeSegment(String(props.projectId))}`))
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List tasks for a Clockify project.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    projectId: projectIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    active: Property.Checkbox({ displayName: 'Active', description: 'Filter to active tasks when true, or completed tasks when false.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, `/projects/${encodeSegment(String(props.projectId))}/tasks`),
      cleanBody({ ...pageQuery(props), name: props.name, 'is-active': props.active }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a Clockify project task by ID.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    projectId: projectIdProp,
    taskId: taskIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, `/projects/${encodeSegment(String(props.projectId))}/tasks/${encodeSegment(String(props.taskId))}`),
    )
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a task on a Clockify project.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    projectId: projectIdProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    assigneeIds: Property.Array({ displayName: 'Assignee User IDs', required: false }),
    estimate: Property.ShortText({ displayName: 'Estimate', description: 'Clockify duration value, for example PT1H30M.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'ACTIVE' },
          { label: 'Done', value: 'DONE' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = cleanBody({
      name: props.name,
      assigneeIds: props.assigneeIds,
      estimate: props.estimate,
      status: props.status,
    })
    return clockifyRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, `/projects/${encodeSegment(String(props.projectId))}/tasks`),
      'POST',
      body,
    )
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Clockify tags in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, '/tags'),
      cleanBody({ ...pageQuery(props), name: props.name, archived: props.archived }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const listTimeEntriesAction = createAction({
  name: 'list_time_entries',
  displayName: 'List Time Entries',
  description: 'List time entries for a Clockify user in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    userId: Property.ShortText({ displayName: 'User ID', description: 'Clockify user ID. Omit to use the API key owner.', required: false }),
    description: Property.ShortText({ displayName: 'Description Search', required: false }),
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 lower bound.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 upper bound.', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: false }),
    tagIds: Property.Array({ displayName: 'Tag IDs', required: false }),
    projectRequired: Property.Checkbox({ displayName: 'Project Required', required: false }),
    taskRequired: Property.Checkbox({ displayName: 'Task Required', required: false }),
    hydrated: Property.Checkbox({ displayName: 'Hydrated', required: false }),
    inProgress: Property.Checkbox({ displayName: 'In Progress', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const auth = getAuth(context.auth)
    const userId = hasValue(props.userId) ? String(props.userId) : await currentUserId(auth)
    return clockifyListRequest(
      auth,
      workspacePath(props.workspaceId, `/user/${encodeSegment(userId)}/time-entries`),
      cleanBody({
        ...pageQuery(props),
        description: props.description,
        start: props.start,
        end: props.end,
        project: props.projectId,
        task: props.taskId,
        tags: props.tagIds,
        'project-required': props.projectRequired,
        'task-required': props.taskRequired,
        hydrated: props.hydrated,
        'in-progress': props.inProgress,
      }),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const getTimeEntryAction = createAction({
  name: 'get_time_entry',
  displayName: 'Get Time Entry',
  description: 'Get a specific Clockify time entry in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    timeEntryId: timeEntryIdProp,
    hydrated: Property.Checkbox({ displayName: 'Hydrated', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, `/time-entries/${encodeSegment(String(props.timeEntryId))}`),
      'GET',
      undefined,
      cleanBody({ hydrated: props.hydrated }),
    )
  },
})

function timeEntryBody(props: JsonObject, defaultStart?: string): JsonObject {
  return cleanBody({
    start: props.start ?? defaultStart,
    end: props.end,
    billable: props.billable,
    description: props.description,
    projectId: props.projectId,
    taskId: props.taskId,
    tagIds: props.tagIds,
    type: props.type,
  })
}

const timeEntryWriteProps = {
  description: Property.ShortText({ displayName: 'Description', required: false }),
  projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  taskId: Property.ShortText({ displayName: 'Task ID', required: false }),
  tagIds: Property.Array({ displayName: 'Tag IDs', required: false }),
  billable: Property.Checkbox({ displayName: 'Billable', required: false }),
  type: Property.StaticDropdown({
    displayName: 'Type',
    required: false,
    options: {
      options: [
        { label: 'Regular', value: 'REGULAR' },
        { label: 'Break', value: 'BREAK' },
      ],
    },
  }),
}

const createTimeEntryAction = createAction({
  name: 'create_time_entry',
  displayName: 'Create Time Entry',
  description: 'Create a completed Clockify time entry.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 start time.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 end time.', required: true }),
    ...timeEntryWriteProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(getAuth(context.auth), workspacePath(props.workspaceId, '/time-entries'), 'POST', timeEntryBody(props))
  },
})

const updateTimeEntryAction = createAction({
  name: 'update_time_entry',
  displayName: 'Update Time Entry',
  description: 'Update an existing Clockify time entry.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    timeEntryId: timeEntryIdProp,
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 start time. Clockify requires this when updating a time entry.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 end time.', required: false }),
    ...timeEntryWriteProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, `/time-entries/${encodeSegment(String(props.timeEntryId))}`),
      'PUT',
      timeEntryBody(props),
    )
  },
})

const startTimerAction = createAction({
  name: 'start_timer',
  displayName: 'Start Timer',
  description: 'Start a Clockify timer by creating an in-progress time entry.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 start time. Defaults to the current time.', required: false }),
    ...timeEntryWriteProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = timeEntryBody(props, new Date().toISOString())
    if (hasValue(body.end)) throw new Error('start_timer creates an in-progress entry and must not include an end time.')
    return clockifyRequest(getAuth(context.auth), workspacePath(props.workspaceId, '/time-entries'), 'POST', body)
  },
})

const stopTimerAction = createAction({
  name: 'stop_timer',
  displayName: 'Stop Timer',
  description: 'Stop the currently running Clockify timer for a user in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    userId: Property.ShortText({ displayName: 'User ID', description: 'Clockify user ID. Omit to use the API key owner.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 stop time. Defaults to the current time.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const auth = getAuth(context.auth)
    const userId = hasValue(props.userId) ? String(props.userId) : await currentUserId(auth)
    return clockifyRequest(
      auth,
      workspacePath(props.workspaceId, `/user/${encodeSegment(userId)}/time-entries`),
      'PATCH',
      { end: props.end ?? new Date().toISOString() },
    )
  },
})

const listRunningTimeEntriesAction = createAction({
  name: 'list_running_time_entries',
  displayName: 'List Running Time Entries',
  description: 'List in-progress Clockify time entries in a workspace.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clockifyListRequest(
      getAuth(context.auth),
      workspacePath(props.workspaceId, '/time-entries/status/in-progress'),
      pageQuery(props),
      { page: props.page, pageSize: props.pageSize },
    )
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive parsed Clockify webhook payloads from a manually configured Clockify webhook. Signature verification is not performed because this trigger receives parsed JSON payloads and Clockify signing details are not part of the public API spec.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    webhookEvent: Property.ShortText({ displayName: 'Webhook Event', description: 'Optional Clockify webhookEvent or event value to accept, for example NEW_TIME_ENTRY.', required: false }),
    sourceId: Property.ShortText({ displayName: 'Source ID', description: 'Optional sourceId, entityId, timeEntryId, projectId, taskId, or id to accept.', required: false }),
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
  },
  sampleData: {
    webhookEvent: 'NEW_TIMER_STARTED',
    sourceId: '64c777ddd3fcab07cfbb210c',
    workspaceId: '64a687e29ae1f428e7ebe303',
    userId: '5a0ab5acb07987125438b60f',
    timestamp: '2026-06-20T12:00:00Z',
    timeEntry: {
      id: '64c777ddd3fcab07cfbb210c',
      description: 'Customer call',
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { webhookEvent?: string; sourceId?: string; workspaceId?: string; userId?: string }
    const body = webhookBody(context as unknown as ClockifyContext)
    if (!Object.keys(body).length || !filterWebhook(body, props)) return []
    return [{
      ...body,
      _dedupe_key: webhookDedupeKey(body),
      _signature_verification: 'not_performed_parsed_payload',
    }]
  },
})

function createManagedWebhookTrigger(config: {
  name: string
  displayName: string
  description: string
  webhookEvent: string
  storeKey: string
  sampleData: JsonObject
}) {
  const webhookIdKey = `${config.storeKey}WebhookId`
  const webhookTokenKey = `${config.storeKey}WebhookToken`

  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: `${config.description} The trigger creates a Clockify webhook and compares the returned Clockify token with incoming webhook headers when token checking is enabled.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: managedWebhookProps,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonObject
      const source = webhookSource(props)
      const response = webhookResponseObject(await clockifyRequest(
        getAuth(context.auth),
        workspacePath(props.workspaceId, '/webhooks'),
        'POST',
        {
          name: `Weavz ${config.displayName}`.slice(0, 30),
          url: context.webhookUrl,
          webhookEvent: config.webhookEvent,
          triggerSourceType: source.triggerSourceType,
          triggerSource: source.triggerSource,
        },
      ))
      const webhookId = firstString(response, ['id', 'webhookId'])
      if (!webhookId) throw new Error('Clockify webhook creation response did not include an id.')
      await context.store.put(webhookIdKey, webhookId)
      const authToken = firstString(response, ['authToken', 'token'])
      if (authToken) await context.store.put(webhookTokenKey, authToken)
      else await context.store.delete(webhookTokenKey)
    },
    async onDisable(context) {
      const props = context.propsValue as JsonObject
      const webhookId = await context.store.get(webhookIdKey)
      if (hasValue(webhookId) && hasValue(props.workspaceId)) {
        try {
          await clockifyRequest(
            getAuth(context.auth),
            workspacePath(props.workspaceId, `/webhooks/${encodeSegment(String(webhookId))}`),
            'DELETE',
          )
        } catch {
          // Webhook cleanup should not block disabling a trigger if Clockify already removed it.
        }
      }
      await context.store.delete(webhookIdKey)
      await context.store.delete(webhookTokenKey)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = webhookBody(context as unknown as ClockifyContext)
      if (!Object.keys(body).length) return []

      const source = webhookSource(props)
      if (!filterWebhook(body, {
        webhookEvent: config.webhookEvent,
        sourceId: source.filterSourceId,
        workspaceId: hasValue(props.workspaceId) ? String(props.workspaceId) : undefined,
        userId: hasValue(props.userId) ? String(props.userId) : undefined,
      })) return []

      const storedToken = await context.store.get(webhookTokenKey)
      const tokenVerified = webhookTokenVerified(context as unknown as ClockifyContext, storedToken)
      if (props.requireClockifyToken !== false && tokenVerified !== true) return []

      return [{
        ...body,
        _dedupe_key: webhookDedupeKey(body),
        ...(tokenVerified !== undefined ? { _clockify_token_verified: tokenVerified } : {}),
      }]
    },
  })
}

const newTimeEntryTrigger = createManagedWebhookTrigger({
  name: 'new_time_entry',
  displayName: 'New Time Entry',
  description: 'Triggers when Clockify creates a time entry.',
  webhookEvent: 'NEW_TIME_ENTRY',
  storeKey: 'clockifyNewTimeEntry',
  sampleData: {
    webhookEvent: 'NEW_TIME_ENTRY',
    sourceId: '64c777ddd3fcab07cfbb210c',
    workspaceId: '64a687e29ae1f428e7ebe303',
    userId: '5a0ab5acb07987125438b60f',
    timestamp: '2026-06-20T12:00:00Z',
    timeEntry: { id: '64c777ddd3fcab07cfbb210c', description: 'Customer call' },
  },
})

const newTimerStartedTrigger = createManagedWebhookTrigger({
  name: 'new_timer_started',
  displayName: 'New Timer Started',
  description: 'Triggers when Clockify starts a timer.',
  webhookEvent: 'NEW_TIMER_STARTED',
  storeKey: 'clockifyNewTimerStarted',
  sampleData: {
    webhookEvent: 'NEW_TIMER_STARTED',
    sourceId: '64c777ddd3fcab07cfbb210c',
    workspaceId: '64a687e29ae1f428e7ebe303',
    userId: '5a0ab5acb07987125438b60f',
    timestamp: '2026-06-20T12:00:00Z',
    timeEntry: { id: '64c777ddd3fcab07cfbb210c', description: 'Timer started' },
  },
})

const newTaskTrigger = createManagedWebhookTrigger({
  name: 'new_task',
  displayName: 'New Task',
  description: 'Triggers when Clockify creates a task.',
  webhookEvent: 'NEW_TASK',
  storeKey: 'clockifyNewTask',
  sampleData: {
    webhookEvent: 'NEW_TASK',
    sourceId: '64c777ddd3fcab07cfbb210d',
    workspaceId: '64a687e29ae1f428e7ebe303',
    timestamp: '2026-06-20T12:00:00Z',
    task: { id: '64c777ddd3fcab07cfbb210d', name: 'QA pass' },
  },
})

export const clockify = createPiece({
  displayName: 'Clockify',
  description: 'Track time, inspect workspaces, projects, tasks, tags, users, timers, and time entries with Clockify.',
  logoUrl: 'https://clockify.me/downloads/clockify_logo_primary_black_margin.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: clockifyAuth,
  actions: [
    validateConnectionAction,
    getCurrentUserAction,
    listWorkspacesAction,
    getWorkspaceAction,
    listUsersAction,
    listClientsAction,
    listProjectsAction,
    getProjectAction,
    listTasksAction,
    getTaskAction,
    createTaskAction,
    listTagsAction,
    listTimeEntriesAction,
    getTimeEntryAction,
    createTimeEntryAction,
    updateTimeEntryAction,
    startTimerAction,
    stopTimerAction,
    listRunningTimeEntriesAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    newTimeEntryTrigger,
    newTimerStartedTrigger,
    newTaskTrigger,
  ],
})
