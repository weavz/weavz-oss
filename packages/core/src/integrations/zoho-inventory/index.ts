import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://www.zohoapis.com/inventory/v1'
const MAX_PER_PAGE = 200

// Official Zoho Inventory docs checked 2026-06-22:
// https://www.zoho.com/inventory/api/v1/introduction/
// https://www.zoho.com/inventory/api/v1/oauth/
// https://www.zoho.com/inventory/api/v1/items/
// https://www.zoho.com/inventory/api/v1/purchaseorders/

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('Zoho Inventory OAuth access token is missing.')
  return token
}

function apiBase(auth: unknown): string {
  const domain = (auth as { api_domain?: string })?.api_domain
  if (typeof domain === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(domain)) return `${domain.replace(/\/$/, '')}/inventory/v1`
  return DEFAULT_BASE_URL
}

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
    throw new Error(`Zoho Inventory ${label} must be a single path segment.`)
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
  const code = record.code
  const message = record.message
  if (typeof message === 'string') return code ? `${message} (code: ${code})` : message
  return fallback
}

async function zohoInventoryRequest(
  auth: unknown,
  organizationId: string,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${apiBase(auth)}${path}`)
  url.searchParams.set('organization_id', organizationId)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Zoho-oauthtoken ${accessToken(auth)}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Zoho Inventory API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps() {
  return {
    organizationId: Property.ShortText({ displayName: 'Organization ID', description: 'Zoho Inventory organization_id.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 50 }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return {
    page: Math.max(1, Math.trunc(Number(props.page ?? 1))),
    per_page: boundedPerPage(props.perPage),
  }
}

function listAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  extraProps?: Record<string, any>
  query?: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: { ...pageProps(), ...(config.extraProps ?? {}) },
    async run(context) {
      const props = context.propsValue as JsonObject & { organizationId: string }
      return zohoInventoryRequest(context.auth, props.organizationId, config.path, {
        query: cleanObject({ ...pageQuery(props), ...(config.query?.(props) ?? {}) }),
      })
    },
  })
}

function getAction(config: { name: string; displayName: string; description: string; idName: string; idDisplay: string; path: (id: string) => string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { organizationId: string }
      return zohoInventoryRequest(context.auth, props.organizationId, config.path(encodeSegment(props[config.idName], config.idDisplay)))
    },
  })
}

function writeAction(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonObject) => string
  method: string
  bodyName: string
  confirmName: string
  confirmLabel: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      body: Property.Json({ displayName: config.bodyName, required: true }),
      [config.confirmName]: Property.Checkbox({ displayName: config.confirmLabel, required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { organizationId: string }
      if (props[config.confirmName] !== true) throw new Error(`${config.displayName} requires inventory data-change confirmation.`)
      return zohoInventoryRequest(context.auth, props.organizationId, config.path(props), {
        method: config.method,
        body: parseJsonObject(props.body, config.bodyName),
      })
    },
  })
}

function deleteAction(config: { name: string; displayName: string; description: string; idName: string; idDisplay: string; path: (id: string) => string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
      confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { organizationId: string }
      if (props.confirmDelete !== true) throw new Error(`${config.displayName} requires deletion confirmation.`)
      return zohoInventoryRequest(context.auth, props.organizationId, config.path(encodeSegment(props[config.idName], config.idDisplay)), { method: 'DELETE' })
    },
  })
}

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Zoho Inventory organizations available to the OAuth connection.',
  requireAuth: true,
  props: {},
  async run(context) {
    const url = new URL(`${apiBase(context.auth)}/organizations`)
    const response = await fetch(url.toString(), {
      headers: { Accept: 'application/json', Authorization: `Zoho-oauthtoken ${accessToken(context.auth)}` },
    })
    const parsed = await parseResponse(response)
    if (!response.ok) throw new Error(`Zoho Inventory API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
    return parsed
  },
})

const listItemsAction = listAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List Zoho Inventory items.',
  path: '/items',
  extraProps: {
    searchText: Property.ShortText({ displayName: 'Search Text', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  query: props => ({ search_text: props.searchText, status: props.status }),
})

const getItemAction = getAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get one Zoho Inventory item.',
  idName: 'itemId',
  idDisplay: 'Item ID',
  path: id => `/items/${id}`,
})

const createItemAction = writeAction({
  name: 'create_item',
  displayName: 'Create Item',
  description: 'Create an item in Zoho Inventory.',
  path: () => '/items',
  method: 'POST',
  bodyName: 'Item',
  confirmName: 'confirmCreate',
  confirmLabel: 'Confirm Create',
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update a Zoho Inventory item.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    item: Property.Json({ displayName: 'Item', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string }
    if (props.confirmUpdate !== true) throw new Error('Update item requires inventory data-change confirmation.')
    return zohoInventoryRequest(context.auth, props.organizationId, `/items/${encodeSegment(props.itemId, 'Item ID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.item, 'Item'),
    })
  },
})

const listSalesOrdersAction = listAction({
  name: 'list_sales_orders',
  displayName: 'List Sales Orders',
  description: 'List Zoho Inventory sales orders.',
  path: '/salesorders',
  extraProps: { status: Property.ShortText({ displayName: 'Status', required: false }) },
  query: props => ({ status: props.status }),
})

const getSalesOrderAction = getAction({
  name: 'get_sales_order',
  displayName: 'Get Sales Order',
  description: 'Get one Zoho Inventory sales order.',
  idName: 'salesOrderId',
  idDisplay: 'Sales Order ID',
  path: id => `/salesorders/${id}`,
})

const createSalesOrderAction = writeAction({
  name: 'create_sales_order',
  displayName: 'Create Sales Order',
  description: 'Create a sales order in Zoho Inventory.',
  path: () => '/salesorders',
  method: 'POST',
  bodyName: 'Sales Order',
  confirmName: 'confirmCreate',
  confirmLabel: 'Confirm Create',
})

const updateSalesOrderAction = createAction({
  name: 'update_sales_order',
  displayName: 'Update Sales Order',
  description: 'Update a Zoho Inventory sales order.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    salesOrderId: Property.ShortText({ displayName: 'Sales Order ID', required: true }),
    salesOrder: Property.Json({ displayName: 'Sales Order', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string }
    if (props.confirmUpdate !== true) throw new Error('Update sales order requires inventory data-change confirmation.')
    return zohoInventoryRequest(context.auth, props.organizationId, `/salesorders/${encodeSegment(props.salesOrderId, 'Sales Order ID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.salesOrder, 'Sales Order'),
    })
  },
})

const deleteSalesOrderAction = deleteAction({
  name: 'delete_sales_order',
  displayName: 'Delete Sales Order',
  description: 'Delete a Zoho Inventory sales order.',
  idName: 'salesOrderId',
  idDisplay: 'Sales Order ID',
  path: id => `/salesorders/${id}`,
})

const listPurchaseOrdersAction = listAction({
  name: 'list_purchase_orders',
  displayName: 'List Purchase Orders',
  description: 'List Zoho Inventory purchase orders.',
  path: '/purchaseorders',
  extraProps: { status: Property.ShortText({ displayName: 'Status', required: false }) },
  query: props => ({ status: props.status }),
})

const createPurchaseOrderAction = writeAction({
  name: 'create_purchase_order',
  displayName: 'Create Purchase Order',
  description: 'Create a purchase order in Zoho Inventory.',
  path: () => '/purchaseorders',
  method: 'POST',
  bodyName: 'Purchase Order',
  confirmName: 'confirmCreate',
  confirmLabel: 'Confirm Create',
})

const createItemAdjustmentAction = writeAction({
  name: 'create_item_adjustment',
  displayName: 'Create Item Adjustment',
  description: 'Create an item adjustment in Zoho Inventory.',
  path: () => '/inventoryadjustments',
  method: 'POST',
  bodyName: 'Inventory Adjustment',
  confirmName: 'confirmAdjust',
  confirmLabel: 'Confirm Adjust',
})

const createPackageAction = writeAction({
  name: 'create_package',
  displayName: 'Create Package',
  description: 'Create a package in Zoho Inventory.',
  path: () => '/packages',
  method: 'POST',
  bodyName: 'Package',
  confirmName: 'confirmCreate',
  confirmLabel: 'Confirm Create',
})

const itemUpdatedTrigger = createTrigger({
  name: 'item_updated',
  displayName: 'Item Updated',
  description: 'Poll Zoho Inventory items updated after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 50 }),
  },
  sampleData: { item_id: '460000000000001', name: 'Widget', last_modified_time: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastModifiedTime', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string }
    const lastModifiedTime = (await context.store.get('lastModifiedTime') as string) || new Date(0).toISOString()
    const result = await zohoInventoryRequest(context.auth, props.organizationId, '/items', {
      query: { page: 1, per_page: boundedPerPage(props.perPage), last_modified_time: lastModifiedTime },
    }) as JsonObject
    await context.store.put('lastModifiedTime', new Date().toISOString())
    return Array.isArray(result.items) ? result.items : []
  },
})

const zohoInventoryWebhookTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive Zoho Inventory webhook payloads from a Zoho workflow rule configured to the generated webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { module: 'salesorder', salesorder_id: '460000000000001' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const zohoInventory = createPiece({
  displayName: 'Zoho Inventory',
  description: 'Automate Zoho Inventory items, sales orders, purchase orders, stock adjustments, packages, organizations, and workflow webhooks.',
  logoUrl: 'https://weavz.io/integrations/zoho-inventory.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Zoho Inventory account',
    required: true,
    authUrl: 'https://accounts.zoho.com/oauth/v2/auth',
    tokenUrl: 'https://accounts.zoho.com/oauth/v2/token',
    scope: ['ZohoInventory.fullaccess.all'],
  }),
  actions: [
    listOrganizationsAction,
    listItemsAction,
    getItemAction,
    createItemAction,
    updateItemAction,
    listSalesOrdersAction,
    getSalesOrderAction,
    createSalesOrderAction,
    updateSalesOrderAction,
    deleteSalesOrderAction,
    listPurchaseOrdersAction,
    createPurchaseOrderAction,
    createItemAdjustmentAction,
    createPackageAction,
  ],
  triggers: [itemUpdatedTrigger, zohoInventoryWebhookTrigger],
})
