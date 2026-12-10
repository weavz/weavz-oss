import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.webflow.com/v2'
const WEBFLOW_SCOPES = ['sites:read', 'cms:read', 'cms:write']

function webflowToken(auth: unknown): string {
  const value = auth as { access_token?: string; props?: { access_token?: string } }
  const token = value?.props?.access_token ?? value?.access_token
  if (!token) throw new Error('Missing Webflow OAuth access token')
  return token
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object`)
  try {
    const parsed = JSON.parse(value) as unknown
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} must be a JSON object`)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof Error && error.message.includes('must be a JSON object')) throw error
    throw new Error(`Invalid JSON in ${label}`)
  }
}

function parseStringArray(value: unknown, label: string): string[] {
  if (value == null || value === '') return []
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean)
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON array or comma-separated list`)
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array`)
      return parsed.map(item => String(item)).filter(Boolean)
    } catch (error) {
      if (error instanceof Error && error.message.includes('must be a JSON array')) throw error
      throw new Error(`Invalid JSON in ${label}`)
    }
  }
  return trimmed.split(',').map(item => item.trim()).filter(Boolean)
}

async function webflowRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${webflowToken(auth)}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Webflow API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return { success: true }
  return response.json()
}

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List Webflow sites accessible to the bearer token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return webflowRequest(context.auth, '/sites')
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List CMS collections for a Webflow site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    return webflowRequest(context.auth, `/sites/${siteId}/collections`)
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get schema and metadata for a Webflow CMS collection.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  async run(context) {
    const { collectionId } = context.propsValue as unknown as { collectionId: string }
    return webflowRequest(context.auth, `/collections/${collectionId}`)
  },
})

const listCollectionItemsAction = createAction({
  name: 'list_collection_items',
  displayName: 'List Collection Items',
  description: 'List staged or live CMS collection items.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    source: Property.StaticDropdown({
      displayName: 'Source',
      required: false,
      defaultValue: 'staged',
      options: {
        options: [
          { label: 'Staged', value: 'staged' },
          { label: 'Live', value: 'live' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    cmsLocaleId: Property.ShortText({ displayName: 'CMS Locale ID', required: false }),
  },
  async run(context) {
    const { collectionId, source, limit, offset, cmsLocaleId } = context.propsValue as unknown as {
      collectionId: string
      source?: string
      limit?: number
      offset?: number
      cmsLocaleId?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(Math.min(Math.max(Number(limit ?? 50), 1), 100)))
    params.set('offset', String(Math.max(Number(offset ?? 0), 0)))
    if (cmsLocaleId) params.set('cmsLocaleId', cmsLocaleId)
    const livePath = source === 'live' ? '/live' : ''
    return webflowRequest(context.auth, `/collections/${collectionId}/items${livePath}?${params}`)
  },
})

const getCollectionItemAction = createAction({
  name: 'get_collection_item',
  displayName: 'Get Collection Item',
  description: 'Get a staged or live CMS collection item.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    source: Property.StaticDropdown({
      displayName: 'Source',
      required: false,
      defaultValue: 'staged',
      options: {
        options: [
          { label: 'Staged', value: 'staged' },
          { label: 'Live', value: 'live' },
        ],
      },
    }),
    cmsLocaleId: Property.ShortText({ displayName: 'CMS Locale ID', required: false }),
  },
  async run(context) {
    const { collectionId, itemId, source, cmsLocaleId } = context.propsValue as unknown as {
      collectionId: string
      itemId: string
      source?: string
      cmsLocaleId?: string
    }
    const params = new URLSearchParams()
    if (cmsLocaleId) params.set('cmsLocaleId', cmsLocaleId)
    const livePath = source === 'live' ? '/live' : ''
    const query = params.toString()
    return webflowRequest(context.auth, `/collections/${collectionId}/items${livePath}/${itemId}${query ? `?${query}` : ''}`)
  },
})

const createCollectionItemAction = createAction({
  name: 'create_collection_item',
  displayName: 'Create Collection Item',
  description: 'Create a staged CMS collection item. Publishing is a separate explicit action.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    fieldData: Property.Json({ displayName: 'Field Data', description: 'Webflow fieldData object. Include name and slug when required by the collection.', required: true }),
    isDraft: Property.Checkbox({ displayName: 'Draft', required: false, defaultValue: true }),
    isArchived: Property.Checkbox({ displayName: 'Archived', required: false, defaultValue: false }),
    cmsLocaleIds: Property.LongText({ displayName: 'CMS Locale IDs', description: 'Optional JSON array or comma-separated locale IDs.', required: false }),
  },
  async run(context) {
    const { collectionId, fieldData, isDraft, isArchived, cmsLocaleIds } = context.propsValue as unknown as {
      collectionId: string
      fieldData: unknown
      isDraft?: boolean
      isArchived?: boolean
      cmsLocaleIds?: unknown
    }
    const body: Record<string, unknown> = {
      fieldData: parseJsonObject(fieldData, 'field data'),
      isDraft: isDraft ?? true,
      isArchived: isArchived ?? false,
    }
    const localeIds = parseStringArray(cmsLocaleIds, 'CMS locale IDs')
    if (localeIds.length > 0) body.cmsLocaleIds = localeIds
    return webflowRequest(context.auth, `/collections/${collectionId}/items`, 'POST', body)
  },
})

const updateCollectionItemAction = createAction({
  name: 'update_collection_item',
  displayName: 'Update Collection Item',
  description: 'Update a staged CMS collection item. Publishing is a separate explicit action.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    fieldData: Property.Json({ displayName: 'Field Data', description: 'Fields to update inside Webflow fieldData.', required: true }),
    isDraft: Property.Checkbox({ displayName: 'Draft', required: false }),
    isArchived: Property.Checkbox({ displayName: 'Archived', required: false }),
    cmsLocaleId: Property.ShortText({ displayName: 'CMS Locale ID', required: false }),
  },
  async run(context) {
    const { collectionId, itemId, fieldData, isDraft, isArchived, cmsLocaleId } = context.propsValue as unknown as {
      collectionId: string
      itemId: string
      fieldData: unknown
      isDraft?: boolean
      isArchived?: boolean
      cmsLocaleId?: string
    }
    const item: Record<string, unknown> = {
      id: itemId,
      fieldData: parseJsonObject(fieldData, 'field data'),
    }
    if (typeof isDraft === 'boolean') item.isDraft = isDraft
    if (typeof isArchived === 'boolean') item.isArchived = isArchived
    if (cmsLocaleId) item.cmsLocaleId = cmsLocaleId
    return webflowRequest(context.auth, `/collections/${collectionId}/items`, 'PATCH', { items: [item] })
  },
})

const publishCollectionItemsAction = createAction({
  name: 'publish_collection_items',
  displayName: 'Publish Collection Items',
  description: 'Publish one or more staged Webflow CMS items. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    itemIds: Property.LongText({ displayName: 'Item IDs', description: 'JSON array or comma-separated item IDs to publish.', required: true }),
    cmsLocaleIds: Property.LongText({ displayName: 'CMS Locale IDs', description: 'Optional JSON array or comma-separated locale IDs.', required: false }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish', description: 'Must be checked to publish Webflow CMS items.', required: true, defaultValue: false }),
  },
  async run(context) {
    const { collectionId, itemIds, cmsLocaleIds, confirmPublish } = context.propsValue as unknown as {
      collectionId: string
      itemIds: unknown
      cmsLocaleIds?: unknown
      confirmPublish?: boolean
    }
    if (!confirmPublish) throw new Error('Confirm Publish must be checked before publishing collection items')
    const body: Record<string, unknown> = {
      itemIds: parseStringArray(itemIds, 'item IDs'),
    }
    if ((body.itemIds as string[]).length === 0) throw new Error('At least one item ID is required')
    const localeIds = parseStringArray(cmsLocaleIds, 'CMS locale IDs')
    if (localeIds.length > 0) body.cmsLocaleIds = localeIds
    return webflowRequest(context.auth, `/collections/${collectionId}/items/publish`, 'POST', body)
  },
})

export const webflow = createPiece({
  displayName: 'Webflow',
  description: 'Create, update, and publish Webflow CMS content',
  logoUrl: 'https://weavz.io/integrations/webflow.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: `Connect Webflow with OAuth. Required scopes: ${WEBFLOW_SCOPES.join(', ')}.`,
    required: true,
    authUrl: 'https://webflow.com/oauth/authorize',
    tokenUrl: 'https://api.webflow.com/oauth/access_token',
    scope: WEBFLOW_SCOPES,
  }),
  actions: [
    listSitesAction,
    listCollectionsAction,
    getCollectionAction,
    listCollectionItemsAction,
    getCollectionItemAction,
    createCollectionItemAction,
    updateCollectionItemAction,
    publishCollectionItemsAction,
  ],
  triggers: [],
})
