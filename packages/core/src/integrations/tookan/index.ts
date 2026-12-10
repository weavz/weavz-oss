import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  baselineState,
  changedItems,
  JsonObject,
  jsonBodyProp,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

const BASE_URL = 'https://api.tookanapp.com/v2'

async function tookanRequest(apiKeyInput: unknown, endpoint: string, body: JsonObject = {}) {
  const apiKey = requiredString(apiKeyInput, 'Tookan API key')
  return requestJson('Tookan', `${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ api_key: apiKey, ...body }),
  })
}

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Tookan tasks using official task filters. Keep date ranges narrow for dispatch operations.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Task date range start, for example 2026-06-22.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Task date range end, for example 2026-06-22.', required: false }),
    jobStatus: Property.Number({ displayName: 'Job Status', required: false }),
    jobType: Property.Number({ displayName: 'Job Type', required: false }),
    body: Property.Json({ displayName: 'Additional Filters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; jobStatus?: number; jobType?: number; body?: unknown }
    return tookanRequest(context.auth, '/get_all_tasks', {
      start_date: props.startDate,
      end_date: props.endDate,
      job_status: props.jobStatus,
      job_type: props.jobType,
      ...parseJsonObject(props.body, 'Additional filters'),
    })
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Fetch one Tookan task by job ID.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    return tookanRequest(context.auth, '/get_task_details', { job_id: (context.propsValue as { jobId: string }).jobId })
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Tookan pickup, delivery, or pickup-and-delivery task. Date/time fields and template metadata must match Tookan requirements.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return tookanRequest(context.auth, '/create_task', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Task body'))
  },
})

const editTaskAction = createAction({
  name: 'edit_task',
  displayName: 'Edit Task',
  description: 'Edit an existing Tookan task. Include job_id plus the fields being changed.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { jobId: string; body?: unknown }
    return tookanRequest(context.auth, '/edit_task', { job_id: props.jobId, ...parseJsonObject(props.body, 'Task body') })
  },
})

const updateTaskStatusAction = createAction({
  name: 'update_task_status',
  displayName: 'Update Task Status',
  description: 'Update Tookan task status, including start/cancel/complete flows represented by Tookan status codes.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    jobStatus: Property.Number({ displayName: 'Job Status', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { jobId: string; jobStatus: number; body?: unknown }
    return tookanRequest(context.auth, '/update_task_status', {
      job_id: props.jobId,
      job_status: props.jobStatus,
      ...parseJsonObject(props.body, 'Additional body fields'),
    })
  },
})

const assignTaskAction = createAction({
  name: 'assign_task',
  displayName: 'Assign Task',
  description: 'Assign or reassign a Tookan task to a fleet/agent.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    fleetId: Property.ShortText({ displayName: 'Fleet/Agent ID', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { jobId: string; fleetId: string; body?: unknown }
    return tookanRequest(context.auth, '/assign_task', {
      job_id: props.jobId,
      fleet_id: props.fleetId,
      ...parseJsonObject(props.body, 'Additional body fields'),
    })
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a Tookan task by exact job ID. Use approval gates for destructive dispatch workflows.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    return tookanRequest(context.auth, '/delete_task', { job_id: (context.propsValue as { jobId: string }).jobId })
  },
})

const sendAgentNotificationAction = createAction({
  name: 'send_agent_notification',
  displayName: 'Send Agent Notification',
  description: 'Send a Tookan push notification to logged-in agents. Message body is explicit workflow input.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return tookanRequest(context.auth, '/send_notification', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Notification body'))
  },
})

const taskPollingTrigger = createTrigger({
  name: 'task_created_or_updated',
  displayName: 'Task Created or Updated',
  description: 'Poll Tookan tasks for a date range after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
    jobStatus: Property.Number({ displayName: 'Job Status', required: false }),
  },
  sampleData: { job_id: 123456, job_status: 0 },
  async onEnable(context) {
    const props = context.propsValue as { startDate: string; endDate: string; jobStatus?: number }
    const result = await tookanRequest(context.auth, '/get_all_tasks', { start_date: props.startDate, end_date: props.endDate, job_status: props.jobStatus })
    await baselineState(context, 'tookan:tasks', recordsFromResponse(result, ['data', 'tasks']))
  },
  async onDisable(context) {
    await context.store.delete('tookan:tasks')
  },
  async run(context) {
    const props = context.propsValue as { startDate: string; endDate: string; jobStatus?: number }
    const result = await tookanRequest(context.auth, '/get_all_tasks', { start_date: props.startDate, end_date: props.endDate, job_status: props.jobStatus })
    return changedItems(context, 'tookan:tasks', recordsFromResponse(result, ['data', 'tasks']))
  },
})

export const tookan = createPiece({
  displayName: 'Tookan',
  description: 'Local delivery dispatch operations for task creation, assignment, cancellation/status updates, notifications, and task polling.',
  logoUrl: 'https://weavz.io/integrations/tookan.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Tookan API Key',
    description: 'API key from Tookan Dashboard > Settings > API Keys.',
    required: true,
  }),
  actions: [
    listTasksAction,
    getTaskAction,
    createTaskAction,
    editTaskAction,
    updateTaskStatusAction,
    assignTaskAction,
    deleteTaskAction,
    sendAgentNotificationAction,
  ],
  triggers: [taskPollingTrigger],
})
