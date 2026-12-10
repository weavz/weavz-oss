import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// State KV Piece — scoped durable key-value state
// ============================================================================

const putAction = createAction({
  name: 'put',
  displayName: 'Put',
  description: 'Set a key-value pair in the store. Overwrites any existing value.',
  requireAuth: false,
  props: {
    key: Property.ShortText({
      displayName: 'Key',
      description: 'The key to store the value under',
      required: true,
    }),
    value: Property.Json({
      displayName: 'Value',
      description: 'The value to store (any JSON-serializable value)',
      required: true,
    }),
  },
  async run(context) {
    const key = context.propsValue.key as string
    const value = context.propsValue.value
    const kvStore = (context as any).__kvStore
    if (!kvStore) throw new Error('State KV not available')

    await kvStore.put(key, value)
    return { success: true, key }
  },
})

const getAction = createAction({
  name: 'get',
  displayName: 'Get',
  description: 'Get a value by key from the store.',
  requireAuth: false,
  props: {
    key: Property.ShortText({
      displayName: 'Key',
      description: 'The key to retrieve',
      required: true,
    }),
  },
  async run(context) {
    const key = context.propsValue.key as string
    const kvStore = (context as any).__kvStore
    if (!kvStore) throw new Error('State KV not available')

    const value = await kvStore.get(key)
    return { key, value, exists: value !== undefined }
  },
})

const deleteAction = createAction({
  name: 'delete',
  displayName: 'Delete',
  description: 'Delete a key-value pair from the store.',
  requireAuth: false,
  props: {
    key: Property.ShortText({
      displayName: 'Key',
      description: 'The key to delete',
      required: true,
    }),
  },
  async run(context) {
    const key = context.propsValue.key as string
    const kvStore = (context as any).__kvStore
    if (!kvStore) throw new Error('State KV not available')

    await kvStore.delete(key)
    return { success: true, key }
  },
})

const addToListAction = createAction({
  name: 'add_to_list',
  displayName: 'Add to List',
  description: 'Append a value to an array stored at the given key. Creates the array if it does not exist.',
  requireAuth: false,
  props: {
    key: Property.ShortText({
      displayName: 'Key',
      description: 'The key of the list',
      required: true,
    }),
    value: Property.Json({
      displayName: 'Value',
      description: 'The value to append to the list',
      required: true,
    }),
  },
  async run(context) {
    const key = context.propsValue.key as string
    const value = context.propsValue.value
    const kvStore = (context as any).__kvStore
    if (!kvStore) throw new Error('State KV not available')

    const current = await kvStore.get(key)
    const list = Array.isArray(current) ? current : []
    list.push(value)
    await kvStore.put(key, list)
    return { success: true, key, length: list.length }
  },
})

const removeFromListAction = createAction({
  name: 'remove_from_list',
  displayName: 'Remove from List',
  description: 'Remove occurrences of a value from an array stored at the given key.',
  requireAuth: false,
  props: {
    key: Property.ShortText({
      displayName: 'Key',
      description: 'The key of the list',
      required: true,
    }),
    value: Property.Json({
      displayName: 'Value',
      description: 'The value to remove from the list',
      required: true,
    }),
  },
  async run(context) {
    const key = context.propsValue.key as string
    const value = context.propsValue.value
    const kvStore = (context as any).__kvStore
    if (!kvStore) throw new Error('State KV not available')

    const current = await kvStore.get(key)
    if (!Array.isArray(current)) return { success: true, key, removed: 0 }

    const valueStr = JSON.stringify(value)
    const filtered = current.filter((item: unknown) => JSON.stringify(item) !== valueStr)
    const removed = current.length - filtered.length
    await kvStore.put(key, filtered)
    return { success: true, key, removed }
  },
})

export const kvStore = createPiece({
  displayName: 'State KV',
  description: 'Scoped key-value state for agents and workflows. Supports put, get, delete, and list operations across executions. Persistence scope is configured on the workspace integration.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [putAction, getAction, deleteAction, addToListAction, removeFromListAction],
  triggers: [],
})
