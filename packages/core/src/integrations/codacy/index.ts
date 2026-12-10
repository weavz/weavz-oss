import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://app.codacy.com/api/v3'

async function codacyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'api-token': token,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Codacy API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listRepositoriesAction = createAction({
  name: 'list_repositories',
  displayName: 'List Repositories',
  description: 'List repositories for an organization on a specific provider',
  requireAuth: true,
  props: {
    provider: Property.StaticDropdown({
      displayName: 'Git Provider', required: true,
      options: { options: [
        { label: 'GitHub', value: 'gh' },
        { label: 'GitLab', value: 'gl' },
        { label: 'Bitbucket', value: 'bb' },
      ] },
    }),
    organization: Property.ShortText({ displayName: 'Organization Name', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { provider, organization, cursor, limit } = context.propsValue as unknown as {
      provider: string; organization: string; cursor?: string; limit?: number
    }
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return codacyRequest(
      context.auth as unknown as string,
      `/organizations/${encodeURIComponent(provider)}/${encodeURIComponent(organization)}/repositories${query}`,
    )
  },
})

const getQualityAction = createAction({
  name: 'get_quality',
  displayName: 'Get Repository Quality',
  description: 'Get code quality overview for a repository',
  requireAuth: true,
  props: {
    provider: Property.StaticDropdown({
      displayName: 'Git Provider', required: true,
      options: { options: [
        { label: 'GitHub', value: 'gh' },
        { label: 'GitLab', value: 'gl' },
        { label: 'Bitbucket', value: 'bb' },
      ] },
    }),
    organization: Property.ShortText({ displayName: 'Organization Name', required: true }),
    repository: Property.ShortText({ displayName: 'Repository Name', required: true }),
  },
  async run(context) {
    const { provider, organization, repository } = context.propsValue as unknown as {
      provider: string; organization: string; repository: string
    }
    return codacyRequest(
      context.auth as unknown as string,
      `/organizations/${encodeURIComponent(provider)}/${encodeURIComponent(organization)}/repositories/${encodeURIComponent(repository)}`,
    )
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'Search and list code quality issues for a repository',
  requireAuth: true,
  props: {
    provider: Property.StaticDropdown({
      displayName: 'Git Provider', required: true,
      options: { options: [
        { label: 'GitHub', value: 'gh' },
        { label: 'GitLab', value: 'gl' },
        { label: 'Bitbucket', value: 'bb' },
      ] },
    }),
    organization: Property.ShortText({ displayName: 'Organization Name', required: true }),
    repository: Property.ShortText({ displayName: 'Repository Name', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { provider, organization, repository, cursor, limit } = context.propsValue as unknown as {
      provider: string; organization: string; repository: string; cursor?: string; limit?: number
    }
    const body: Record<string, unknown> = {}
    if (cursor) body.cursor = cursor
    if (limit) body.limit = limit
    return codacyRequest(
      context.auth as unknown as string,
      `/analysis/organizations/${encodeURIComponent(provider)}/${encodeURIComponent(organization)}/repositories/${encodeURIComponent(repository)}/issues/search`,
      'POST',
      body,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Codacy API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /organizations/gh/myorg/repositories)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return codacyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const codacy = createPiece({
  displayName: 'Codacy',
  description: 'Automated code quality and security analysis platform',
  logoUrl: 'https://weavz.io/integrations/codacy.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Codacy account API token (used as api-token header)',
    required: true,
  }),
  actions: [listRepositoriesAction, getQualityAction, listIssuesAction, customApiCallAction],
  triggers: [],
})
