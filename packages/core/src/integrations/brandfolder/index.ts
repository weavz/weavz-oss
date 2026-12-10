import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://brandfolder.com/api/v4'

async function brandfolderRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Brandfolder API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get an asset by ID from Brandfolder',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
  },
  async run(context) {
    const { assetId } = context.propsValue as unknown as { assetId: string }
    return brandfolderRequest(context.auth as unknown as string, `/assets/${assetId}`)
  },
})

const createAssetAction = createAction({
  name: 'create_asset',
  displayName: 'Create Asset',
  description: 'Create a new asset in a Brandfolder',
  requireAuth: true,
  props: {
    brandfolderId: Property.ShortText({ displayName: 'Brandfolder ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    url: Property.ShortText({ displayName: 'File URL', required: true }),
  },
  async run(context) {
    const { brandfolderId, name, description, url } = context.propsValue as unknown as {
      brandfolderId: string; name: string; description?: string; url: string
    }
    const body: Record<string, unknown> = {
      data: {
        attributes: { name, ...(description && { description }) },
        attachments: [{ url }],
      },
    }
    return brandfolderRequest(context.auth as unknown as string, `/brandfolders/${brandfolderId}/assets`, 'POST', body)
  },
})

const getCollectionsAction = createAction({
  name: 'get_collections',
  displayName: 'Get Collections',
  description: 'List collections in a Brandfolder',
  requireAuth: true,
  props: {
    brandfolderId: Property.ShortText({ displayName: 'Brandfolder ID', required: true }),
  },
  async run(context) {
    const { brandfolderId } = context.propsValue as unknown as { brandfolderId: string }
    return brandfolderRequest(context.auth as unknown as string, `/brandfolders/${brandfolderId}/collections`)
  },
})

const searchAssetsAction = createAction({
  name: 'search_assets',
  displayName: 'Search Assets',
  description: 'Search assets in a Brandfolder',
  requireAuth: true,
  props: {
    brandfolderId: Property.ShortText({ displayName: 'Brandfolder ID', required: true }),
    search: Property.ShortText({ displayName: 'Search Query', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { brandfolderId, search, per_page } = context.propsValue as unknown as {
      brandfolderId: string; search?: string; per_page?: number
    }
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    params.set('per_page', String(per_page ?? 25))
    const query = params.toString() ? `?${params}` : ''
    return brandfolderRequest(context.auth as unknown as string, `/brandfolders/${brandfolderId}/assets${query}`)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File to Asset',
  description: 'Upload a file attachment to an existing asset in Brandfolder',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    url: Property.ShortText({ displayName: 'File URL', required: true }),
  },
  async run(context) {
    const { assetId, url } = context.propsValue as unknown as { assetId: string; url: string }
    return brandfolderRequest(context.auth as unknown as string, `/assets/${assetId}/attachments`, 'POST', {
      data: { attributes: { url } },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Brandfolder API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /assets)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return brandfolderRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const assetCreatedTrigger = createTrigger({
  name: 'asset_created',
  displayName: 'Asset Created',
  description: 'Triggers when a new asset is created in Brandfolder',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'logo.png' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await brandfolderRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['asset.create'],
    })
    await context.store.put('webhookId', result.id || result.data?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await brandfolderRequest(token, `/webhooks/${webhookId}`, 'DELETE')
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
  description: 'Triggers when an asset is updated in Brandfolder',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'logo.png' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await brandfolderRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['asset.update'],
    })
    await context.store.put('webhookId', result.id || result.data?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await brandfolderRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const brandfolder = createPiece({
  displayName: 'Brandfolder',
  description: 'Digital asset management platform for brand consistency',
  logoUrl: 'https://weavz.io/integrations/brandfolder.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Brandfolder API key',
    required: true,
  }),
  actions: [getAssetAction, createAssetAction, getCollectionsAction, searchAssetsAction, uploadFileAction, customApiCallAction],
  triggers: [assetCreatedTrigger, assetUpdatedTrigger],
})
