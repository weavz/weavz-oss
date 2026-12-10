import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Confluence — Create, organize, and collaborate on content
// ============================================================================

// --- Auth ---

const confluenceAuth = PieceAuth.CustomAuth({
  displayName: 'Confluence Authentication',
  required: true,
  props: {
    instanceUrl: Property.ShortText({
      displayName: 'Instance URL',
      description: 'Your Atlassian instance URL (e.g. https://yoursite.atlassian.net)',
      required: true,
    }),
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Your Atlassian account email',
      required: true,
    }),
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Your Atlassian API token',
      required: true,
    }),
  },
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { instanceUrl: string; email: string; apiToken: string; token: string } {
  const auth = context.auth as { instanceUrl: string; email: string; apiToken: string }
  const instanceUrl = auth.instanceUrl.replace(/\/+$/, '')
  const token = btoa(auth.email + ':' + auth.apiToken)
  return { instanceUrl, email: auth.email, apiToken: auth.apiToken, token }
}

async function confluenceRequest(baseUrl: string, token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${token}`,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Confluence API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function confluencePaginatedFetch(baseUrl: string, token: string, path: string, maxItems = 200): Promise<any[]> {
  const items: any[] = []
  let url = path
  while (url && items.length < maxItems) {
    const response = await fetch(`${baseUrl}${url}`, {
      headers: {
        'Authorization': `Basic ${token}`,
        'Accept': 'application/json',
      },
    })
    if (!response.ok) {
      const data = await response.json() as any
      throw new Error(`Confluence API error (${response.status}): ${JSON.stringify(data)}`)
    }
    const data = await response.json() as any
    const results = data.results || []
    items.push(...results)
    url = data._links?.next || null
  }
  return items.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const spaceDropdown = Property.Dropdown({
  displayName: 'Space',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Confluence first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/+$/, '')
    const token = btoa(a.email + ':' + a.apiToken)
    const data = await confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, '/spaces?limit=100')
    const spaces = data.results || []
    return {
      disabled: false,
      options: spaces.map((s: any) => ({ label: s.name, value: s.id })),
    }
  },
} as any)

const pageDropdown = Property.Dropdown({
  displayName: 'Page',
  required: true,
  refreshers: ['space'],
  async options({ auth, space }: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Confluence first', options: [] }
    if (!space) return { disabled: true, placeholder: 'Select a space first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/+$/, '')
    const token = btoa(a.email + ':' + a.apiToken)
    const data = await confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, `/spaces/${space}/pages?limit=100`)
    const pages = data.results || []
    return {
      disabled: false,
      options: pages.map((p: any) => ({ label: p.title, value: p.id })),
    }
  },
} as any)

// ============================================================================
// Actions (5)
// ============================================================================

const getPageAction = createAction({
  name: 'get_page',
  displayName: 'Get Page',
  description: 'Get a Confluence page by ID',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', description: 'Page ID or title to retrieve', required: true }),
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { pageId } = context.propsValue as any
    return confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, `/pages/${pageId}?body-format=storage`)
  },
})

const createPageAction = createAction({
  name: 'create_page',
  displayName: 'Create Page',
  description: 'Create a new Confluence page',
  requireAuth: true,
  props: {
    space: spaceDropdown,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', description: 'Page content in Confluence storage format or plain text', required: true }),
    parentPageId: Property.ShortText({ displayName: 'Parent Page ID', description: 'Optional parent page ID', required: false }),
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { space, title, body, parentPageId } = context.propsValue as any
    const payload: Record<string, unknown> = {
      spaceId: space,
      status: 'current',
      title,
      body: {
        representation: 'storage',
        value: body,
      },
    }
    if (parentPageId) payload.parentId = parentPageId
    return confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, '/pages', 'POST', payload)
  },
})

const updatePageAction = createAction({
  name: 'update_page',
  displayName: 'Update Page',
  description: 'Update an existing Confluence page',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', description: 'New title (optional)', required: false }),
    body: Property.LongText({ displayName: 'Body', description: 'New page content (optional)', required: false }),
    versionMessage: Property.ShortText({ displayName: 'Version Message', description: 'Message describing the update', required: false }),
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { pageId, title, body, versionMessage } = context.propsValue as any
    // First GET the page to get current version number
    const currentPage = await confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, `/pages/${pageId}?body-format=storage`)
    const currentVersion = currentPage.version?.number || 1
    const payload: Record<string, unknown> = {
      id: pageId,
      status: 'current',
      title: title || currentPage.title,
      version: {
        number: currentVersion + 1,
        ...(versionMessage ? { message: versionMessage } : {}),
      },
    }
    if (body) {
      payload.body = {
        representation: 'storage',
        value: body,
      }
    } else {
      payload.body = currentPage.body?.storage || { representation: 'storage', value: '' }
    }
    return confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, `/pages/${pageId}`, 'PUT', payload)
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search Confluence content using CQL',
  requireAuth: true,
  props: {
    cql: Property.ShortText({ displayName: 'CQL Query', description: 'CQL query, e.g. type=page AND space=DEV AND text~"query"', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { cql, limit } = context.propsValue as any
    const params = new URLSearchParams({ cql, limit: String(limit ?? 25) })
    return confluenceRequest(`${instanceUrl}/wiki/rest/api`, token, `/content/search?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Confluence API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /wiki/api/v2 (e.g. /pages or /spaces)', required: true }),
    body: Property.LongText({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.LongText({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params) {
      try {
        const parsed = JSON.parse(query_params)
        const params = new URLSearchParams(parsed)
        fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
      } catch {
        throw new Error('Invalid JSON in query parameters')
      }
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      try {
        parsedBody = JSON.parse(body)
      } catch {
        throw new Error('Invalid JSON in request body')
      }
    }
    return confluenceRequest(`${instanceUrl}/wiki/api/v2`, token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (1 — polling)
// ============================================================================

const newPageTrigger = createTrigger({
  name: 'new_page',
  displayName: 'New Page',
  description: 'Triggers when a new page is created in a space',
  type: TriggerStrategy.POLLING,
  props: {
    space: spaceDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { instanceUrl, token } = getAuth(context)
    const { space } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const cql = `type=page AND space.id=${space} AND created >= "${lastPoll}" ORDER BY created DESC`
    const params = new URLSearchParams({ cql, limit: '20' })
    const data = await confluenceRequest(`${instanceUrl}/wiki/rest/api`, token, `/content/search?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    const results = data.results || []
    return (Array.isArray(results) ? results : [])
      .filter((p: any) => {
        const createdDate = p.history?.createdDate || p.created
        return createdDate && new Date(createdDate) > new Date(lastPoll)
      })
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const confluence = createPiece({
  displayName: 'Confluence',
  description: 'Create, organize, and collaborate on content with Confluence',
  logoUrl: 'https://weavz.io/integrations/confluence.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: confluenceAuth,
  actions: [
    getPageAction,
    createPageAction,
    updatePageAction,
    searchAction,
    customApiCallAction,
  ],
  triggers: [
    newPageTrigger,
  ],
})
