import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type CantoAuth = {
  accessToken: string
  domain: string
}

function getBaseUrl(domain: string): string {
  return `https://${domain}.canto.com`
}

async function cantoRequest(auth: CantoAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${getBaseUrl(auth.domain)}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Canto API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const searchAssetsAction = createAction({
  name: 'search_assets',
  displayName: 'Search Assets',
  description: 'Search for assets in Canto',
  requireAuth: true,
  props: {
    keyword: Property.ShortText({ displayName: 'Keyword', required: true }),
    scheme: Property.StaticDropdown({
      displayName: 'Scheme', required: false,
      options: { options: [
        { label: 'Image', value: 'image' },
        { label: 'Video', value: 'video' },
        { label: 'Document', value: 'document' },
        { label: 'Audio', value: 'audio' },
      ]},
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { keyword, scheme, limit } = context.propsValue as unknown as {
      keyword: string; scheme?: string; limit?: number
    }
    const auth = context.auth as unknown as CantoAuth
    const params = new URLSearchParams()
    params.set('keyword', keyword)
    if (scheme) params.set('scheme', scheme)
    params.set('limit', String(limit ?? 20))
    return cantoRequest(auth, `/api/v1/search?${params}`)
  },
})

const getFoldersAction = createAction({
  name: 'get_folders',
  displayName: 'Get Folders',
  description: 'Get the folder tree from Canto',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as CantoAuth
    return cantoRequest(auth, '/api/v1/tree')
  },
})

const uploadAssetAction = createAction({
  name: 'upload_asset',
  displayName: 'Upload Asset',
  description: 'Upload an asset to Canto via URL',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'File URL', required: true }),
    scheme: Property.ShortText({ displayName: 'Scheme', description: 'Asset type (image, video, document, audio)', required: false, defaultValue: 'image' }),
    albumId: Property.ShortText({ displayName: 'Album ID', description: 'Target album for the upload', required: false }),
  },
  async run(context) {
    const { url, scheme, albumId } = context.propsValue as unknown as {
      url: string; scheme?: string; albumId?: string
    }
    const auth = context.auth as unknown as CantoAuth
    const body: Record<string, unknown> = { url, scheme: scheme ?? 'image' }
    if (albumId) body.albumId = albumId
    return cantoRequest(auth, '/api/v1/upload', 'POST', body)
  },
})

const getMetadataAction = createAction({
  name: 'get_metadata',
  displayName: 'Get Asset Metadata',
  description: 'Get metadata for an asset from Canto',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
  },
  async run(context) {
    const { assetId } = context.propsValue as unknown as { assetId: string }
    const auth = context.auth as unknown as CantoAuth
    return cantoRequest(auth, `/api/v1/image/${assetId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Canto API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /api/v1/search)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as CantoAuth
    return cantoRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const assetUploadedTrigger = createTrigger({
  name: 'asset_uploaded',
  displayName: 'Asset Uploaded',
  description: 'Triggers when a new asset is uploaded to Canto',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'photo.jpg' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as CantoAuth
    const result = await cantoRequest(auth, '/api/v1/search?sortBy=time&sortDirection=descending')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.results || result.found || [])
    return items.filter((r: any) => {
      const date = r.created || r.time || r.created_at
      return date && new Date(date) > new Date(lastPoll)
    })
  },
})

// --- Piece ---

export const canto = createPiece({
  displayName: 'Canto',
  description: 'Digital asset management for visual brand content',
  logoUrl: 'https://weavz.io/integrations/canto.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Canto credentials',
    required: true,
    props: {
      accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
      domain: Property.ShortText({ displayName: 'Canto Domain', description: 'e.g. yourcompany (from yourcompany.canto.com)', required: true }),
    },
  }),
  actions: [searchAssetsAction, getFoldersAction, uploadAssetAction, getMetadataAction, customApiCallAction],
  triggers: [assetUploadedTrigger],
})
