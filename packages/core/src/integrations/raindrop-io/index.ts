import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.raindrop.io/rest/v1'

async function raindropRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Raindrop.io API error (${response.status}): ${text}`)
  return data
}

function query(values: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

const collectionId = Property.Number({ displayName: 'Collection ID', description: 'Use 0 for all raindrops, -1 for unsorted, -99 for trash.', required: false })

const listRaindrops = createAction({
  name: 'list_raindrops',
  displayName: 'List Raindrops',
  description: 'Search and list bookmarks in a Raindrop.io collection.',
  requireAuth: true,
  props: {
    collectionId,
    search: Property.ShortText({ displayName: 'Search', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: -created or title.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { collectionId?: number; search?: string; sort?: string; page?: number; perPage?: number }
    const id = props.collectionId ?? 0
    return raindropRequest(context.auth as unknown as string, `/raindrops/${id}${query({
      search: props.search,
      sort: props.sort,
      page: props.page,
      perpage: props.perPage,
    })}`)
  },
})

const getRaindrop = createAction({
  name: 'get_raindrop',
  displayName: 'Get Raindrop',
  description: 'Get one bookmark by ID.',
  requireAuth: true,
  props: { raindropId: Property.Number({ displayName: 'Raindrop ID', required: true }) },
  async run(context) {
    const { raindropId } = context.propsValue as unknown as { raindropId: number }
    return raindropRequest(context.auth as unknown as string, `/raindrop/${raindropId}`)
  },
})

const createRaindrop = createAction({
  name: 'create_raindrop',
  displayName: 'Create Raindrop',
  description: 'Create a bookmark.',
  requireAuth: true,
  props: {
    link: Property.ShortText({ displayName: 'URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    excerpt: Property.LongText({ displayName: 'Excerpt', required: false }),
    collectionId,
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { link: string; title?: string; excerpt?: string; collectionId?: number; tags?: string[] }
    return raindropRequest(context.auth as unknown as string, '/raindrop', 'POST', {
      link: props.link,
      title: props.title,
      excerpt: props.excerpt,
      collection: props.collectionId !== undefined ? { $id: props.collectionId } : undefined,
      tags: props.tags,
    })
  },
})

const updateRaindrop = createAction({
  name: 'update_raindrop',
  displayName: 'Update Raindrop',
  description: 'Update bookmark fields, tags, or collection.',
  requireAuth: true,
  props: {
    raindropId: Property.Number({ displayName: 'Raindrop ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'PUT body accepted by Raindrop.io.', required: true }),
  },
  async run(context) {
    const { raindropId, fields } = context.propsValue as unknown as { raindropId: number; fields: Record<string, unknown> }
    return raindropRequest(context.auth as unknown as string, `/raindrop/${raindropId}`, 'PUT', fields)
  },
})

const deleteRaindrop = createAction({
  name: 'delete_raindrop',
  displayName: 'Delete Raindrop',
  description: 'Delete a bookmark.',
  requireAuth: true,
  props: { raindropId: Property.Number({ displayName: 'Raindrop ID', required: true }) },
  async run(context) {
    const { raindropId } = context.propsValue as unknown as { raindropId: number }
    return raindropRequest(context.auth as unknown as string, `/raindrop/${raindropId}`, 'DELETE')
  },
})

const listCollections = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List root and child collections.',
  requireAuth: true,
  props: {},
  async run(context) {
    const [root, child] = await Promise.all([
      raindropRequest(context.auth as unknown as string, '/collections'),
      raindropRequest(context.auth as unknown as string, '/collections/childrens'),
    ])
    return { root, child }
  },
})

const createCollection = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Raindrop.io collection.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    parentId: Property.Number({ displayName: 'Parent Collection ID', required: false }),
  },
  async run(context) {
    const { title, parentId } = context.propsValue as unknown as { title: string; parentId?: number }
    return raindropRequest(context.auth as unknown as string, '/collection', 'POST', { title, parent: parentId ? { $id: parentId } : undefined })
  },
})

const updateCollection = createAction({
  name: 'update_collection',
  displayName: 'Update Collection',
  description: 'Update a collection title, parent, or view settings.',
  requireAuth: true,
  props: {
    collectionId: Property.Number({ displayName: 'Collection ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const { collectionId, fields } = context.propsValue as unknown as { collectionId: number; fields: Record<string, unknown> }
    return raindropRequest(context.auth as unknown as string, `/collection/${collectionId}`, 'PUT', fields)
  },
})

const deleteCollection = createAction({
  name: 'delete_collection',
  displayName: 'Delete Collection',
  description: 'Delete a collection.',
  requireAuth: true,
  props: { collectionId: Property.Number({ displayName: 'Collection ID', required: true }) },
  async run(context) {
    const { collectionId } = context.propsValue as unknown as { collectionId: number }
    return raindropRequest(context.auth as unknown as string, `/collection/${collectionId}`, 'DELETE')
  },
})

const listTags = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List tags for a collection.',
  requireAuth: true,
  props: { collectionId },
  async run(context) {
    const { collectionId: id } = context.propsValue as unknown as { collectionId?: number }
    return raindropRequest(context.auth as unknown as string, `/tags/${id ?? 0}`)
  },
})

const exportRaindrops = createAction({
  name: 'export_raindrops',
  displayName: 'Export Raindrops',
  description: 'Create an export request for bookmarks.',
  requireAuth: true,
  props: {},
  async run(context) {
    return raindropRequest(context.auth as unknown as string, '/export', 'POST', {})
  },
})

const newRaindrop = createTrigger({
  name: 'new_raindrop',
  displayName: 'New Raindrop',
  description: 'Triggers when new bookmarks appear in a collection.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { collectionId },
  sampleData: { _id: 123, title: 'Saved bookmark', link: 'https://example.com' },
  async onEnable(context) {
    await context.store.put('lastCreated', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastCreated = ((await context.store.get('lastCreated')) as string) || new Date(0).toISOString()
    const { collectionId: id } = context.propsValue as unknown as { collectionId?: number }
    const result = await raindropRequest(context.auth as unknown as string, `/raindrops/${id ?? 0}${query({ sort: '-created', perpage: 50 })}`)
    await context.store.put('lastCreated', new Date().toISOString())
    const items = Array.isArray(result?.items) ? result.items : []
    return items.filter((item: any) => item.created && new Date(item.created) > new Date(lastCreated))
  },
})

export const raindropIo = createPiece({
  displayName: 'Raindrop.io',
  description: 'Manage bookmarks, collections, tags, exports, and saved-content polling in Raindrop.io.',
  logoUrl: 'https://weavz.io/integrations/raindrop-io.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Raindrop.io test token or OAuth access token.',
    required: true,
  }),
  actions: [
    listRaindrops,
    getRaindrop,
    createRaindrop,
    updateRaindrop,
    deleteRaindrop,
    listCollections,
    createCollection,
    updateCollection,
    deleteCollection,
    listTags,
    exportRaindrops,
  ],
  triggers: [newRaindrop],
})
