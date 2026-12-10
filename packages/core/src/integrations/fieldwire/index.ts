import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://client-api.fieldwire.com/api/v3'

async function fieldwireRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Fieldwire API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a task by ID from a Fieldwire project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { projectId, taskId } = context.propsValue as unknown as { projectId: string; taskId: string }
    return fieldwireRequest(context.auth as unknown as string, `/projects/${projectId}/tasks/${taskId}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a new task in a Fieldwire project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Task Name', required: true }),
    priority: Property.Number({ displayName: 'Priority', description: '1 (High), 2 (Medium), 3 (Low)', required: false }),
    assignee_ids: Property.Json({ displayName: 'Assignee IDs', description: 'JSON array of user IDs to assign', required: false }),
  },
  async run(context) {
    const { projectId, name, priority, assignee_ids } = context.propsValue as unknown as {
      projectId: string; name: string; priority?: number; assignee_ids?: unknown
    }
    const body: Record<string, unknown> = { name }
    if (priority !== undefined) body.priority = priority
    if (assignee_ids) {
      const parsed = typeof assignee_ids === 'string' ? JSON.parse(assignee_ids) : assignee_ids
      body.assignee_ids = parsed
    }
    return fieldwireRequest(context.auth as unknown as string, `/projects/${projectId}/tasks`, 'POST', body)
  },
})

const uploadPlanAction = createAction({
  name: 'upload_plan',
  displayName: 'Upload Plan',
  description: 'Upload a plan (blueprint) to a Fieldwire project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Plan Name', required: true }),
    file_url: Property.ShortText({ displayName: 'File URL', required: true }),
  },
  async run(context) {
    const { projectId, name, file_url } = context.propsValue as unknown as {
      projectId: string; name: string; file_url: string
    }
    return fieldwireRequest(context.auth as unknown as string, `/projects/${projectId}/plans`, 'POST', { name, file_url })
  },
})

const getFormsAction = createAction({
  name: 'get_forms',
  displayName: 'Get Forms',
  description: 'List forms in a Fieldwire project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return fieldwireRequest(context.auth as unknown as string, `/projects/${projectId}/forms`)
  },
})

const getProjectsAction = createAction({
  name: 'get_projects',
  displayName: 'Get Projects',
  description: 'List Fieldwire projects',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { per_page } = context.propsValue as unknown as { per_page?: number }
    const params = new URLSearchParams()
    params.set('per_page', String(per_page ?? 25))
    return fieldwireRequest(context.auth as unknown as string, `/projects?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Fieldwire API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /projects)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return fieldwireRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const taskUpdatedTrigger = createTrigger({
  name: 'task_updated',
  displayName: 'Task Updated',
  description: 'Triggers when a task is updated in Fieldwire',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'Install drywall' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const formSubmittedTrigger = createTrigger({
  name: 'form_submitted',
  displayName: 'Form Submitted',
  description: 'Triggers when a form is submitted in Fieldwire',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'Safety checklist' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const fieldwire = createPiece({
  displayName: 'Fieldwire',
  description: 'Construction management platform for tasks, plans, and field reporting',
  logoUrl: 'https://weavz.io/integrations/fieldwire.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Fieldwire API token',
    required: true,
  }),
  actions: [
    getTaskAction, createTaskAction, uploadPlanAction,
    getFormsAction, getProjectsAction, customApiCallAction,
  ],
  triggers: [taskUpdatedTrigger, formSubmittedTrigger],
})
