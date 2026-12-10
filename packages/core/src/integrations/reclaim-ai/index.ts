import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.app.reclaim.ai/api'

async function reclaimRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Reclaim AI API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List tasks from your Reclaim AI account',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'New', value: 'NEW' },
          { label: 'Scheduled', value: 'SCHEDULED' },
          { label: 'In Progress', value: 'IN_PROGRESS' },
          { label: 'Complete', value: 'COMPLETE' },
          { label: 'Cancelled', value: 'CANCELLED' },
        ],
      },
    }),
  },
  async run(context) {
    const { status } = context.propsValue as unknown as { status?: string }
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    const query = params.toString()
    return reclaimRequest(context.auth as unknown as string, `/tasks${query ? `?${query}` : ''}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in Reclaim AI',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    notes: Property.LongText({ displayName: 'Notes', description: 'Additional notes or description', required: false }),
    minChunkSize: Property.Number({ displayName: 'Min Chunk Size (minutes)', description: 'Minimum time block size in minutes', required: false, defaultValue: 30 }),
    maxChunkSize: Property.Number({ displayName: 'Max Chunk Size (minutes)', description: 'Maximum time block size in minutes', required: false, defaultValue: 120 }),
    timeNeeded: Property.Number({ displayName: 'Time Needed (hours)', description: 'Total hours needed for the task', required: false, defaultValue: 1 }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'Due date in ISO 8601 format', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      defaultValue: 'P2',
      options: {
        options: [
          { label: 'Critical', value: 'P1' },
          { label: 'High', value: 'P2' },
          { label: 'Medium', value: 'P3' },
          { label: 'Low', value: 'P4' },
        ],
      },
    }),
  },
  async run(context) {
    const { title, notes, minChunkSize, maxChunkSize, timeNeeded, dueDate, priority } = context.propsValue as unknown as {
      title: string; notes?: string; minChunkSize?: number; maxChunkSize?: number; timeNeeded?: number; dueDate?: string; priority?: string
    }
    return reclaimRequest(context.auth as unknown as string, '/tasks', 'POST', {
      title,
      ...(notes && { notes }),
      eventCategory: 'WORK',
      timeChunksRequired: Math.ceil((timeNeeded || 1) * 4),
      minChunkSize: minChunkSize ?? 30,
      maxChunkSize: maxChunkSize ?? 120,
      ...(dueDate && { due: dueDate }),
      ...(priority && { priorityLevel: priority }),
    })
  },
})

const getHabitsAction = createAction({
  name: 'get_habits',
  displayName: 'Get Habits',
  description: 'List all habits configured in Reclaim AI',
  requireAuth: true,
  props: {},
  async run(context) {
    return reclaimRequest(context.auth as unknown as string, '/habits')
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List scheduled events from your Reclaim AI calendar',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start Date', description: 'Start date in ISO 8601 format', required: false }),
    end: Property.ShortText({ displayName: 'End Date', description: 'End date in ISO 8601 format', required: false }),
  },
  async run(context) {
    const { start, end } = context.propsValue as unknown as { start?: string; end?: string }
    const params = new URLSearchParams()
    if (start) params.set('start', start)
    if (end) params.set('end', end)
    const query = params.toString()
    return reclaimRequest(context.auth as unknown as string, `/events${query ? `?${query}` : ''}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Reclaim AI API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return reclaimRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const reclaimAi = createPiece({
  displayName: 'Reclaim AI',
  description: 'AI-powered calendar assistant for scheduling tasks, habits, and meetings',
  logoUrl: 'https://weavz.io/integrations/reclaim-ai.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Reclaim AI API key',
    required: true,
  }),
  actions: [listTasksAction, createTaskAction, getHabitsAction, listEventsAction, customApiCallAction],
  triggers: [],
})
