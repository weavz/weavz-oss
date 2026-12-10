import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://onfleet.com/api/v2'

async function onfleetRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': 'Basic ' + btoa(apiKey + ':'),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Onfleet API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new delivery task in Onfleet',
  requireAuth: true,
  props: {
    destination: Property.Json({
      displayName: 'Destination',
      description: 'Destination object with address: {number, street, city, state, country}',
      required: true,
    }),
    recipients: Property.Json({
      displayName: 'Recipients',
      description: 'Array of recipients: [{name, phone}]',
      required: true,
    }),
    notes: Property.ShortText({ displayName: 'Notes', required: false }),
    completeAfter: Property.Number({ displayName: 'Complete After', description: 'Unix timestamp', required: false }),
    completeBefore: Property.Number({ displayName: 'Complete Before', description: 'Unix timestamp', required: false }),
  },
  async run(context) {
    const { destination, recipients, notes, completeAfter, completeBefore } = context.propsValue as unknown as {
      destination: unknown; recipients: unknown; notes?: string; completeAfter?: number; completeBefore?: number
    }
    const auth = (context.auth as any).username as string
    const body: Record<string, unknown> = { destination, recipients }
    if (notes) body.notes = notes
    if (completeAfter !== undefined) body.completeAfter = completeAfter
    if (completeBefore !== undefined) body.completeBefore = completeBefore
    return onfleetRequest(auth, '/tasks', 'POST', body)
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a task by ID',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as unknown as { taskId: string }
    const auth = (context.auth as any).username as string
    return onfleetRequest(auth, `/tasks/${taskId}`)
  },
})

const createWorkerAction = createAction({
  name: 'create_worker',
  displayName: 'Create Worker',
  description: 'Create a new worker (driver) in Onfleet',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: true }),
    teams: Property.Json({ displayName: 'Teams', description: 'Array of team IDs', required: true }),
  },
  async run(context) {
    const { name, phone, teams } = context.propsValue as unknown as { name: string; phone: string; teams: string[] }
    const auth = (context.auth as any).username as string
    return onfleetRequest(auth, '/workers', 'POST', { name, phone, teams })
  },
})

const getWorkerAction = createAction({
  name: 'get_worker',
  displayName: 'Get Worker',
  description: 'Get a worker by ID',
  requireAuth: true,
  props: {
    workerId: Property.ShortText({ displayName: 'Worker ID', required: true }),
  },
  async run(context) {
    const { workerId } = context.propsValue as unknown as { workerId: string }
    const auth = (context.auth as any).username as string
    return onfleetRequest(auth, `/workers/${workerId}`)
  },
})

const getTeamsAction = createAction({
  name: 'get_teams',
  displayName: 'Get Teams',
  description: 'List all teams in Onfleet',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = (context.auth as any).username as string
    return onfleetRequest(auth, '/teams')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Onfleet API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tasks)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = (context.auth as any).username as string
    return onfleetRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const taskCreatedTrigger = createTrigger({
  name: 'task_created',
  displayName: 'Task Created',
  description: 'Triggers when a new task is created in Onfleet',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { taskId: '123', destination: {} },
  async onEnable(context) {
    const auth = (context.auth as any).username as string
    const result = await onfleetRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      trigger: 0,
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const auth = (context.auth as any).username as string
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      await onfleetRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const taskCompletedTrigger = createTrigger({
  name: 'task_completed',
  displayName: 'Task Completed',
  description: 'Triggers when a task is completed in Onfleet',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { taskId: '123', completionDetails: {} },
  async onEnable(context) {
    const auth = (context.auth as any).username as string
    const result = await onfleetRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      trigger: 3,
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const auth = (context.auth as any).username as string
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      await onfleetRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const taskFailedTrigger = createTrigger({
  name: 'task_failed',
  displayName: 'Task Failed',
  description: 'Triggers when a task fails in Onfleet',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { taskId: '123', failureReason: 'Not home' },
  async onEnable(context) {
    const auth = (context.auth as any).username as string
    const result = await onfleetRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      trigger: 7,
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const auth = (context.auth as any).username as string
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      await onfleetRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const onfleet = createPiece({
  displayName: 'Onfleet',
  description: 'Last-mile delivery management platform',
  logoUrl: 'https://weavz.io/integrations/onfleet.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Use your Onfleet API key as the username (leave password empty)',
    required: true,
    username: {
      displayName: 'API Key',
      description: 'Your Onfleet API key',
    },
    password: {
      displayName: 'Password',
      description: 'Leave empty',
    },
  }),
  actions: [createTaskAction, getTaskAction, createWorkerAction, getWorkerAction, getTeamsAction, customApiCallAction],
  triggers: [taskCreatedTrigger, taskCompletedTrigger, taskFailedTrigger],
})
