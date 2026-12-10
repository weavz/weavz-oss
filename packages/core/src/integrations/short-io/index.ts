import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.short.io'

async function shortIoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': token,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Short.io API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createLinkAction = createAction({
  name: 'create_link',
  displayName: 'Create Link',
  description: 'Create a new short link',
  requireAuth: true,
  props: {
    originalURL: Property.ShortText({ displayName: 'Original URL', description: 'The long URL to shorten', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Short.io domain (e.g. mysite.short.gy)', required: true }),
    path: Property.ShortText({ displayName: 'Custom Path', description: 'Custom slug for the short link (auto-generated if empty)', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    allowDuplicates: Property.Checkbox({ displayName: 'Allow Duplicates', description: 'Allow creating duplicate links for the same URL', required: false }),
  },
  async run(context) {
    const { originalURL, domain, path: customPath, title, tags, allowDuplicates } = context.propsValue as unknown as {
      originalURL: string; domain: string; path?: string; title?: string; tags?: string[]; allowDuplicates?: boolean
    }
    const body: Record<string, unknown> = { originalURL, domain }
    if (customPath) body.path = customPath
    if (title) body.title = title
    if (tags && tags.length > 0) body.tags = tags
    if (allowDuplicates !== undefined) body.allowDuplicates = allowDuplicates
    return shortIoRequest(context.auth as unknown as string, '/links', 'POST', body)
  },
})

const getLinkAction = createAction({
  name: 'get_link',
  displayName: 'Get Link',
  description: 'Retrieve details of a specific link by its ID',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', description: 'The ID string of the link to retrieve', required: true }),
  },
  async run(context) {
    const { linkId } = context.propsValue as unknown as { linkId: string }
    return shortIoRequest(context.auth as unknown as string, `/links/${linkId}`)
  },
})

const listLinksAction = createAction({
  name: 'list_links',
  displayName: 'List Links',
  description: 'Retrieve a list of short links for a domain',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Short.io domain', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    beforeDate: Property.ShortText({ displayName: 'Before Date', description: 'Filter links created before this date (ISO 8601)', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search term to filter links', required: false }),
  },
  async run(context) {
    const { domain, limit, beforeDate, search } = context.propsValue as unknown as {
      domain: string; limit?: number; beforeDate?: string; search?: string
    }
    const params = new URLSearchParams({ domain })
    if (limit) params.set('limit', String(limit))
    if (beforeDate) params.set('beforeDate', beforeDate)
    if (search) params.set('dateSortOrder', 'desc')
    if (search) params.set('search', search)
    return shortIoRequest(context.auth as unknown as string, `/api/links?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Short.io API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /links)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return shortIoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const shortIo = createPiece({
  displayName: 'Short.io',
  description: 'Branded link shortening and tracking platform',
  logoUrl: 'https://weavz.io/integrations/short-io.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Short.io API key. Find it in your Short.io account under Integrations > API.',
    required: true,
  }),
  actions: [createLinkAction, getLinkAction, listLinksAction, customApiCallAction],
  triggers: [],
})
