import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.smith.langchain.com'

async function langsmithRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-API-Key': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`LangSmith API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listRunsAction = createAction({
  name: 'list_runs',
  displayName: 'List Runs',
  description: 'List traced runs from LangSmith with optional filters',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Filter runs by project (session) ID', required: false }),
    executionOrder: Property.Number({ displayName: 'Execution Order', description: 'Filter by execution order (1 = top-level)', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { projectId, executionOrder, limit } = context.propsValue as unknown as {
      projectId?: string; executionOrder?: number; limit?: number
    }
    const params = new URLSearchParams()
    if (projectId) params.set('session', projectId)
    if (executionOrder) params.set('execution_order', String(executionOrder))
    params.set('limit', String(limit ?? 20))
    return langsmithRequest(context.auth as unknown as string, `/api/v1/runs?${params}`, 'GET')
  },
})

const getRunAction = createAction({
  name: 'get_run',
  displayName: 'Get Run',
  description: 'Get a specific traced run by its ID',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
  },
  async run(context) {
    const { runId } = context.propsValue as unknown as { runId: string }
    return langsmithRequest(context.auth as unknown as string, `/api/v1/runs/${runId}`, 'GET')
  },
})

const listDatasetsAction = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List all datasets in your LangSmith workspace',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 20))
    params.set('offset', String(offset ?? 0))
    return langsmithRequest(context.auth as unknown as string, `/api/v1/datasets?${params}`, 'GET')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects (sessions) in your LangSmith workspace',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 20))
    return langsmithRequest(context.auth as unknown as string, `/api/v1/sessions?${params}`, 'GET')
  },
})

export const langsmith = createPiece({
  displayName: 'LangSmith',
  description: 'LLM application observability, testing, and evaluation platform by LangChain',
  logoUrl: 'https://cdn.activepieces.com/pieces/langsmith.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your LangSmith API key (x-api-key)',
    required: true,
  }),
  actions: [listRunsAction, getRunAction, listDatasetsAction, listProjectsAction],
  triggers: [],
})
