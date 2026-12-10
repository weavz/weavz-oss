import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.smith.langchain.com/api/v1'

async function langchainRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    projectName: Property.ShortText({ displayName: 'Project Name', description: 'Filter runs by project name', required: false }),
    runType: Property.StaticDropdown({
      displayName: 'Run Type',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Chain', value: 'chain' },
          { label: 'LLM', value: 'llm' },
          { label: 'Tool', value: 'tool' },
          { label: 'Retriever', value: 'retriever' },
        ],
      },
    }),
    executionOrder: Property.Number({ displayName: 'Execution Order', description: 'Filter by execution order (1 = top-level)', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { projectName, runType, executionOrder, limit } = context.propsValue as unknown as {
      projectName?: string; runType?: string; executionOrder?: number; limit?: number
    }
    const params = new URLSearchParams()
    if (projectName) params.set('session', projectName)
    if (runType) params.set('run_type', runType)
    if (executionOrder) params.set('execution_order', String(executionOrder))
    params.set('limit', String(limit ?? 20))
    return langchainRequest(context.auth as unknown as string, `/runs?${params}`)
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
    return langchainRequest(context.auth as unknown as string, `/runs/${runId}`)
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
    return langchainRequest(context.auth as unknown as string, `/sessions?${params}`)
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
    return langchainRequest(context.auth as unknown as string, `/datasets?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the LangSmith API',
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
    return langchainRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const langchain = createPiece({
  displayName: 'LangChain (LangSmith)',
  description: 'LLM application observability, testing, and evaluation platform by LangChain',
  logoUrl: 'https://weavz.io/integrations/langchain.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your LangSmith API key',
    required: true,
  }),
  actions: [listRunsAction, getRunAction, listProjectsAction, listDatasetsAction, customApiCallAction],
  triggers: [],
})
