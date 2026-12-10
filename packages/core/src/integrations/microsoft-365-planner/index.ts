import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type Store = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'

const plannerAuth = PieceAuth.OAuth2({
  displayName: 'Microsoft 365 Planner OAuth2',
  required: true,
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  scope: ['offline_access', 'User.Read', 'Group.Read.All', 'Tasks.ReadWrite'],
})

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
  return search ? `${path}${path.includes('?') ? '&' : '?'}${search}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function graphRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject, etag?: string): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Microsoft Graph path must start with /.')
  const response = await fetch(`${GRAPH_BASE}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Microsoft Graph access token')}`,
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      ...(etag ? { 'If-Match': etag } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function requireConfirm(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function recordsFrom(data: unknown): JsonObject[] {
  if (Array.isArray(data)) return data.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const object = objectValue(data)
  const value = object?.value ?? object?.tasks ?? object?.plans ?? object?.buckets
  return Array.isArray(value) ? value.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function recordVersion(record: JsonObject): string {
  return String(record['@odata.etag'] ?? record.lastModifiedDateTime ?? record.createdDateTime ?? record.title ?? JSON.stringify(record))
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

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Microsoft 365 groups that can contain basic Planner plans.',
  requireAuth: true,
  props: {
    filter: Property.ShortText({ displayName: 'OData Filter', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, '/groups', 'GET', undefined, compact({ $filter: props.filter, $search: props.search, $top: props.top }))
  },
})

const listPlansAction = createAction({
  name: 'list_plans',
  displayName: 'List Plans',
  description: 'List Planner plans owned by a Microsoft 365 group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return graphRequest(context.auth, `/groups/${encodeURIComponent(groupId)}/planner/plans`)
  },
})

const getPlanAction = createAction({
  name: 'get_plan',
  displayName: 'Get Plan',
  description: 'Get a Planner plan by ID.',
  requireAuth: true,
  props: { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  async run(context) {
    const { planId } = context.propsValue as { planId: string }
    return graphRequest(context.auth, `/planner/plans/${encodeURIComponent(planId)}`)
  },
})

const getPlanDetailsAction = createAction({
  name: 'get_plan_details',
  displayName: 'Get Plan Details',
  description: 'Get Planner plan details such as category descriptions and shared-with data.',
  requireAuth: true,
  props: { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  async run(context) {
    const { planId } = context.propsValue as { planId: string }
    return graphRequest(context.auth, `/planner/plans/${encodeURIComponent(planId)}/details`)
  },
})

const createPlanAction = createAction({
  name: 'create_plan',
  displayName: 'Create Plan',
  description: 'Create a basic Planner plan in a Microsoft 365 group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, '/planner/plans', 'POST', {
      title: props.title,
      container: { containerId: props.groupId, type: 'group' },
    })
  },
})

const updatePlanAction = createAction({
  name: 'update_plan',
  displayName: 'Update Plan',
  description: 'Update a Planner plan title. Requires the latest plan ETag.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', description: 'Use the @odata.etag value from Get Plan.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, `/planner/plans/${encodeURIComponent(String(props.planId))}`, 'PATCH', { title: props.title }, undefined, String(props.etag))
  },
})

const listBucketsAction = createAction({
  name: 'list_buckets',
  displayName: 'List Buckets',
  description: 'List buckets in a Planner plan.',
  requireAuth: true,
  props: { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  async run(context) {
    const { planId } = context.propsValue as { planId: string }
    return graphRequest(context.auth, `/planner/plans/${encodeURIComponent(planId)}/buckets`)
  },
})

const getBucketAction = createAction({
  name: 'get_bucket',
  displayName: 'Get Bucket',
  description: 'Get a Planner bucket by ID.',
  requireAuth: true,
  props: { bucketId: Property.ShortText({ displayName: 'Bucket ID', required: true }) },
  async run(context) {
    const { bucketId } = context.propsValue as { bucketId: string }
    return graphRequest(context.auth, `/planner/buckets/${encodeURIComponent(bucketId)}`)
  },
})

const createBucketAction = createAction({
  name: 'create_bucket',
  displayName: 'Create Bucket',
  description: 'Create a Planner bucket in a plan.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    orderHint: Property.ShortText({ displayName: 'Order Hint', required: false, defaultValue: ' !' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, '/planner/buckets', 'POST', compact({ planId: props.planId, name: props.name, orderHint: props.orderHint ?? ' !' }))
  },
})

const updateBucketAction = createAction({
  name: 'update_bucket',
  displayName: 'Update Bucket',
  description: 'Update a Planner bucket. Requires the latest bucket ETag.',
  requireAuth: true,
  props: {
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    orderHint: Property.ShortText({ displayName: 'Order Hint', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, `/planner/buckets/${encodeURIComponent(String(props.bucketId))}`, 'PATCH', compact({ name: props.name, orderHint: props.orderHint }), undefined, String(props.etag))
  },
})

const deleteBucketAction = createAction({
  name: 'delete_bucket',
  displayName: 'Delete Bucket',
  description: 'Delete one exact Planner bucket. Requires the latest bucket ETag and confirmation.',
  requireAuth: true,
  props: {
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this bucket.')
    return graphRequest(context.auth, `/planner/buckets/${encodeURIComponent(String(props.bucketId))}`, 'DELETE', undefined, undefined, String(props.etag))
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Planner tasks by plan, bucket, assigned user, or current user.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: false }),
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: false }),
    userId: Property.ShortText({ displayName: 'Assigned User ID', required: false }),
    mine: Property.Checkbox({ displayName: 'My Tasks', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.planId) return graphRequest(context.auth, `/planner/plans/${encodeURIComponent(String(props.planId))}/tasks`)
    if (props.bucketId) return graphRequest(context.auth, `/planner/buckets/${encodeURIComponent(String(props.bucketId))}/tasks`)
    if (props.userId) return graphRequest(context.auth, `/users/${encodeURIComponent(String(props.userId))}/planner/tasks`)
    if (props.mine) return graphRequest(context.auth, '/me/planner/tasks')
    throw new Error('Provide Plan ID, Bucket ID, Assigned User ID, or My Tasks.')
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a Planner task by ID.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(taskId)}`)
  },
})

const getTaskDetailsAction = createAction({
  name: 'get_task_details',
  displayName: 'Get Task Details',
  description: 'Get Planner task details such as description, references, and checklist.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(taskId)}/details`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Planner task in a plan.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: false }),
    dueDateTime: Property.ShortText({ displayName: 'Due Date Time', description: 'ISO 8601 date/time.', required: false }),
    startDateTime: Property.ShortText({ displayName: 'Start Date Time', required: false }),
    percentComplete: Property.Number({ displayName: 'Percent Complete', required: false }),
    assignments: Property.Json({ displayName: 'Assignments', description: 'Planner assignments object keyed by user ID.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, '/planner/tasks', 'POST', compact({ ...objectValue(props.additionalFields), planId: props.planId, title: props.title, bucketId: props.bucketId, dueDateTime: props.dueDateTime, startDateTime: props.startDateTime, percentComplete: props.percentComplete, assignments: objectValue(props.assignments) }))
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Planner task. Requires the latest task ETag.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: false }),
    dueDateTime: Property.ShortText({ displayName: 'Due Date Time', required: false }),
    startDateTime: Property.ShortText({ displayName: 'Start Date Time', required: false }),
    percentComplete: Property.Number({ displayName: 'Percent Complete', required: false }),
    assignments: Property.Json({ displayName: 'Assignments', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(String(props.taskId))}`, 'PATCH', compact({ ...objectValue(props.additionalFields), title: props.title, bucketId: props.bucketId, dueDateTime: props.dueDateTime, startDateTime: props.startDateTime, percentComplete: props.percentComplete, assignments: objectValue(props.assignments) }), undefined, String(props.etag))
  },
})

const moveTaskAction = createAction({
  name: 'move_task',
  displayName: 'Move Task',
  description: 'Move a Planner task to another bucket. Requires the latest task ETag.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
    bucketId: Property.ShortText({ displayName: 'Destination Bucket ID', required: true }),
    orderHint: Property.ShortText({ displayName: 'Order Hint', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(String(props.taskId))}`, 'PATCH', compact({ bucketId: props.bucketId, orderHint: props.orderHint }), undefined, String(props.etag))
  },
})

const updateTaskDetailsAction = createAction({
  name: 'update_task_details',
  displayName: 'Update Task Details',
  description: 'Update Planner task details such as description, checklist, preview type, and references. Requires the latest details ETag.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    etag: Property.ShortText({ displayName: 'Details ETag', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    checklist: Property.Json({ displayName: 'Checklist', required: false }),
    references: Property.Json({ displayName: 'References', required: false }),
    previewType: Property.ShortText({ displayName: 'Preview Type', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(String(props.taskId))}/details`, 'PATCH', compact({ ...objectValue(props.additionalFields), description: props.description, checklist: objectValue(props.checklist), references: objectValue(props.references), previewType: props.previewType }), undefined, String(props.etag))
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete one exact Planner task. Requires the latest task ETag and confirmation.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    etag: Property.ShortText({ displayName: 'ETag', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this task.')
    return graphRequest(context.auth, `/planner/tasks/${encodeURIComponent(String(props.taskId))}`, 'DELETE', undefined, undefined, String(props.etag))
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Group Members',
  description: 'List members of the Microsoft 365 group that owns a Planner plan.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return graphRequest(context.auth, `/groups/${encodeURIComponent(groupId)}/members`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Microsoft Graph Planner API call. DELETE requests require confirmation and an optional ETag.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Graph path such as /planner/tasks/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    etag: Property.ShortText({ displayName: 'ETag', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm DELETE', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.method === 'DELETE') requireConfirm(props.confirmDelete, 'Enable Confirm DELETE before sending a DELETE request.')
    return graphRequest(context.auth, String(props.path), String(props.method), objectValue(props.body), objectValue(props.query), hasValue(props.etag) ? String(props.etag) : undefined)
  },
})

const taskChangedTrigger = createTrigger({
  name: 'new_or_updated_task',
  displayName: 'New or Updated Task',
  description: 'Poll Planner tasks in a plan, bucket, assigned user, or current user and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: false }),
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: false }),
    userId: Property.ShortText({ displayName: 'Assigned User ID', required: false }),
    mine: Property.Checkbox({ displayName: 'My Tasks', required: false }),
  },
  sampleData: { id: 'task-id', title: 'Review sprint board', lastModifiedDateTime: '2026-06-21T10:00:00Z', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('taskState', {})
  },
  async onDisable(context) {
    await context.store.delete('taskState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const props = ctx.propsValue
    let path = ''
    if (props.planId) path = `/planner/plans/${encodeURIComponent(String(props.planId))}/tasks`
    else if (props.bucketId) path = `/planner/buckets/${encodeURIComponent(String(props.bucketId))}/tasks`
    else if (props.userId) path = `/users/${encodeURIComponent(String(props.userId))}/planner/tasks`
    else if (props.mine) path = '/me/planner/tasks'
    else throw new Error('Provide Plan ID, Bucket ID, Assigned User ID, or My Tasks.')
    const data = await graphRequest(ctx.auth, path)
    return emitChanges(ctx.store, 'taskState', recordsFrom(data), 'microsoft-365-planner:task')
  },
})

const bucketChangedTrigger = createTrigger({
  name: 'new_or_updated_bucket',
  displayName: 'New or Updated Bucket',
  description: 'Poll buckets in a Planner plan and emit created or changed buckets after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
  },
  sampleData: { id: 'bucket-id', name: 'In progress', '@odata.etag': 'W/"etag"', _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('bucketState', {})
  },
  async onDisable(context) {
    await context.store.delete('bucketState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const data = await graphRequest(ctx.auth, `/planner/plans/${encodeURIComponent(String(ctx.propsValue.planId))}/buckets`)
    return emitChanges(ctx.store, 'bucketState', recordsFrom(data), 'microsoft-365-planner:bucket')
  },
})

export const microsoft365Planner = createPiece({
  displayName: 'Microsoft 365 Planner',
  description: 'Manage Microsoft Planner groups, plans, buckets, tasks, task details, assignments, and polling triggers through Microsoft Graph.',
  logoUrl: 'https://weavz.io/integrations/microsoft-365-planner.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: plannerAuth,
  actions: [
    listGroupsAction,
    listPlansAction,
    getPlanAction,
    getPlanDetailsAction,
    createPlanAction,
    updatePlanAction,
    listBucketsAction,
    getBucketAction,
    createBucketAction,
    updateBucketAction,
    deleteBucketAction,
    listTasksAction,
    getTaskAction,
    getTaskDetailsAction,
    createTaskAction,
    updateTaskAction,
    moveTaskAction,
    updateTaskDetailsAction,
    deleteTaskAction,
    listMembersAction,
    customApiCallAction,
  ],
  triggers: [taskChangedTrigger, bucketChangedTrigger],
})
