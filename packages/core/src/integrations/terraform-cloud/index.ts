import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://app.terraform.io/api/v2'

async function tfcRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/vnd.api+json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Terraform Cloud API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listWorkspacesAction = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List all workspaces in an organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Name', required: true }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    searchName: Property.ShortText({ displayName: 'Search by Name', required: false }),
  },
  async run(context) {
    const { organization, pageNumber, pageSize, searchName } = context.propsValue as unknown as {
      organization: string; pageNumber?: number; pageSize?: number; searchName?: string
    }
    const params = new URLSearchParams()
    if (pageNumber) params.set('page[number]', String(pageNumber))
    if (pageSize) params.set('page[size]', String(pageSize))
    if (searchName) params.set('search[name]', searchName)
    const query = params.toString() ? `?${params}` : ''
    return tfcRequest(context.auth as unknown as string, `/organizations/${encodeURIComponent(organization)}/workspaces${query}`)
  },
})

const getRun = createAction({
  name: 'get_run',
  displayName: 'Get Run',
  description: 'Get details of a specific Terraform Cloud run',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', description: 'The run ID (e.g., run-abc123)', required: true }),
  },
  async run(context) {
    const { runId } = context.propsValue as unknown as { runId: string }
    return tfcRequest(context.auth as unknown as string, `/runs/${encodeURIComponent(runId)}`)
  },
})

const createRunAction = createAction({
  name: 'create_run',
  displayName: 'Create Run',
  description: 'Queue a new plan and apply run for a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', description: 'The workspace ID (e.g., ws-abc123)', required: true }),
    message: Property.ShortText({ displayName: 'Message', description: 'Description for this run', required: false }),
    autoApply: Property.Checkbox({ displayName: 'Auto Apply', description: 'Automatically apply after a successful plan', required: false }),
    isDestroy: Property.Checkbox({ displayName: 'Is Destroy', description: 'Whether this is a destroy run', required: false }),
  },
  async run(context) {
    const { workspaceId, message, autoApply, isDestroy } = context.propsValue as unknown as {
      workspaceId: string; message?: string; autoApply?: boolean; isDestroy?: boolean
    }
    const body: Record<string, unknown> = {
      data: {
        type: 'runs',
        attributes: {
          ...(message && { message }),
          ...(autoApply !== undefined && { 'auto-apply': autoApply }),
          ...(isDestroy !== undefined && { 'is-destroy': isDestroy }),
        },
        relationships: {
          workspace: {
            data: { type: 'workspaces', id: workspaceId },
          },
        },
      },
    }
    return tfcRequest(context.auth as unknown as string, '/runs', 'POST', body)
  },
})

const listRunsAction = createAction({
  name: 'list_runs',
  displayName: 'List Runs',
  description: 'List runs for a workspace',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', description: 'The workspace ID (e.g., ws-abc123)', required: true }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { workspaceId, pageNumber, pageSize } = context.propsValue as unknown as {
      workspaceId: string; pageNumber?: number; pageSize?: number
    }
    const params = new URLSearchParams()
    if (pageNumber) params.set('page[number]', String(pageNumber))
    if (pageSize) params.set('page[size]', String(pageSize))
    const query = params.toString() ? `?${params}` : ''
    return tfcRequest(context.auth as unknown as string, `/workspaces/${encodeURIComponent(workspaceId)}/runs${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Terraform Cloud',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /organizations/my-org/workspaces)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return tfcRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const runCompletedTrigger = createTrigger({
  name: 'run_completed',
  displayName: 'Run Completed',
  description: 'Triggers when a Terraform Cloud run reaches a terminal status (applied, errored, discarded, canceled, etc.)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', description: 'The workspace ID to monitor (e.g., ws-abc123)', required: true }),
  },
  sampleData: {
    id: 'run-abc123',
    type: 'runs',
    attributes: { status: 'applied', message: 'Triggered via API' },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const { workspaceId } = context.propsValue as unknown as { workspaceId: string }
    const result = await tfcRequest(context.auth as unknown as string, `/workspaces/${encodeURIComponent(workspaceId)}/runs?page[size]=20`) as {
      data?: Array<{ id: string; type: string; attributes: { status: string; 'status-timestamps'?: Record<string, string>; 'created-at'?: string } }>
    }
    const terminalStatuses = ['applied', 'errored', 'discarded', 'canceled', 'force_canceled', 'planned_and_finished']
    const runs = result?.data ?? []
    const completedRuns = runs.filter((r) => {
      if (!terminalStatuses.includes(r.attributes.status)) return false
      const timestamps = r.attributes['status-timestamps'] ?? {}
      const completedAt = timestamps[`${r.attributes.status}-at`] || r.attributes['created-at']
      if (lastPoll && completedAt && new Date(completedAt) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return completedRuns
  },
})

export const terraformCloud = createPiece({
  displayName: 'Terraform Cloud',
  description: 'Infrastructure as code provisioning and workspace management platform',
  logoUrl: 'https://weavz.io/integrations/terraform-cloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Terraform Cloud API token (user, team, or organization)',
    required: true,
  }),
  actions: [listWorkspacesAction, getRun, createRunAction, listRunsAction, customApiCallAction],
  triggers: [runCompletedTrigger],
})
