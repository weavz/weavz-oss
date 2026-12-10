import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type N8nAuth = {
  apiKey?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://app.n8n.cloud/api/v1'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use an n8n public API key and the API root for your n8n instance, for example https://your-instance.app.n8n.cloud/api/v1 or https://n8n.example.com/api/v1.',
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'n8n public API key.',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'n8n API root. Defaults to https://app.n8n.cloud/api/v1.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await n8nRequest(getAuth(auth), 'GET', '/workflows', { limit: 1 })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate n8n credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<N8nAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: N8nAuth }).props : value as N8nAuth | undefined
  if (!props?.apiKey) throw new Error('n8n API key is required.')
  return {
    apiKey: props.apiKey,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'n8n API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function queryString(query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function n8nRequest(authValue: unknown, method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>) {
  if (!path.startsWith('/')) throw new Error('n8n API path must start with /.')
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-N8N-API-KEY': auth.apiKey,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`n8n API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listWorkflows = createAction({
  name: 'list_workflows',
  displayName: 'List Workflows',
  description: 'List workflows in the n8n instance with optional pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    active: Property.Checkbox({ displayName: 'Active Only', required: false }),
  },
  async run(context) {
    return n8nRequest(context.auth, 'GET', '/workflows', context.propsValue as Record<string, unknown>)
  },
})

const getWorkflow = createAction({
  name: 'get_workflow',
  displayName: 'Get Workflow',
  description: 'Get an n8n workflow by ID.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
  },
  async run(context) {
    const { workflowId } = context.propsValue as { workflowId: string }
    return n8nRequest(context.auth, 'GET', `/workflows/${encodeURIComponent(workflowId)}`)
  },
})

const createWorkflow = createAction({
  name: 'create_workflow',
  displayName: 'Create Workflow',
  description: 'Create an n8n workflow from a workflow JSON body.',
  requireAuth: true,
  props: {
    workflow: Property.Json({ displayName: 'Workflow Body', description: 'Workflow object accepted by the n8n create workflow endpoint.', required: true }),
  },
  async run(context) {
    const { workflow } = context.propsValue as { workflow: Record<string, unknown> }
    return n8nRequest(context.auth, 'POST', '/workflows', undefined, workflow)
  },
})

const updateWorkflow = createAction({
  name: 'update_workflow',
  displayName: 'Update Workflow',
  description: 'Replace/update an n8n workflow by ID using a workflow JSON body.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    workflow: Property.Json({ displayName: 'Workflow Body', required: true }),
  },
  async run(context) {
    const { workflowId, workflow } = context.propsValue as { workflowId: string; workflow: Record<string, unknown> }
    return n8nRequest(context.auth, 'PUT', `/workflows/${encodeURIComponent(workflowId)}`, undefined, workflow)
  },
})

function workflowLifecycle(name: string, displayName: string, endpoint: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    },
    async run(context) {
      const { workflowId } = context.propsValue as { workflowId: string }
      return n8nRequest(context.auth, 'POST', `/workflows/${encodeURIComponent(workflowId)}/${endpoint}`)
    },
  })
}

const deleteWorkflow = createAction({
  name: 'delete_workflow',
  displayName: 'Delete Workflow',
  description: 'Delete an n8n workflow by ID.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
  },
  async run(context) {
    const { workflowId } = context.propsValue as { workflowId: string }
    return n8nRequest(context.auth, 'DELETE', `/workflows/${encodeURIComponent(workflowId)}`)
  },
})

const listExecutions = createAction({
  name: 'list_executions',
  displayName: 'List Executions',
  description: 'List n8n workflow executions with optional workflow and status filters.',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: ['success', 'error', 'waiting'].map((value) => ({ label: value, value })) },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    return n8nRequest(context.auth, 'GET', '/executions', context.propsValue as Record<string, unknown>)
  },
})

const getExecution = createAction({
  name: 'get_execution',
  displayName: 'Get Execution',
  description: 'Get execution details by ID.',
  requireAuth: true,
  props: {
    executionId: Property.ShortText({ displayName: 'Execution ID', required: true }),
    includeData: Property.Checkbox({ displayName: 'Include Execution Data', required: false }),
  },
  async run(context) {
    const { executionId, includeData } = context.propsValue as { executionId: string; includeData?: boolean }
    return n8nRequest(context.auth, 'GET', `/executions/${encodeURIComponent(executionId)}`, { includeData })
  },
})

const deleteExecution = createAction({
  name: 'delete_execution',
  displayName: 'Delete Execution',
  description: 'Delete an n8n execution record by ID.',
  requireAuth: true,
  props: {
    executionId: Property.ShortText({ displayName: 'Execution ID', required: true }),
  },
  async run(context) {
    const { executionId } = context.propsValue as { executionId: string }
    return n8nRequest(context.auth, 'DELETE', `/executions/${encodeURIComponent(executionId)}`)
  },
})

const executionFinished = createTrigger({
  name: 'execution_finished',
  displayName: 'Execution Finished',
  description: 'Triggers when n8n reports a new successful or failed execution after polling starts.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Any terminal status', value: '' },
        { label: 'Success', value: 'success' },
        { label: 'Error', value: 'error' },
      ] },
    }),
  },
  sampleData: {
    id: '123',
    workflowId: 'wf_123',
    status: 'success',
    startedAt: '2026-06-22T00:00:00.000Z',
    stoppedAt: '2026-06-22T00:00:05.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const result = await n8nRequest(context.auth, 'GET', '/executions', { ...context.propsValue, limit: 50 }) as { data?: Array<Record<string, unknown>> }
    const executions = (result.data ?? []).filter((execution) => {
      const completedAt = String(execution.stoppedAt ?? execution.finishedAt ?? execution.startedAt ?? '')
      if (!completedAt || !lastPoll) return false
      return new Date(completedAt) > new Date(lastPoll)
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return executions
  },
})

export const n8n = createPiece({
  displayName: 'n8n',
  description: 'Operate n8n workflows and executions through the public REST API.',
  logoUrl: 'https://weavz.io/integrations/n8n.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    listWorkflows,
    getWorkflow,
    createWorkflow,
    updateWorkflow,
    workflowLifecycle('activate_workflow', 'Activate Workflow', 'activate', 'Activate an n8n workflow.'),
    workflowLifecycle('deactivate_workflow', 'Deactivate Workflow', 'deactivate', 'Deactivate an n8n workflow.'),
    workflowLifecycle('archive_workflow', 'Archive Workflow', 'archive', 'Archive an n8n workflow.'),
    deleteWorkflow,
    listExecutions,
    getExecution,
    deleteExecution,
  ],
  triggers: [executionFinished],
})
