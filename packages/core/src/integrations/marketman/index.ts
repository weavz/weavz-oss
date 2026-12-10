import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type MarketManAuth = { apiKey?: string; apiPassword?: string; buyerGuid?: string; vendorGuid?: string }

const BASE_URL = 'https://api.marketman.com/v3'

const BUYER_ENDPOINTS = [
  { label: 'Get Authorised Accounts', value: '/buyers/partneraccounts/GetAuthorisedAccounts' },
  { label: 'Get Items', value: '/buyers/inventory/GetItems' },
  { label: 'Get Inventory Items', value: '/buyers/inventory/GetInventoryItems' },
  { label: 'Set Inventory Count', value: '/buyers/inventory/SetInventoryCount', mutation: true },
  { label: 'Delete Inventory Count', value: '/buyers/inventory/DeleteInventoryCount', mutation: true },
  { label: 'Get Transfers', value: '/buyers/inventory/GetTransfers' },
  { label: 'Get Waste Events', value: '/buyers/inventory/GetWasteEvents' },
  { label: 'Get Vendors', value: '/buyers/items/GetVendors' },
  { label: 'Get Docs By Doc Date', value: '/buyers/docs/GetDocsByDocDate' },
  { label: 'Set Docs Exported', value: '/buyers/docs/SetDocsExported', mutation: true },
  { label: 'Get Orders By Delivery Date', value: '/buyers/orders/GetOrdersByDeliveryDate' },
  { label: 'Get Orders By Sent Date', value: '/buyers/orders/GetOrdersBySentDate' },
  { label: 'Get Catalog Items', value: '/buyers/orders/GetCatalogItems' },
  { label: 'Create Order', value: '/buyers/orders/CreateOrder', mutation: true },
  { label: 'Create Webhook', value: '/buyers/webhooks/CreateWebhook', mutation: true },
  { label: 'Get Webhooks', value: '/buyers/webhooks/GetWebhooks' },
  { label: 'Delete Webhook', value: '/buyers/webhooks/DeleteWebhook', mutation: true },
]

const VENDOR_ENDPOINTS = [
  { label: 'Get Authorised Accounts', value: '/vendors/partneraccounts/GetAuthorisedAccounts' },
  { label: 'Connect Buyer Vendor', value: '/vendors/buyers/ConnectBuyerVendor', mutation: true },
  { label: 'Validate Doc', value: '/vendors/docs/ValidateDoc' },
  { label: 'Set Docs', value: '/vendors/docs/SetDocs', mutation: true },
  { label: 'Get Delivery Notes By Date', value: '/vendors/docs/GetDeliveryNotesByDate' },
  { label: 'Get Assortments', value: '/vendors/products/GetAssortments' },
  { label: 'Set Assortment', value: '/vendors/products/SetAssortment', mutation: true },
  { label: 'Delete Assortment', value: '/vendors/products/DeleteAssortment', mutation: true },
  { label: 'Get Customers', value: '/vendors/customers/GetCustomers' },
  { label: 'Set Customer', value: '/vendors/customers/SetCustomer', mutation: true },
  { label: 'Get Products', value: '/vendors/products/GetProducts' },
  { label: 'Set Product', value: '/vendors/products/SetProduct', mutation: true },
  { label: 'Delete Product', value: '/vendors/products/DeleteProduct', mutation: true },
  { label: 'Get Orders By Delivery Date', value: '/vendors/orders/GetOrdersByDeliveryDate' },
  { label: 'Get Orders By Sent Date', value: '/vendors/orders/GetOrdersBySentDate' },
  { label: 'Set Order Approved', value: '/vendors/orders/SetOrderApproved', mutation: true },
  { label: 'Create Webhook', value: '/vendors/webhooks/CreateWebhook', mutation: true },
  { label: 'Get Webhooks', value: '/vendors/webhooks/GetWebhooks' },
  { label: 'Delete Webhook', value: '/vendors/webhooks/DeleteWebhook', mutation: true },
]

function authProps(auth: unknown) {
  const props = customAuthProps<MarketManAuth>(auth, 'MarketMan authentication')
  if (!props.apiKey?.trim() || !props.apiPassword?.trim()) throw new Error('MarketMan API key and API password are required.')
  return {
    apiKey: props.apiKey.trim(),
    apiPassword: props.apiPassword.trim(),
    buyerGuid: props.buyerGuid?.trim(),
    vendorGuid: props.vendorGuid?.trim(),
  }
}

function parseObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function token(auth: unknown) {
  const props = authProps(auth)
  const response = await fetch(`${BASE_URL}/buyers/auth/GetToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ APIKey: props.apiKey, APIPassword: props.apiPassword }),
  })
  const data = await readResponse(response) as JsonObject
  if (!response.ok || data.IsSuccess === false) throw new Error(`MarketMan token error (${response.status}): ${JSON.stringify(data)}`)
  if (typeof data.Token !== 'string' || !data.Token) throw new Error('MarketMan token response did not include Token.')
  return data.Token
}

async function marketmanPost(auth: unknown, path: string, body: JsonObject = {}) {
  const props = authProps(auth)
  const accessToken = await token(auth)
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      ...(props.buyerGuid ? { BuyerGuid: props.buyerGuid } : {}),
      ...(props.vendorGuid ? { VendorGuid: props.vendorGuid } : {}),
      ...body,
    }),
  })
  const data = await readResponse(response)
  if (!response.ok || (data && typeof data === 'object' && (data as JsonObject).IsSuccess === false)) {
    throw new Error(`MarketMan API error (${response.status}): ${JSON.stringify(data)}`)
  }
  return data
}

function confirm(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function optionFor(path: string, mode: 'buyer' | 'vendor') {
  const options = mode === 'buyer' ? BUYER_ENDPOINTS : VENDOR_ENDPOINTS
  const match = options.find((option) => option.value === path)
  if (!match) throw new Error('Unsupported MarketMan endpoint.')
  return match
}

const callBuyerEndpointAction = createAction({
  name: 'call_buyer_endpoint',
  displayName: 'Call Buyer Endpoint',
  description: 'Call a documented MarketMan buyer API endpoint for inventory, vendors, docs, orders, sales, or webhooks.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({ displayName: 'Endpoint', required: true, options: { options: BUYER_ENDPOINTS.map(({ label, value }) => ({ label, value })) } }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const endpoint = optionFor(String(props.endpoint), 'buyer')
    if (endpoint.mutation) confirm(props.confirmMutation, endpoint.label)
    return marketmanPost(context.auth, endpoint.value, parseObject(props.body, 'Request Body'))
  },
})

const callVendorEndpointAction = createAction({
  name: 'call_vendor_endpoint',
  displayName: 'Call Vendor Endpoint',
  description: 'Call a documented MarketMan vendor API endpoint for docs, customers, products, orders, categories, prices, or webhooks.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({ displayName: 'Endpoint', required: true, options: { options: VENDOR_ENDPOINTS.map(({ label, value }) => ({ label, value })) } }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const endpoint = optionFor(String(props.endpoint), 'vendor')
    if (endpoint.mutation) confirm(props.confirmMutation, endpoint.label)
    return marketmanPost(context.auth, endpoint.value, parseObject(props.body, 'Request Body'))
  },
})

const newOrderWebhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive MarketMan webhook payloads configured through buyer or vendor CreateWebhook endpoints.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { OrderGuid: 'order-guid', EventType: 'OrderChanged' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const marketman = createPiece({
  displayName: 'MarketMan',
  description: 'Restaurant purchasing and inventory API for buyer and vendor orders, products, docs, inventory counts, and webhooks.',
  auth: PieceAuth.CustomAuth({
    displayName: 'MarketMan Partner Credentials',
    description: 'MarketMan API Partner key/password plus optional BuyerGuid and VendorGuid context.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Partner Key', required: true }),
      apiPassword: PieceAuth.SecretText({ displayName: 'API Partner Password', required: true }),
      buyerGuid: Property.ShortText({ displayName: 'Default Buyer GUID', required: false }),
      vendorGuid: Property.ShortText({ displayName: 'Default Vendor GUID', required: false }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/marketman.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [callBuyerEndpointAction, callVendorEndpointAction],
  triggers: [newOrderWebhookTrigger],
})
