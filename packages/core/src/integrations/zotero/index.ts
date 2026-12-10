import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.zotero.org'

async function zoteroRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<{ data: any; lastModifiedVersion?: string }> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Zotero-API-Version': '3',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 304) return { data: [], lastModifiedVersion: response.headers.get('Last-Modified-Version') ?? undefined }
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Zotero API error (${response.status}): ${text}`)
  return { data, lastModifiedVersion: response.headers.get('Last-Modified-Version') ?? undefined }
}

function libraryPath(props: { libraryType: string; libraryId: string }): string {
  const type = props.libraryType === 'group' ? 'groups' : 'users'
  return `/${type}/${encodeURIComponent(props.libraryId)}`
}

function query(values: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

const libraryProps = {
  libraryType: Property.StaticDropdown({
    displayName: 'Library Type',
    required: true,
    defaultValue: 'user',
    options: { options: [
      { label: 'User', value: 'user' },
      { label: 'Group', value: 'group' },
    ] },
  }),
  libraryId: Property.ShortText({ displayName: 'Library ID', description: 'User ID or group ID.', required: true }),
}

const listItems = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List Zotero library items.',
  requireAuth: true,
  props: {
    ...libraryProps,
    q: Property.ShortText({ displayName: 'Search', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    start: Property.Number({ displayName: 'Start', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; q?: string; limit?: number; start?: number }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items${query({ q: props.q, limit: props.limit, start: props.start })}`)).data
  },
})

const getItem = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Zotero item by key.',
  requireAuth: true,
  props: {
    ...libraryProps,
    itemKey: Property.ShortText({ displayName: 'Item Key', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; itemKey: string }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items/${encodeURIComponent(props.itemKey)}`)).data
  },
})

const createItems = createAction({
  name: 'create_items',
  displayName: 'Create Items',
  description: 'Create one or more Zotero items from editable item JSON.',
  requireAuth: true,
  props: {
    ...libraryProps,
    items: Property.Array({ displayName: 'Items', description: 'Array of editable Zotero item JSON objects.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; items: unknown[] }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items`, 'POST', props.items)).data
  },
})

const updateItem = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Patch a Zotero item.',
  requireAuth: true,
  props: {
    ...libraryProps,
    itemKey: Property.ShortText({ displayName: 'Item Key', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; itemKey: string; fields: Record<string, unknown> }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items/${encodeURIComponent(props.itemKey)}`, 'PATCH', props.fields)).data
  },
})

const deleteItem = createAction({
  name: 'delete_item',
  displayName: 'Delete Item',
  description: 'Delete a Zotero item.',
  requireAuth: true,
  props: {
    ...libraryProps,
    itemKey: Property.ShortText({ displayName: 'Item Key', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; itemKey: string }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items/${encodeURIComponent(props.itemKey)}`, 'DELETE')).data
  },
})

const listCollections = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Zotero collections.',
  requireAuth: true,
  props: libraryProps,
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/collections`)).data
  },
})

const createCollection = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Zotero collection.',
  requireAuth: true,
  props: {
    ...libraryProps,
    collections: Property.Array({ displayName: 'Collections', description: 'Array of editable collection JSON objects.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string; collections: unknown[] }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/collections`, 'POST', props.collections)).data
  },
})

const listTags = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Zotero tags.',
  requireAuth: true,
  props: libraryProps,
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string }
    return (await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/tags`)).data
  },
})

const newOrUpdatedItems = createTrigger({
  name: 'new_or_updated_items',
  displayName: 'New Or Updated Items',
  description: 'Triggers when Zotero items are newer than the stored library version.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: libraryProps,
  sampleData: { key: 'ABCD1234', data: { title: 'Research item' } },
  async onEnable(context) {
    await context.store.put('lastModifiedVersion', '0')
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { libraryType: string; libraryId: string }
    const version = ((await context.store.get('lastModifiedVersion')) as string) || '0'
    const result = await zoteroRequest(context.auth as unknown as string, `${libraryPath(props)}/items${query({ since: version, limit: 100 })}`)
    if (result.lastModifiedVersion) await context.store.put('lastModifiedVersion', result.lastModifiedVersion)
    return Array.isArray(result.data) ? result.data : []
  },
})

export const zotero = createPiece({
  displayName: 'Zotero',
  description: 'Manage Zotero items, collections, tags, and polling for research libraries.',
  logoUrl: 'https://weavz.io/integrations/zotero.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Zotero API key with the needed library permissions.',
    required: true,
  }),
  actions: [listItems, getItem, createItems, updateItem, deleteItem, listCollections, createCollection, listTags],
  triggers: [newOrUpdatedItems],
})
