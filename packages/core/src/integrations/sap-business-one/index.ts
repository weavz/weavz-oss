import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type SapBusinessOneAuth = {
  serviceLayerUrl?: string
  companyDb?: string
  username?: string
  password?: string
}

const MAX_TOP = 500

// Official SAP Business One Service Layer docs checked 2026-06-22:
// https://help.sap.com/doc/056f69366b5345a386bb8149f1700c19/10.0/en-US/Service%20Layer%20API%20Reference.html
// https://help.sap.com/doc/fc2f5477516c404c8bf9ad1315a17238/10.0/en-US/Working_with_SAP_Business_One_Service_Layer.pdf

const sapBusinessOneAuth = PieceAuth.CustomAuth({
  displayName: 'SAP Business One Service Layer',
  required: true,
  props: {
    serviceLayerUrl: Property.ShortText({
      displayName: 'Service Layer URL',
      description: 'Public HTTPS Service Layer URL, for example https://sap.example.com:50000/b1s/v1.',
      required: true,
    }),
    companyDb: Property.ShortText({
      displayName: 'Company Database',
      required: true,
    }),
    username: Property.ShortText({
      displayName: 'Username',
      required: true,
    }),
    password: PieceAuth.SecretText({
      displayName: 'Password',
      required: true,
    }),
  },
})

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
    throw new Error(`SAP Business One ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function getAuth(auth: unknown): { serviceLayerUrl: string; companyDb: string; username: string; password: string } {
  const props = customAuthProps<SapBusinessOneAuth>(auth, 'SAP Business One authentication')
  const rawUrl = normalizePublicHttpsServiceUrl(props.serviceLayerUrl, 'SAP Business One Service Layer URL')
  const serviceLayerUrl = /\/b1s\/v\d+$/i.test(rawUrl) ? rawUrl : `${rawUrl}/b1s/v1`
  const companyDb = props.companyDb?.trim()
  const username = props.username?.trim()
  const password = props.password
  if (!companyDb || !username || !password) throw new Error('SAP Business One company database, username, and password are required.')
  return { serviceLayerUrl, companyDb, username, password }
}

function boundedTop(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_TOP, Math.trunc(number)))
}

function cookieHeader(setCookie: string | null): string {
  if (!setCookie) throw new Error('SAP Business One login did not return a session cookie.')
  return setCookie
    .split(/,(?=\s*[^;,\s]+=)/)
    .map(part => part.trim().split(';')[0])
    .filter(Boolean)
    .join('; ')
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
  const error = record.error
  if (error && typeof error === 'object') {
    const message = (error as JsonObject).message
    if (typeof message === 'string') return message
    if (message && typeof message === 'object' && typeof (message as JsonObject).value === 'string') return (message as JsonObject).value as string
  }
  const message = record.message
  if (typeof message === 'string') return message
  return fallback
}

async function login(auth: ReturnType<typeof getAuth>): Promise<string> {
  const response = await fetch(`${auth.serviceLayerUrl}/Login`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CompanyDB: auth.companyDb,
      UserName: auth.username,
      Password: auth.password,
    }),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`SAP Business One login error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return cookieHeader(response.headers.get('set-cookie'))
}

async function logout(auth: ReturnType<typeof getAuth>, cookie: string): Promise<void> {
  try {
    await fetch(`${auth.serviceLayerUrl}/Logout`, { method: 'POST', headers: { Cookie: cookie } })
  } catch {
    // Best-effort session cleanup.
  }
}

async function sapRequest(
  originalAuth: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const auth = getAuth(originalAuth)
  const cookie = await login(auth)
  try {
    const method = options.method ?? 'GET'
    const url = new URL(`${auth.serviceLayerUrl}${path}`)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (hasValue(value)) url.searchParams.set(key, String(value))
    }
    const response = await fetch(url.toString(), {
      method,
      headers: {
        Accept: 'application/json',
        Cookie: cookie,
        ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
    })
    const parsed = await parseResponse(response)
    if (!response.ok) throw new Error(`SAP Business One API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
    return parsed
  } finally {
    await logout(auth, cookie)
  }
}

function confirmSapChange(value: unknown, action: string): void {
  if (value !== true) throw new Error(`${action} requires SAP Business One data-change confirmation.`)
}

function entityDropdown() {
  return Property.StaticDropdown({
    displayName: 'Entity',
    required: true,
    options: {
      options: [
        { label: 'Business Partners', value: 'BusinessPartners' },
        { label: 'Items', value: 'Items' },
        { label: 'Warehouses', value: 'Warehouses' },
        { label: 'Orders', value: 'Orders' },
        { label: 'Purchase Orders', value: 'PurchaseOrders' },
        { label: 'Invoices', value: 'Invoices' },
        { label: 'Inventory Gen Entries', value: 'InventoryGenEntries' },
        { label: 'Inventory Gen Exits', value: 'InventoryGenExits' },
        { label: 'Stock Transfers', value: 'StockTransfers' },
        { label: 'Production Orders', value: 'ProductionOrders' },
      ],
    },
  })
}

const listEntitiesAction = createAction({
  name: 'list_entities',
  displayName: 'List Entities',
  description: 'List SAP Business One Service Layer entities with OData query options.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    top: Property.Number({ displayName: 'Top', description: 'Maximum 500.', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData $filter expression.', required: false }),
    select: Property.ShortText({ displayName: 'Select', description: 'Optional comma-separated fields.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}`, {
      query: cleanObject({
        '$top': boundedTop(props.top),
        '$skip': Math.max(0, Math.trunc(Number(props.skip ?? 0))),
        '$filter': props.filter,
        '$select': props.select,
        '$orderby': props.orderBy,
      }),
    })
  },
})

const getEntityAction = createAction({
  name: 'get_entity',
  displayName: 'Get Entity',
  description: 'Get one SAP Business One entity by entity set and key expression.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    key: Property.ShortText({ displayName: 'Key Expression', description: "Example: 123 or 'C20000' depending on the entity key type.", required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}(${String(props.key).trim()})`)
  },
})

const createEntityAction = createAction({
  name: 'create_entity',
  displayName: 'Create Entity',
  description: 'Create a SAP Business One Service Layer entity.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    body: Property.Json({ displayName: 'Body', description: 'Entity JSON body.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmCreate, 'Create entity')
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}`, {
      method: 'POST',
      body: parseJsonObject(props.body, 'Body'),
    })
  },
})

const updateEntityAction = createAction({
  name: 'update_entity',
  displayName: 'Update Entity',
  description: 'Patch a SAP Business One Service Layer entity.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    key: Property.ShortText({ displayName: 'Key Expression', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmUpdate, 'Update entity')
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}(${String(props.key).trim()})`, {
      method: 'PATCH',
      body: parseJsonObject(props.body, 'Body'),
    })
  },
})

const deleteEntityAction = createAction({
  name: 'delete_entity',
  displayName: 'Delete Entity',
  description: 'Delete a SAP Business One Service Layer entity when the entity supports deletion.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    key: Property.ShortText({ displayName: 'Key Expression', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmDelete, 'Delete entity')
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}(${String(props.key).trim()})`, { method: 'DELETE' })
  },
})

const createSalesOrderAction = createAction({
  name: 'create_sales_order',
  displayName: 'Create Sales Order',
  description: 'Create a SAP Business One sales order through the Orders entity set.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order', description: 'SAP Business One Order JSON body.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmCreate, 'Create sales order')
    return sapRequest(context.auth, '/Orders', { method: 'POST', body: parseJsonObject(props.order, 'Order') })
  },
})

const createInventoryAdjustmentAction = createAction({
  name: 'create_inventory_adjustment',
  displayName: 'Create Inventory Adjustment',
  description: 'Create an inventory goods receipt or issue document for stock adjustment.',
  requireAuth: true,
  props: {
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: true,
      options: { options: [{ label: 'Increase Stock', value: 'InventoryGenEntries' }, { label: 'Decrease Stock', value: 'InventoryGenExits' }] },
    }),
    adjustment: Property.Json({ displayName: 'Adjustment', description: 'InventoryGenEntries or InventoryGenExits JSON body.', required: true }),
    confirmAdjust: Property.Checkbox({ displayName: 'Confirm Adjust', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmAdjust, 'Create inventory adjustment')
    return sapRequest(context.auth, `/${encodeSegment(props.direction, 'adjustment direction')}`, {
      method: 'POST',
      body: parseJsonObject(props.adjustment, 'Adjustment'),
    })
  },
})

const closeDocumentAction = createAction({
  name: 'close_document',
  displayName: 'Close Document',
  description: 'Call the Close action on an Orders or PurchaseOrders document.',
  requireAuth: true,
  props: {
    entity: Property.StaticDropdown({
      displayName: 'Document Entity',
      required: true,
      options: { options: [{ label: 'Orders', value: 'Orders' }, { label: 'Purchase Orders', value: 'PurchaseOrders' }] },
    }),
    key: Property.ShortText({ displayName: 'Key Expression', required: true }),
    confirmClose: Property.Checkbox({ displayName: 'Confirm Close', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmClose, 'Close document')
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}(${String(props.key).trim()})/Close`, { method: 'POST' })
  },
})

const cancelDocumentAction = createAction({
  name: 'cancel_document',
  displayName: 'Cancel Document',
  description: 'Call the Cancel action on an Orders or PurchaseOrders document.',
  requireAuth: true,
  props: {
    entity: Property.StaticDropdown({
      displayName: 'Document Entity',
      required: true,
      options: { options: [{ label: 'Orders', value: 'Orders' }, { label: 'Purchase Orders', value: 'PurchaseOrders' }] },
    }),
    key: Property.ShortText({ displayName: 'Key Expression', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmSapChange(props.confirmCancel, 'Cancel document')
    return sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}(${String(props.key).trim()})/Cancel`, { method: 'POST' })
  },
})

const entityUpdatedTrigger = createTrigger({
  name: 'entity_updated',
  displayName: 'Entity Updated',
  description: 'Poll SAP Business One entities by UpdateDate after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    top: Property.Number({ displayName: 'Top', description: 'Maximum 500.', required: false, defaultValue: 100 }),
  },
  sampleData: { DocEntry: 123, UpdateDate: '2026-06-22' },
  async onEnable(context) {
    await context.store.put('lastUpdateDate', new Date().toISOString().slice(0, 10))
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastUpdateDate = (await context.store.get('lastUpdateDate') as string) || '1970-01-01'
    const result = await sapRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}`, {
      query: {
        '$top': boundedTop(props.top),
        '$filter': `UpdateDate ge '${lastUpdateDate}'`,
        '$orderby': 'UpdateDate asc',
      },
    }) as JsonObject
    await context.store.put('lastUpdateDate', new Date().toISOString().slice(0, 10))
    return Array.isArray(result.value) ? result.value : []
  },
})

export const sapBusinessOne = createPiece({
  displayName: 'SAP Business One',
  description: 'Automate SAP Business One Service Layer business partners, items, orders, purchasing, stock transfers, and inventory adjustments.',
  logoUrl: 'https://weavz.io/integrations/sap-business-one.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: sapBusinessOneAuth,
  actions: [
    listEntitiesAction,
    getEntityAction,
    createEntityAction,
    updateEntityAction,
    deleteEntityAction,
    createSalesOrderAction,
    createInventoryAdjustmentAction,
    closeDocumentAction,
    cancelDocumentAction,
  ],
  triggers: [entityUpdatedTrigger],
})
