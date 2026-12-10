import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.gitbook.com/v1'

async function gitbookRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`GitBook API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listSpacesAction = createAction({
  name: 'list_spaces',
  displayName: 'List Spaces',
  description: 'List all spaces in an organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', description: 'The ID of the organization', required: true }),
    page: Property.ShortText({ displayName: 'Page Token', description: 'Pagination token for next page', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of results per page (max 1000)', required: false }),
  },
  async run(context) {
    const { organizationId, page, limit } = context.propsValue as unknown as { organizationId: string; page?: string; limit?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', page)
    if (limit) params.set('limit', String(limit))
    const qs = params.toString() ? `?${params}` : ''
    return gitbookRequest(context.auth as unknown as string, `/orgs/${encodeURIComponent(organizationId)}/spaces${qs}`)
  },
})

const getSpaceAction = createAction({
  name: 'get_space',
  displayName: 'Get Space',
  description: 'Get details of a specific space by its ID',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
  },
  async run(context) {
    const { spaceId } = context.propsValue as unknown as { spaceId: string }
    return gitbookRequest(context.auth as unknown as string, `/spaces/${encodeURIComponent(spaceId)}`)
  },
})

const getPageAction = createAction({
  name: 'get_page',
  displayName: 'Get Page',
  description: 'Get a page by its ID from a space',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
  },
  async run(context) {
    const { spaceId, pageId } = context.propsValue as unknown as { spaceId: string; pageId: string }
    return gitbookRequest(context.auth as unknown as string, `/spaces/${encodeURIComponent(spaceId)}/content/page/${encodeURIComponent(pageId)}`)
  },
})

const searchContentAction = createAction({
  name: 'search_content',
  displayName: 'Search Content',
  description: 'Search content across spaces in an organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
  },
  async run(context) {
    const { organizationId, query } = context.propsValue as unknown as { organizationId: string; query: string }
    return gitbookRequest(context.auth as unknown as string, `/orgs/${encodeURIComponent(organizationId)}/search`, 'POST', { query })
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List all collections in an organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    page: Property.ShortText({ displayName: 'Page Token', description: 'Pagination token for next page', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of results per page (max 1000)', required: false }),
    nested: Property.Checkbox({ displayName: 'Include Nested', description: 'Include nested collections', required: false }),
  },
  async run(context) {
    const { organizationId, page, limit, nested } = context.propsValue as unknown as { organizationId: string; page?: string; limit?: number; nested?: boolean }
    const params = new URLSearchParams()
    if (page) params.set('page', page)
    if (limit) params.set('limit', String(limit))
    if (nested) params.set('nested', 'true')
    const qs = params.toString() ? `?${params}` : ''
    return gitbookRequest(context.auth as unknown as string, `/orgs/${encodeURIComponent(organizationId)}/collections${qs}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the GitBook API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /spaces/{spaceId})', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return gitbookRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const gitbook = createPiece({
  displayName: 'GitBook',
  description: 'Modern documentation platform for teams to create, organize, and publish knowledge bases',
  logoUrl: 'https://weavz.io/integrations/gitbook.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your GitBook API token (Bearer authentication)',
    required: true,
  }),
  actions: [listSpacesAction, getSpaceAction, getPageAction, searchContentAction, listCollectionsAction, customApiCallAction],
  triggers: [],
})
