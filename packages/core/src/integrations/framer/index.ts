import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.framer.com/v1'

async function framerRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Framer API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List all sites in your Framer account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return framerRequest(context.auth as unknown as string, `/sites${params}`)
  },
})

const getSiteAction = createAction({
  name: 'get_site',
  displayName: 'Get Site',
  description: 'Get details for a specific site',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    return framerRequest(context.auth as unknown as string, `/sites/${id}`)
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List all pages for a specific site',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    return framerRequest(context.auth as unknown as string, `/sites/${siteId}/pages`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Framer API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /sites)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return framerRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const sitePublishedTrigger = createTrigger({
  name: 'site_published',
  displayName: 'Site Published',
  description: 'Triggers when a site is published',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'site_123',
    name: 'My Portfolio',
    publishedAt: '2025-01-15T10:00:00.000Z',
    url: 'https://myportfolio.framer.website',
  },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const sites = (await framerRequest(token, '/sites')) as { sites?: Array<Record<string, unknown>> }
    const siteList = sites.sites || (Array.isArray(sites) ? sites : [])
    const publishedMap: Record<string, string> = {}
    for (const site of siteList) {
      if (site.publishedAt) {
        publishedMap[site.id as string] = site.publishedAt as string
      }
    }
    await context.store.put('publishedMap', JSON.stringify(publishedMap))
  },
  async onDisable(context) {
    await context.store.delete('publishedMap')
  },
  async run(context) {
    const token = context.auth as unknown as string
    const storedMap = (await context.store.get('publishedMap')) as string | null
    const previousMap: Record<string, string> = storedMap ? JSON.parse(storedMap) : {}
    const sites = (await framerRequest(token, '/sites')) as { sites?: Array<Record<string, unknown>> }
    const siteList = sites.sites || (Array.isArray(sites) ? sites : [])
    const newPublishes: Array<Record<string, unknown>> = []
    const newMap: Record<string, string> = {}
    for (const site of siteList) {
      const id = site.id as string
      const publishedAt = site.publishedAt as string | undefined
      if (publishedAt) {
        newMap[id] = publishedAt
        if (!previousMap[id] || previousMap[id] !== publishedAt) {
          newPublishes.push(site)
        }
      }
    }
    await context.store.put('publishedMap', JSON.stringify(newMap))
    return newPublishes
  },
})

export const framer = createPiece({
  displayName: 'Framer',
  description: 'Website design and publishing platform',
  logoUrl: 'https://weavz.io/integrations/framer.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Framer API token',
    required: true,
  }),
  actions: [listSitesAction, getSiteAction, listPagesAction, customApiCallAction],
  triggers: [sitePublishedTrigger],
})
