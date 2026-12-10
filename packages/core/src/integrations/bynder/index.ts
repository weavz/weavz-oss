import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type BynderAuth = {
  accessToken: string
  domain: string
}

function getBaseUrl(domain: string): string {
  return `https://${domain}.bynder.com/api/v4`
}

async function bynderRequest(auth: BynderAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${getBaseUrl(auth.domain)}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Bynder API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const searchAssetsAction = createAction({
  name: 'search_assets',
  displayName: 'Search Assets',
  description: 'Search for assets in Bynder',
  requireAuth: true,
  props: {
    keyword: Property.ShortText({ displayName: 'Keyword', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Type', required: false,
      options: { options: [
        { label: 'Image', value: 'image' },
        { label: 'Document', value: 'document' },
        { label: 'Video', value: 'video' },
        { label: 'Audio', value: 'audio' },
      ]},
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { keyword, type, limit, page } = context.propsValue as unknown as {
      keyword?: string; type?: string; limit?: number; page?: number
    }
    const auth = context.auth as unknown as BynderAuth
    const params = new URLSearchParams()
    if (keyword) params.set('keyword', keyword)
    if (type) params.set('type', type)
    params.set('limit', String(limit ?? 50))
    if (page !== undefined) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return bynderRequest(auth, `/media${query}`)
  },
})

const uploadAssetAction = createAction({
  name: 'upload_asset',
  displayName: 'Upload Asset',
  description: 'Upload an asset to Bynder via URL',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    url: Property.ShortText({ displayName: 'File URL', description: 'URL of file to upload', required: true }),
    brandId: Property.ShortText({ displayName: 'Brand ID', required: true }),
  },
  async run(context) {
    const { name, url, brandId } = context.propsValue as unknown as {
      name: string; url: string; brandId: string
    }
    const auth = context.auth as unknown as BynderAuth
    return bynderRequest(auth, '/media/upload', 'POST', { name, url, brandId })
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get a collection by ID from Bynder',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  async run(context) {
    const { collectionId } = context.propsValue as unknown as { collectionId: string }
    const auth = context.auth as unknown as BynderAuth
    return bynderRequest(auth, `/collections/${collectionId}`)
  },
})

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a new collection in Bynder',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { name, description } = context.propsValue as unknown as { name: string; description?: string }
    const auth = context.auth as unknown as BynderAuth
    const body: Record<string, unknown> = { name }
    if (description) body.description = description
    return bynderRequest(auth, '/collections', 'POST', body)
  },
})

const getMetadataAction = createAction({
  name: 'get_metadata',
  displayName: 'Get Metadata Properties',
  description: 'Get all metaproperties from Bynder',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as BynderAuth
    return bynderRequest(auth, '/metaproperties')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Bynder API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /media)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as BynderAuth
    return bynderRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const assetUploadedTrigger = createTrigger({
  name: 'asset_uploaded',
  displayName: 'Asset Uploaded',
  description: 'Triggers when a new asset is uploaded to Bynder',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { mediaId: '123', name: 'photo.jpg' },
  async onEnable(context) {
    const auth = context.auth as unknown as BynderAuth
    const result = await bynderRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['media.create'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const auth = context.auth as unknown as BynderAuth
      await bynderRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const assetUpdatedTrigger = createTrigger({
  name: 'asset_updated',
  displayName: 'Asset Updated',
  description: 'Triggers when an asset is updated in Bynder',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { mediaId: '123', name: 'photo.jpg' },
  async onEnable(context) {
    const auth = context.auth as unknown as BynderAuth
    const result = await bynderRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['media.update'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const auth = context.auth as unknown as BynderAuth
      await bynderRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const bynder = createPiece({
  displayName: 'Bynder',
  description: 'Digital asset management platform',
  logoUrl: 'https://weavz.io/integrations/bynder.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Bynder credentials',
    required: true,
    props: {
      accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
      domain: Property.ShortText({ displayName: 'Bynder Domain', description: 'e.g. yourcompany (from yourcompany.bynder.com)', required: true }),
    },
  }),
  actions: [searchAssetsAction, uploadAssetAction, getCollectionAction, createCollectionAction, getMetadataAction, customApiCallAction],
  triggers: [assetUploadedTrigger, assetUpdatedTrigger],
})
