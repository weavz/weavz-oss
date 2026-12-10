import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.getmatter.com/public/v1'

async function matterRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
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
  if (!response.ok) throw new Error(`Matter API error (${response.status}): ${text}`)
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

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get the authenticated Matter account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return matterRequest(context.auth as unknown as string, '/account')
  },
})

const listItems = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List saved Matter items.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string; limit?: number }
    return matterRequest(context.auth as unknown as string, `/items${query(props)}`)
  },
})

const search = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search saved Matter items.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { q: string; limit?: number }
    return matterRequest(context.auth as unknown as string, `/search${query(props)}`)
  },
})

const getItem = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Matter item.',
  requireAuth: true,
  props: { itemId: Property.ShortText({ displayName: 'Item ID', required: true }) },
  async run(context) {
    const { itemId } = context.propsValue as unknown as { itemId: string }
    return matterRequest(context.auth as unknown as string, `/items/${encodeURIComponent(itemId)}`)
  },
})

const saveItem = createAction({
  name: 'save_item',
  displayName: 'Save Item',
  description: 'Save a URL to Matter.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    return matterRequest(context.auth as unknown as string, '/items', 'POST', context.propsValue as unknown as Record<string, unknown>)
  },
})

const updateItem = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update a Matter item.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const { itemId, fields } = context.propsValue as unknown as { itemId: string; fields: Record<string, unknown> }
    return matterRequest(context.auth as unknown as string, `/items/${encodeURIComponent(itemId)}`, 'PATCH', fields)
  },
})

const deleteItem = createAction({
  name: 'delete_item',
  displayName: 'Delete Item',
  description: 'Delete a Matter item.',
  requireAuth: true,
  props: { itemId: Property.ShortText({ displayName: 'Item ID', required: true }) },
  async run(context) {
    const { itemId } = context.propsValue as unknown as { itemId: string }
    return matterRequest(context.auth as unknown as string, `/items/${encodeURIComponent(itemId)}`, 'DELETE')
  },
})

const listAnnotations = createAction({
  name: 'list_annotations',
  displayName: 'List Annotations',
  description: 'List Matter annotations, optionally for an item.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { itemId?: string; cursor?: string }
    return matterRequest(context.auth as unknown as string, `/annotations${query(props)}`)
  },
})

const updateAnnotation = createAction({
  name: 'update_annotation',
  displayName: 'Update Annotation',
  description: 'Update a Matter annotation.',
  requireAuth: true,
  props: {
    annotationId: Property.ShortText({ displayName: 'Annotation ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const { annotationId, fields } = context.propsValue as unknown as { annotationId: string; fields: Record<string, unknown> }
    return matterRequest(context.auth as unknown as string, `/annotations/${encodeURIComponent(annotationId)}`, 'PATCH', fields)
  },
})

const deleteAnnotation = createAction({
  name: 'delete_annotation',
  displayName: 'Delete Annotation',
  description: 'Delete a Matter annotation.',
  requireAuth: true,
  props: { annotationId: Property.ShortText({ displayName: 'Annotation ID', required: true }) },
  async run(context) {
    const { annotationId } = context.propsValue as unknown as { annotationId: string }
    return matterRequest(context.auth as unknown as string, `/annotations/${encodeURIComponent(annotationId)}`, 'DELETE')
  },
})

const listTags = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Matter tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return matterRequest(context.auth as unknown as string, '/tags')
  },
})

const addTagToItem = createAction({
  name: 'add_tag_to_item',
  displayName: 'Add Tag To Item',
  description: 'Add a tag to a Matter item.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    const { itemId, tag } = context.propsValue as unknown as { itemId: string; tag: string }
    return matterRequest(context.auth as unknown as string, `/items/${encodeURIComponent(itemId)}/tags`, 'POST', { tag })
  },
})

const newItem = createTrigger({
  name: 'new_item',
  displayName: 'New Item',
  description: 'Triggers when new Matter items are returned after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'item_123', title: 'Saved article', url: 'https://example.com' },
  async onEnable(context) {
    await context.store.put('lastCreatedAt', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastCreatedAt = ((await context.store.get('lastCreatedAt')) as string) || new Date(0).toISOString()
    const result = await matterRequest(context.auth as unknown as string, '/items?limit=50')
    await context.store.put('lastCreatedAt', new Date().toISOString())
    const items = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : []
    return items.filter((item: any) => item.createdAt && new Date(item.createdAt) > new Date(lastCreatedAt))
  },
})

export const matterReading = createPiece({
  displayName: 'Matter',
  description: 'Save, search, update, and monitor Matter reading-list items, annotations, and tags.',
  logoUrl: 'https://weavz.io/integrations/matter-reading.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Matter public API token.',
    required: true,
  }),
  actions: [getAccount, listItems, search, getItem, saveItem, updateItem, deleteItem, listAnnotations, updateAnnotation, deleteAnnotation, listTags, addTagToItem],
  triggers: [newItem],
})
