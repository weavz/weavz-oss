import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.pulumi.com'

async function pulumiRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `token ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/vnd.pulumi+8',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Pulumi API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listStacksAction = createAction({
  name: 'list_stacks',
  displayName: 'List Stacks',
  description: 'List all stacks accessible to the authenticated user',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', description: 'Filter by organization name', required: false }),
    project: Property.ShortText({ displayName: 'Project', description: 'Filter by project name', required: false }),
    continuationToken: Property.ShortText({ displayName: 'Continuation Token', description: 'Token for paginating results', required: false }),
  },
  async run(context) {
    const { organization, project, continuationToken } = context.propsValue as unknown as {
      organization?: string; project?: string; continuationToken?: string
    }
    const params = new URLSearchParams()
    if (organization) params.set('organization', organization)
    if (project) params.set('project', project)
    if (continuationToken) params.set('continuationToken', continuationToken)
    const query = params.toString() ? `?${params}` : ''
    return pulumiRequest(context.auth as unknown as string, `/api/user/stacks${query}`)
  },
})

const getStackAction = createAction({
  name: 'get_stack',
  displayName: 'Get Stack',
  description: 'Get details of a specific stack',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    stack: Property.ShortText({ displayName: 'Stack Name', required: true }),
  },
  async run(context) {
    const { organization, project, stack } = context.propsValue as unknown as { organization: string; project: string; stack: string }
    return pulumiRequest(
      context.auth as unknown as string,
      `/api/stacks/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/${encodeURIComponent(stack)}`,
    )
  },
})

const listUpdatesAction = createAction({
  name: 'list_updates',
  displayName: 'List Updates',
  description: 'List update history for a stack',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    stack: Property.ShortText({ displayName: 'Stack Name', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { organization, project, stack, page, pageSize } = context.propsValue as unknown as {
      organization: string; project: string; stack: string; page?: number; pageSize?: number
    }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (pageSize) params.set('pageSize', String(pageSize))
    const query = params.toString() ? `?${params}` : ''
    return pulumiRequest(
      context.auth as unknown as string,
      `/api/stacks/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/${encodeURIComponent(stack)}/updates${query}`,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Pulumi Cloud API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /api/user/stacks)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return pulumiRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const pulumi = createPiece({
  displayName: 'Pulumi',
  description: 'Infrastructure as code platform for cloud resource management',
  logoUrl: 'https://weavz.io/integrations/pulumi.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Pulumi personal access token',
    required: true,
  }),
  actions: [listStacksAction, getStackAction, listUpdatesAction, customApiCallAction],
  triggers: [],
})
