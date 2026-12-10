import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, customAuth, encodeSegment, isRecord, JsonObject, normalizeBaseUrl, requestJson } from '../iot-smart-home-common'

type OpenhabAuth = { baseUrl: string; apiToken?: string }

function getAuth(auth: unknown): OpenhabAuth {
  const value = customAuth<OpenhabAuth>(auth, 'openHAB connection')
  return { baseUrl: normalizeBaseUrl(value.baseUrl, 'openHAB base URL'), apiToken: String(value.apiToken ?? '').trim() || undefined }
}

async function openhabRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: string } = {}) {
  const auth = getAuth(authInput)
  const url = new URL(`${auth.baseUrl}${path}`)
  appendQuery(url, options.query)
  return requestJson('openHAB', url.toString(), {
    method: options.method ?? 'GET',
    headers: { Accept: 'application/json', ...(auth.apiToken ? { Authorization: `Bearer ${auth.apiToken}` } : {}), ...(options.body !== undefined ? { 'Content-Type': 'text/plain' } : {}) },
    ...(options.body !== undefined ? { body: options.body } : {}),
  })
}

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List openHAB Items with optional tag/type filters.',
  requireAuth: true,
  props: {
    recursive: Property.Checkbox({ displayName: 'Recursive', required: false, defaultValue: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tags.', required: false }),
    type: Property.ShortText({ displayName: 'Item Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openhabRequest(context.auth, '/rest/items', { query: { recursive: props.recursive ?? false, tags: props.tags, type: props.type } })
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get one openHAB Item by exact item name.',
  requireAuth: true,
  props: { itemName: Property.ShortText({ displayName: 'Item Name', required: true }) },
  async run(context) { return openhabRequest(context.auth, `/rest/items/${encodeSegment((context.propsValue as { itemName: string }).itemName, 'Item name')}`) },
})

const sendItemCommandAction = createAction({
  name: 'send_item_command',
  displayName: 'Send Item Command',
  description: 'Send a command such as ON, OFF, OPEN, CLOSED, or a numeric target to an openHAB Item.',
  requireAuth: true,
  props: { itemName: Property.ShortText({ displayName: 'Item Name', required: true }), command: Property.ShortText({ displayName: 'Command', required: true }) },
  async run(context) {
    const props = context.propsValue as { itemName: string; command: string }
    return openhabRequest(context.auth, `/rest/items/${encodeSegment(props.itemName, 'Item name')}`, { method: 'POST', body: props.command })
  },
})

const updateItemStateAction = createAction({
  name: 'update_item_state',
  displayName: 'Update Item State',
  description: 'Update an openHAB Item state directly through the REST state endpoint.',
  requireAuth: true,
  props: { itemName: Property.ShortText({ displayName: 'Item Name', required: true }), state: Property.ShortText({ displayName: 'State', required: true }) },
  async run(context) {
    const props = context.propsValue as { itemName: string; state: string }
    return openhabRequest(context.auth, `/rest/items/${encodeSegment(props.itemName, 'Item name')}/state`, { method: 'PUT', body: props.state })
  },
})

const listThingsAction = createAction({
  name: 'list_things',
  displayName: 'List Things',
  description: 'List openHAB Things and their status details.',
  requireAuth: true,
  props: {},
  async run(context) { return openhabRequest(context.auth, '/rest/things') },
})

const itemStateChangedTrigger = createTrigger({
  name: 'item_state_changed',
  displayName: 'Item State Changed',
  description: 'Poll openHAB Items and emit state changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { itemNamePrefix: Property.ShortText({ displayName: 'Item Name Prefix', required: false }) },
  sampleData: { name: 'KitchenLight', state: 'ON', type: 'Switch' },
  async onEnable(context) {
    const rows = await openhabRequest(context.auth, '/rest/items', { query: { recursive: false } }) as JsonObject[]
    await baselineState(context, 'openhab:items', rows.filter(isRecord))
  },
  async onDisable(context) { await context.store.delete('openhab:items') },
  async run(context) {
    const props = context.propsValue as { itemNamePrefix?: string }
    const rows = (await openhabRequest(context.auth, '/rest/items', { query: { recursive: false } }) as JsonObject[]).filter(isRecord)
    const filtered = props.itemNamePrefix ? rows.filter(row => String(row.name ?? '').startsWith(props.itemNamePrefix || '')) : rows
    return changedItems(context, 'openhab:items', filtered)
  },
})

export const openhab = createPiece({
  displayName: 'openHAB',
  description: 'openHAB REST API for items, things, state reads, state updates, commands, and polling state changes.',
  logoUrl: 'https://weavz.io/integrations/openhab.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Use a public HTTPS openHAB REST API URL and, when authentication is enabled, an API token.',
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Public HTTPS origin for openHAB, without a trailing slash.', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: false }),
    },
  }),
  actions: [listItemsAction, getItemAction, sendItemCommandAction, updateItemStateAction, listThingsAction],
  triggers: [itemStateChangedTrigger],
})
