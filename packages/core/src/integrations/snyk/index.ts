import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const REST_BASE = 'https://api.snyk.io/rest'
const V1_BASE = 'https://api.snyk.io/v1'

async function snykRestRequest(token: string, path: string, version = '2024-10-15') {
  const separator = path.includes('?') ? '&' : '?'
  const response = await fetch(`${REST_BASE}${path}${separator}version=${version}`, {
    headers: {
      'Authorization': `token ${token}`,
      'Content-Type': 'application/vnd.api+json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Snyk REST API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function snykV1Request(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${V1_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `token ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Snyk v1 API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listOrgsAction = createAction({
  name: 'list_orgs',
  displayName: 'List Organizations',
  description: 'List all organizations you have access to',
  requireAuth: true,
  props: {},
  async run(context) {
    return snykRestRequest(context.auth as unknown as string, '/orgs')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects for an organization',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { orgId, limit } = context.propsValue as unknown as { orgId: string; limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return snykRestRequest(context.auth as unknown as string, `/orgs/${orgId}/projects${query}`)
  },
})

const getProjectIssuesAction = createAction({
  name: 'get_project_issues',
  displayName: 'Get Project Issues',
  description: 'Get aggregated issues for a project',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { orgId, projectId } = context.propsValue as unknown as { orgId: string; projectId: string }
    return snykV1Request(
      context.auth as unknown as string,
      `/org/${orgId}/project/${projectId}/aggregated-issues`,
      'POST',
      { filters: {} },
    )
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get details of a specific project',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { orgId, projectId } = context.propsValue as unknown as { orgId: string; projectId: string }
    return snykRestRequest(context.auth as unknown as string, `/orgs/${orgId}/projects/${projectId}`)
  },
})

export const snyk = createPiece({
  displayName: 'Snyk',
  description: 'Developer security platform for finding and fixing vulnerabilities',
  logoUrl: 'https://cdn.activepieces.com/pieces/snyk.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Snyk API token',
    required: true,
  }),
  actions: [listOrgsAction, listProjectsAction, getProjectAction, getProjectIssuesAction],
  triggers: [],
})
