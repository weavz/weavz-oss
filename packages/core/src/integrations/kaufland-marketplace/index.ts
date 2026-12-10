import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const API_BASE_URL = 'https://sellerapi.kaufland.com/v2'

type JsonObject = Record<string, unknown>
type KauflandAuth = {
  clientKey: string
  secretKey: string
  userAgent?: string
  partnerClientKey?: string
  partnerSecretKey?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function kauflandRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = customAuthProps<KauflandAuth>(authInput, 'Kaufland Marketplace authentication')
  const clientKey = requireText(auth.clientKey, 'Kaufland Client Key')
  const secretKey = requireText(auth.secretKey, 'Kaufland Secret Key')
  const userAgent = typeof auth.userAgent === 'string' && auth.userAgent.trim() ? auth.userAgent.trim() : 'Weavz Marketplace Integration'
  const requestBody = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const url = `${API_BASE_URL}${path}`
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const signature = await hmacSha256Hex(secretKey, [method.toUpperCase(), url, requestBody, timestamp].join('\n'))
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Shop-Client-Key': clientKey,
    'Shop-Timestamp': timestamp,
    'Shop-Signature': signature,
    'User-Agent': userAgent,
  }
  if (requestBody) headers['Content-Type'] = 'application/json'

  if (auth.partnerClientKey && auth.partnerSecretKey) {
    headers['Shop-Partner-Client-Key'] = requireText(auth.partnerClientKey, 'Kaufland Partner Client Key')
    headers['Shop-Partner-Signature'] = await hmacSha256Hex(
      requireText(auth.partnerSecretKey, 'Kaufland Partner Secret Key'),
      [method.toUpperCase(), url, requestBody, timestamp].join('\n'),
    )
  }

  const response = await fetch(url, {
    method,
    headers,
    ...(requestBody ? { body: requestBody } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Kaufland Marketplace API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listUnitsAction = createAction({
  name: 'list_units',
  displayName: 'List Units',
  description: 'List Kaufland inventory units with storefront, status, and offset pagination.',
  requireAuth: true,
  props: {
    storefront: Property.ShortText({ displayName: 'Storefront', description: 'Marketplace storefront such as de, cz, sk, pl, at, it, or fr.', required: false, defaultValue: 'de' }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    idOffer: Property.ShortText({ displayName: 'Offer ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return kauflandRequest(context.auth, addQuery('/units/', {
      storefront: props.storefront,
      status: props.status,
      id_offer: props.idOffer,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getUnitAction = createAction({
  name: 'get_unit',
  displayName: 'Get Unit',
  description: 'Get a Kaufland inventory unit by unit ID.',
  requireAuth: true,
  props: {
    unitId: Property.ShortText({ displayName: 'Unit ID', required: true }),
  },
  async run(context) {
    const { unitId } = context.propsValue as { unitId: string }
    return kauflandRequest(context.auth, `/units/${encodeURIComponent(unitId)}/`)
  },
})

const createUnitAction = createAction({
  name: 'create_unit',
  displayName: 'Create Unit',
  description: 'Create a Kaufland inventory unit with the documented unit payload.',
  requireAuth: true,
  props: {
    unit: Property.Json({ displayName: 'Unit Payload', required: true }),
  },
  async run(context) {
    const { unit } = context.propsValue as { unit: JsonObject }
    return kauflandRequest(context.auth, '/units/', 'POST', unit)
  },
})

const updateUnitAction = createAction({
  name: 'update_unit',
  displayName: 'Update Unit',
  description: 'Patch a Kaufland inventory unit by unit ID.',
  requireAuth: true,
  props: {
    unitId: Property.ShortText({ displayName: 'Unit ID', required: true }),
    updates: Property.Json({ displayName: 'Unit Updates', required: true }),
  },
  async run(context) {
    const { unitId, updates } = context.propsValue as { unitId: string; updates: JsonObject }
    return kauflandRequest(context.auth, `/units/${encodeURIComponent(unitId)}/`, 'PATCH', updates)
  },
})

const deleteUnitAction = createAction({
  name: 'delete_unit',
  displayName: 'Delete Unit',
  description: 'Delete a Kaufland inventory unit by unit ID.',
  requireAuth: true,
  props: {
    unitId: Property.ShortText({ displayName: 'Unit ID', required: true }),
  },
  async run(context) {
    const { unitId } = context.propsValue as { unitId: string }
    return kauflandRequest(context.auth, `/units/${encodeURIComponent(unitId)}/`, 'DELETE')
  },
})

const listOrderUnitsAction = createAction({
  name: 'list_order_units',
  displayName: 'List Order Units',
  description: 'List Kaufland order units with storefront, status, and offset pagination.',
  requireAuth: true,
  props: {
    storefront: Property.ShortText({ displayName: 'Storefront', required: false, defaultValue: 'de' }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return kauflandRequest(context.auth, addQuery('/order-units/', {
      storefront: props.storefront,
      status: props.status,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getOrderUnitAction = createAction({
  name: 'get_order_unit',
  displayName: 'Get Order Unit',
  description: 'Get a Kaufland order unit by ID.',
  requireAuth: true,
  props: {
    orderUnitId: Property.ShortText({ displayName: 'Order Unit ID', required: true }),
  },
  async run(context) {
    const { orderUnitId } = context.propsValue as { orderUnitId: string }
    return kauflandRequest(context.auth, `/order-units/${encodeURIComponent(orderUnitId)}/`)
  },
})

function orderUnitLifecycleAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      orderUnitId: Property.ShortText({ displayName: 'Order Unit ID', required: true }),
      payload: Property.Json({ displayName: 'Payload', required: false }),
    },
    async run(context) {
      const { orderUnitId, payload } = context.propsValue as { orderUnitId: string; payload?: JsonObject }
      return kauflandRequest(context.auth, `/order-units/${encodeURIComponent(orderUnitId)}/${path}`, 'PATCH', payload ?? {})
    },
  })
}

const fulfilOrderUnitAction = orderUnitLifecycleAction('fulfil_order_unit', 'Fulfil Order Unit', 'fulfil/', 'Mark a Kaufland order unit as in fulfillment.')
const cancelOrderUnitAction = orderUnitLifecycleAction('cancel_order_unit', 'Cancel Order Unit', 'cancel/', 'Cancel a Kaufland order unit.')
const refundOrderUnitAction = orderUnitLifecycleAction('refund_order_unit', 'Refund Order Unit', 'refund/', 'Refund a Kaufland order unit.')

export const kauflandMarketplace = createPiece({
  displayName: 'Kaufland Marketplace',
  description: 'Manage Kaufland Marketplace Seller API inventory units, order units, fulfillment, cancellation, and refunds.',
  logoUrl: 'https://weavz.io/integrations/kaufland-marketplace.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Kaufland Seller API Keys',
    description: 'Use the Client Key and Secret Key from Kaufland Seller API settings. Optional partner keys are only for registered technology partners.',
    required: true,
    props: {
      clientKey: PieceAuth.SecretText({ displayName: 'Client Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      userAgent: Property.ShortText({ displayName: 'User Agent', required: false, defaultValue: 'Weavz Marketplace Integration' }),
      partnerClientKey: PieceAuth.SecretText({ displayName: 'Partner Client Key', required: false }),
      partnerSecretKey: PieceAuth.SecretText({ displayName: 'Partner Secret Key', required: false }),
    },
  }),
  actions: [
    listUnitsAction,
    getUnitAction,
    createUnitAction,
    updateUnitAction,
    deleteUnitAction,
    listOrderUnitsAction,
    getOrderUnitAction,
    fulfilOrderUnitAction,
    cancelOrderUnitAction,
    refundOrderUnitAction,
  ],
  triggers: [],
})
