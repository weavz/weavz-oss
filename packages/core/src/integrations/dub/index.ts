import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.dub.co'

async function dubRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Dub API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createLinkAction = createAction({
  name: 'create_link',
  displayName: 'Create Link',
  description: 'Create a new short link',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Destination URL', description: 'The URL to shorten', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', description: 'The domain to use for the short link (e.g. dub.sh)', required: false }),
    key: Property.ShortText({ displayName: 'Custom Key', description: 'Custom slug for the short link', required: false }),
    title: Property.ShortText({ displayName: 'Title', description: 'Title of the link', required: false }),
    description: Property.LongText({ displayName: 'Description', description: 'Description of the link', required: false }),
    tags: Property.Array({ displayName: 'Tag IDs', description: 'Array of tag IDs to assign to the link', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', description: 'External ID for the link (useful for deduplication)', required: false }),
  },
  async run(context) {
    const { url, domain, key, title, description, tags, externalId } = context.propsValue as unknown as {
      url: string; domain?: string; key?: string; title?: string; description?: string; tags?: string[]; externalId?: string
    }
    const body: Record<string, unknown> = { url }
    if (domain) body.domain = domain
    if (key) body.key = key
    if (title) body.title = title
    if (description) body.description = description
    if (tags && tags.length > 0) body.tagIds = tags
    if (externalId) body.externalId = externalId
    return dubRequest(context.auth as unknown as string, '/links', 'POST', body)
  },
})

const getLinkAction = createAction({
  name: 'get_link',
  displayName: 'Get Link',
  description: 'Retrieve details of a specific link by ID',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', description: 'The ID of the link to retrieve', required: true }),
  },
  async run(context) {
    const { linkId } = context.propsValue as unknown as { linkId: string }
    return dubRequest(context.auth as unknown as string, `/links/${linkId}`)
  },
})

const listLinksAction = createAction({
  name: 'list_links',
  displayName: 'List Links',
  description: 'Retrieve a list of links for the authenticated workspace',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Filter links by domain', required: false }),
    tagId: Property.ShortText({ displayName: 'Tag ID', description: 'Filter links by tag ID', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search term to filter links', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { domain, tagId, search, page, pageSize } = context.propsValue as unknown as {
      domain?: string; tagId?: string; search?: string; page?: number; pageSize?: number
    }
    const params = new URLSearchParams()
    if (domain) params.set('domain', domain)
    if (tagId) params.set('tagId', tagId)
    if (search) params.set('search', search)
    if (page) params.set('page', String(page))
    if (pageSize) params.set('pageSize', String(pageSize))
    const query = params.toString() ? `?${params}` : ''
    return dubRequest(context.auth as unknown as string, `/links${query}`)
  },
})

const updateLinkAction = createAction({
  name: 'update_link',
  displayName: 'Update Link',
  description: 'Update an existing link by ID',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', description: 'The ID of the link to update', required: true }),
    url: Property.ShortText({ displayName: 'Destination URL', description: 'New destination URL', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', description: 'Archive the link', required: false }),
  },
  async run(context) {
    const { linkId, url, title, description, archived } = context.propsValue as unknown as {
      linkId: string; url?: string; title?: string; description?: string; archived?: boolean
    }
    const body: Record<string, unknown> = {}
    if (url !== undefined) body.url = url
    if (title !== undefined) body.title = title
    if (description !== undefined) body.description = description
    if (archived !== undefined) body.archived = archived
    return dubRequest(context.auth as unknown as string, `/links/${linkId}`, 'PATCH', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Dub API',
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
    return dubRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const linkClickedTrigger = createTrigger({
  name: 'link_clicked',
  displayName: 'Link Clicked',
  description: 'Triggers when a short link is clicked',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'link.clicked',
    createdAt: '2024-01-01T00:00:00.000Z',
    data: {
      link: { id: 'link_abc123', url: 'https://example.com', shortLink: 'https://dub.sh/abc123' },
      click: { id: 'click_xyz', timestamp: '2024-01-01T00:00:00.000Z', country: 'US', city: 'New York' },
    },
  },
  async onEnable(context) {
    const res = await dubRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      name: 'Weavz link.clicked',
      url: context.webhookUrl,
      triggers: ['link.clicked'],
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await dubRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const dub = createPiece({
  displayName: 'Dub',
  description: 'Link management platform for modern marketing teams',
  logoUrl: 'https://weavz.io/integrations/dub.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Dub API key. Find it in your Dub workspace settings under API Keys.',
    required: true,
  }),
  actions: [createLinkAction, getLinkAction, listLinksAction, updateLinkAction, customApiCallAction],
  triggers: [linkClickedTrigger],
})
