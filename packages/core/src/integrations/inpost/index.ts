import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type InPostAuth = {
  apiToken: string
  organizationId?: string
}

const BASE_URL = 'https://api-shipx-pl.easypack24.net/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function inpostAuth(authInput: unknown): InPostAuth {
  const props = customAuthProps<InPostAuth>(authInput, 'InPost authentication')
  if (!props.apiToken) throw new Error('InPost API token is required.')
  return props
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function inpostRequest(authInput: unknown, path: string, options: { method?: string; body?: JsonObject; query?: JsonObject } = {}) {
  const auth = inpostAuth(authInput)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiToken}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`InPost API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function organizationId(authInput: unknown, override?: string): string {
  const value = (override || inpostAuth(authInput).organizationId || '').trim()
  if (!/^\d+$/.test(value)) throw new Error('InPost Organization ID is required and must be numeric.')
  return value
}

const listShipmentsAction = createAction({
  name: 'list_shipments',
  displayName: 'List Shipments',
  description: 'List InPost ShipX shipments for an organization.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const orgId = organizationId(context.auth, String(props.organizationId || ''))
    return inpostRequest(context.auth, `/organizations/${orgId}/shipments`, {
      query: compact({ page: props.page, per_page: props.perPage, status: props.status, tracking_number: props.trackingNumber }),
    })
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Retrieve an InPost ShipX shipment by shipment ID.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string }
    return inpostRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}`)
  },
})

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create an InPost ShipX shipment in simplified or offer mode.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    shipment: Property.Json({ displayName: 'Shipment Body', description: 'InPost ShipX shipment request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { organizationId?: string; shipment: unknown }
    const orgId = organizationId(context.auth, props.organizationId)
    return inpostRequest(context.auth, `/organizations/${orgId}/shipments`, { method: 'POST', body: jsonObject(props.shipment, 'Shipment Body') })
  },
})

const buyLabelAction = createAction({
  name: 'buy_label',
  displayName: 'Buy Label',
  description: 'Buy a selected InPost ShipX offer/label for a shipment.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string; offerId: string }
    return inpostRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/buy`, { method: 'POST', body: { offer_id: props.offerId } })
  },
})

const cancelShipmentAction = createAction({
  name: 'cancel_shipment',
  displayName: 'Cancel Shipment',
  description: 'Cancel an InPost ShipX shipment when it is still eligible.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string; confirm: boolean }
    if (props.confirm !== true) throw new Error('Confirm cancellation before cancelling the InPost shipment.')
    return inpostRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/cancel`, { method: 'POST', body: {} })
  },
})

const createDispatchOrderAction = createAction({
  name: 'create_dispatch_order',
  displayName: 'Create Dispatch Order',
  description: 'Create an InPost dispatch order for pickup/dispatch handling.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    dispatchOrder: Property.Json({ displayName: 'Dispatch Order Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { organizationId?: string; dispatchOrder: unknown }
    const orgId = organizationId(context.auth, props.organizationId)
    return inpostRequest(context.auth, `/organizations/${orgId}/dispatch_orders`, { method: 'POST', body: jsonObject(props.dispatchOrder, 'Dispatch Order Body') })
  },
})

const shipmentWebhookTrigger = createTrigger({
  name: 'shipment_webhook',
  displayName: 'Shipment Webhook',
  description: 'Receive InPost ShipX shipment webhook payloads. Register this callback URL in the InPost ShipX webhook settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { tracking_number: '523000015611700083038270', status: 'delivered', shipment_id: 123456789 },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const inpost = createPiece({
  displayName: 'InPost',
  description: 'InPost ShipX shipment creation, label purchase, cancellation, dispatch orders, tracking lookup, and webhook payloads.',
  logoUrl: 'https://weavz.io/integrations/inpost.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'InPost ShipX Token',
    description: 'Use an InPost ShipX bearer token and optional default organization ID.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      organizationId: Property.ShortText({ displayName: 'Default Organization ID', required: false }),
    },
  }),
  actions: [
    listShipmentsAction,
    getShipmentAction,
    createShipmentAction,
    buyLabelAction,
    cancelShipmentAction,
    createDispatchOrderAction,
  ],
  triggers: [shipmentWebhookTrigger],
})
