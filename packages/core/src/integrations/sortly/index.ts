import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.sortly.co/api/v1'
const MAX_PER_PAGE = 100

// Official Sortly API docs checked 2026-06-22:
// https://developer.sortly.com/
// https://help.sortly.com/hc/en-us/articles/6515368639643-Sortly-API-Overview

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Sortly ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPerPage(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 50
  return Math.max(1, Math.min(MAX_PER_PAGE, Math.trunc(number)))
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const record = payload as JsonObject
  const message = record.message ?? record.error ?? record.errors
  if (typeof message === 'string') return message
  return fallback
}

async function sortlyRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(auth, 'Sortly secret key')}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Sortly API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmInventoryChange(value: unknown, action: string): void {
  if (value !== true) throw new Error(`${action} requires inventory data-change confirmation.`)
}

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items/Folders',
  description: 'List Sortly items and folders with bounded pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    parentId: Property.ShortText({ displayName: 'Parent ID', required: false }),
    query: Property.Json({ displayName: 'Extra Query', description: 'Optional Sortly query parameters as a JSON object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sortlyRequest(context.auth, '/items', {
      query: cleanObject({
        page: Math.max(1, Math.trunc(Number(props.page ?? 1))),
        per_page: boundedPerPage(props.perPage),
        parent_id: props.parentId,
        ...parseJsonObject(props.query, 'Extra Query'),
      }),
    })
  },
})

const listRecentItemsAction = createAction({
  name: 'list_recent_items',
  displayName: 'List Recent Items',
  description: 'List recent Sortly items and folders.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sortlyRequest(context.auth, '/items/recent', {
      query: { page: Math.max(1, Math.trunc(Number(props.page ?? 1))), per_page: boundedPerPage(props.perPage) },
    })
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item/Folder',
  description: 'Get one Sortly item or folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sortlyRequest(context.auth, `/items/${encodeSegment(props.itemId, 'Item ID')}`)
  },
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item/Folder',
  description: 'Create a Sortly item or folder.',
  requireAuth: true,
  props: {
    item: Property.Json({ displayName: 'Item', description: 'Sortly item/folder JSON body.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCreate, 'Create item')
    return sortlyRequest(context.auth, '/items', { method: 'POST', body: parseJsonObject(props.item, 'Item') })
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item/Folder',
  description: 'Update a Sortly item or folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    item: Property.Json({ displayName: 'Item', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpdate, 'Update item')
    return sortlyRequest(context.auth, `/items/${encodeSegment(props.itemId, 'Item ID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.item, 'Item'),
    })
  },
})

const deleteItemAction = createAction({
  name: 'delete_item',
  displayName: 'Delete Item/Folder',
  description: 'Delete a Sortly item or folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmDelete, 'Delete item')
    return sortlyRequest(context.auth, `/items/${encodeSegment(props.itemId, 'Item ID')}`, { method: 'DELETE' })
  },
})

const moveItemAction = createAction({
  name: 'move_item',
  displayName: 'Move Item/Folder',
  description: 'Move a Sortly item or folder to another folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    destination: Property.Json({ displayName: 'Destination', description: 'Sortly move JSON body.', required: true }),
    confirmMove: Property.Checkbox({ displayName: 'Confirm Move', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmMove, 'Move item')
    return sortlyRequest(context.auth, `/items/${encodeSegment(props.itemId, 'Item ID')}/move`, {
      method: 'POST',
      body: parseJsonObject(props.destination, 'Destination'),
    })
  },
})

const copyItemAction = createAction({
  name: 'copy_item',
  displayName: 'Copy Item/Folder',
  description: 'Copy a Sortly item or folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    options: Property.Json({ displayName: 'Options', description: 'Optional Sortly copy JSON body.', required: false }),
    confirmCopy: Property.Checkbox({ displayName: 'Confirm Copy', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCopy, 'Copy item')
    return sortlyRequest(context.auth, `/items/${encodeSegment(props.itemId, 'Item ID')}/copy`, {
      method: 'POST',
      body: parseJsonObject(props.options, 'Options'),
    })
  },
})

const listItemGroupsAction = createAction({
  name: 'list_item_groups',
  displayName: 'List Item Groups',
  description: 'List Sortly item groups.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sortlyRequest(context.auth, '/item_groups')
  },
})

const upsertItemGroupAction = createAction({
  name: 'upsert_item_group',
  displayName: 'Create Or Update Item Group',
  description: 'Create or update a Sortly item group.',
  requireAuth: true,
  props: {
    itemGroupId: Property.ShortText({ displayName: 'Item Group ID', description: 'Required for update, omitted for create.', required: false }),
    itemGroup: Property.Json({ displayName: 'Item Group', required: true }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Create or update item group')
    const itemGroupId = typeof props.itemGroupId === 'string' && props.itemGroupId.trim() ? props.itemGroupId : null
    return sortlyRequest(context.auth, itemGroupId ? `/item_groups/${encodeSegment(itemGroupId, 'Item Group ID')}` : '/item_groups', {
      method: itemGroupId ? 'PUT' : 'POST',
      body: parseJsonObject(props.itemGroup, 'Item Group'),
    })
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List Sortly alerts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sortlyRequest(context.auth, '/alerts')
  },
})

const upsertAlertAction = createAction({
  name: 'upsert_alert',
  displayName: 'Create Or Update Alert',
  description: 'Create or update a Sortly alert.',
  requireAuth: true,
  props: {
    alertId: Property.ShortText({ displayName: 'Alert ID', description: 'Required for update, omitted for create.', required: false }),
    alert: Property.Json({ displayName: 'Alert', required: true }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Create or update alert')
    const alertId = typeof props.alertId === 'string' && props.alertId.trim() ? props.alertId : null
    return sortlyRequest(context.auth, alertId ? `/alerts/${encodeSegment(alertId, 'Alert ID')}` : '/alerts', {
      method: alertId ? 'PUT' : 'POST',
      body: parseJsonObject(props.alert, 'Alert'),
    })
  },
})

const recentItemsTrigger = createTrigger({
  name: 'recent_items',
  displayName: 'Recent Items',
  description: 'Poll Sortly recent items after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 123, name: 'Warehouse Bin A', updated_at: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPollIso', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastPollIso = (await context.store.get('lastPollIso') as string) || new Date(0).toISOString()
    const result = await sortlyRequest(context.auth, '/items/recent', {
      query: { page: 1, per_page: boundedPerPage(props.perPage) },
    }) as JsonObject
    await context.store.put('lastPollIso', new Date().toISOString())
    const rows = Array.isArray(result.data) ? result.data as JsonObject[] : Array.isArray(result.items) ? result.items as JsonObject[] : []
    return rows.filter(row => {
      const updated = row.updated_at ?? row.updatedAt ?? row.modified_at
      return typeof updated !== 'string' || updated > lastPollIso
    })
  },
})

export const sortly = createPiece({
  displayName: 'Sortly',
  description: 'Automate Sortly inventory items, folders, item groups, alerts, moves, copies, and recent-item monitoring.',
  logoUrl: 'https://weavz.io/integrations/sortly.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Secret Key',
    description: 'Sortly Public API secret key used as the Bearer token.',
    required: true,
  }),
  actions: [
    listItemsAction,
    listRecentItemsAction,
    getItemAction,
    createItemAction,
    updateItemAction,
    deleteItemAction,
    moveItemAction,
    copyItemAction,
    listItemGroupsAction,
    upsertItemGroupAction,
    listAlertsAction,
    upsertAlertAction,
  ],
  triggers: [recentItemsTrigger],
})
