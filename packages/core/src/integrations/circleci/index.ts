import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://circleci.com/api/v2'

async function circleciRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Circle-Token': token,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`CircleCI API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listPipelinesAction = createAction({
  name: 'list_pipelines',
  displayName: 'List Pipelines',
  description: 'List pipelines for a project',
  requireAuth: true,
  props: {
    projectSlug: Property.ShortText({
      displayName: 'Project Slug',
      description: 'Project slug in the form vcs-slug/org-name/repo-name (e.g., gh/myorg/myrepo)',
      required: true,
    }),
    branch: Property.ShortText({ displayName: 'Branch', description: 'Filter by branch name', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination', required: false }),
  },
  async run(context) {
    const { projectSlug, branch, pageToken } = context.propsValue as unknown as {
      projectSlug: string; branch?: string; pageToken?: string
    }
    const params = new URLSearchParams()
    if (branch) params.set('branch', branch)
    if (pageToken) params.set('page-token', pageToken)
    const query = params.toString() ? `?${params}` : ''
    return circleciRequest(context.auth as unknown as string, `/project/${projectSlug}/pipeline${query}`)
  },
})

const getPipelineAction = createAction({
  name: 'get_pipeline',
  displayName: 'Get Pipeline',
  description: 'Get details of a specific pipeline by ID',
  requireAuth: true,
  props: {
    pipelineId: Property.ShortText({ displayName: 'Pipeline ID', description: 'The pipeline UUID', required: true }),
  },
  async run(context) {
    const { pipelineId } = context.propsValue as unknown as { pipelineId: string }
    return circleciRequest(context.auth as unknown as string, `/pipeline/${encodeURIComponent(pipelineId)}`)
  },
})

const triggerPipelineAction = createAction({
  name: 'trigger_pipeline',
  displayName: 'Trigger Pipeline',
  description: 'Trigger a new pipeline run for a project',
  requireAuth: true,
  props: {
    projectSlug: Property.ShortText({
      displayName: 'Project Slug',
      description: 'Project slug in the form vcs-slug/org-name/repo-name (e.g., gh/myorg/myrepo)',
      required: true,
    }),
    branch: Property.ShortText({ displayName: 'Branch', description: 'The branch to run the pipeline on', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'The tag to run the pipeline on', required: false }),
    parameters: Property.Json({ displayName: 'Pipeline Parameters', description: 'Key-value pairs of pipeline parameters', required: false }),
  },
  async run(context) {
    const { projectSlug, branch, tag, parameters } = context.propsValue as unknown as {
      projectSlug: string; branch?: string; tag?: string; parameters?: Record<string, unknown>
    }
    const body: Record<string, unknown> = {}
    if (branch) body.branch = branch
    if (tag) body.tag = tag
    if (parameters) body.parameters = parameters
    return circleciRequest(context.auth as unknown as string, `/project/${projectSlug}/pipeline`, 'POST', body)
  },
})

const listWorkflowsAction = createAction({
  name: 'list_workflows',
  displayName: 'List Workflows',
  description: 'List workflows for a specific pipeline',
  requireAuth: true,
  props: {
    pipelineId: Property.ShortText({ displayName: 'Pipeline ID', description: 'The pipeline UUID', required: true }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination', required: false }),
  },
  async run(context) {
    const { pipelineId, pageToken } = context.propsValue as unknown as { pipelineId: string; pageToken?: string }
    const params = new URLSearchParams()
    if (pageToken) params.set('page-token', pageToken)
    const query = params.toString() ? `?${params}` : ''
    return circleciRequest(context.auth as unknown as string, `/pipeline/${encodeURIComponent(pipelineId)}/workflow${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the CircleCI API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /project/gh/org/repo/pipeline)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return circleciRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const pipelineCompletedTrigger = createTrigger({
  name: 'pipeline_completed',
  displayName: 'Pipeline Completed',
  description: 'Triggers when a pipeline completes (all workflows finish)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectSlug: Property.ShortText({
      displayName: 'Project Slug',
      description: 'Project slug in the form vcs-slug/org-name/repo-name (e.g., gh/myorg/myrepo)',
      required: true,
    }),
  },
  sampleData: {
    id: 'pipeline-uuid-123',
    number: 42,
    state: 'created',
    created_at: '2025-01-01T00:00:00.000Z',
    workflows: [{ id: 'wf-123', name: 'build', status: 'success' }],
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    await context.store.put('seenPipelines', JSON.stringify([]))
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const seenRaw = (await context.store.get('seenPipelines')) as string | null
    const seenPipelines = new Set<string>(seenRaw ? JSON.parse(seenRaw) : [])
    const { projectSlug } = context.propsValue as unknown as { projectSlug: string }

    const result = await circleciRequest(context.auth as unknown as string, `/project/${projectSlug}/pipeline`) as {
      items?: Array<{ id: string; number: number; state: string; created_at: string; updated_at?: string }>
    }
    const pipelines = result?.items ?? []
    const completedPipelines: Array<Record<string, unknown>> = []

    for (const pipeline of pipelines) {
      if (seenPipelines.has(pipeline.id)) continue
      if (lastPoll && new Date(pipeline.created_at) <= new Date(lastPoll)) continue

      const wfResult = await circleciRequest(context.auth as unknown as string, `/pipeline/${pipeline.id}/workflow`) as {
        items?: Array<{ id: string; name: string; status: string }>
      }
      const workflows = wfResult?.items ?? []
      const terminalStatuses = ['success', 'failed', 'error', 'canceled', 'unauthorized']
      const allDone = workflows.length > 0 && workflows.every((wf) => terminalStatuses.includes(wf.status))

      if (allDone) {
        completedPipelines.push({ ...pipeline, workflows })
        seenPipelines.add(pipeline.id)
      }
    }

    // Keep only last 100 seen pipeline IDs to avoid unbounded growth
    const seenArray = Array.from(seenPipelines).slice(-100)
    await context.store.put('seenPipelines', JSON.stringify(seenArray))
    await context.store.put('lastPoll', new Date().toISOString())
    return completedPipelines
  },
})

export const circleci = createPiece({
  displayName: 'CircleCI',
  description: 'Continuous integration and delivery platform',
  logoUrl: 'https://weavz.io/integrations/circleci.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal API Token',
    description: 'Your CircleCI personal API token (used as Circle-Token header)',
    required: true,
  }),
  actions: [listPipelinesAction, getPipelineAction, triggerPipelineAction, listWorkflowsAction, customApiCallAction],
  triggers: [pipelineCompletedTrigger],
})
