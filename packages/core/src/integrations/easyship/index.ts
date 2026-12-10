import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://public-api.easyship.com/2024-09'
const EASYSHIP_SCOPES = [
  'public.account:read',
  'public.address:read',
  'public.address:write',
  'public.courier:read',
  'public.label:read',
  'public.label:write',
  'public.rate:read',
  'public.shipment:read',
  'public.shipment:write',
  'public.tracking:read',
  'public.tracking:write',
  'public.webhook:write',
]

const easyshipAuth = PieceAuth.OAuth2({
  displayName: 'Easyship OAuth2',
  description: 'Connect Easyship with OAuth2. Requires shipment, label, tracking, address, rate, and webhook scopes for the full action and trigger set.',
  authUrl: 'https://auth.easyship.com/oauth2/authorize',
  tokenUrl: 'https://auth.easyship.com/oauth2/token',
  scope: EASYSHIP_SCOPES,
  required: true,
} as any)
;(easyshipAuth as any).authorizationMethod = 'HEADER'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) body[key] = value
  }
  return body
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

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
    throw new Error(`${label} must be a JSON array.`)
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function easyshipRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'Easyship OAuth access token')}`,
    Accept: 'application/json',
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    bodyString = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${path}${queryString(query ?? {})}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Easyship API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create an Easyship shipment, optionally requesting label creation when the request body includes label fields.',
  requireAuth: true,
  props: {
    destinationAddress: Property.Json({ displayName: 'Destination Address', description: 'Easyship destination_address object.', required: true }),
    originAddress: Property.Json({ displayName: 'Origin Address', description: 'Easyship origin_address object or ID-bearing object.', required: true }),
    parcels: Property.Json({ displayName: 'Parcels', description: 'Array of Easyship parcel objects.', required: true }),
    courierServiceId: Property.ShortText({ displayName: 'Courier Service ID', description: 'Optional courier_service_id selected from rates.', required: false }),
    platformOrderNumber: Property.ShortText({ displayName: 'Platform Order Number', required: false }),
    incoterms: Property.ShortText({ displayName: 'Incoterms', description: 'Optional incoterms value such as DDU or DDP.', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Shipment Fields', description: 'Optional current Easyship shipment fields not modeled above.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const body = clean({
      ...(jsonObject(props.additionalBody, 'Additional Shipment Fields') ?? {}),
      destination_address: jsonObject(props.destinationAddress, 'Destination Address'),
      origin_address: jsonObject(props.originAddress, 'Origin Address'),
      parcels: jsonArray(props.parcels, 'Parcels'),
      courier_service_id: props.courierServiceId,
      incoterms: props.incoterms,
      currency: props.currency,
      order_data: props.platformOrderNumber ? { platform_order_number: props.platformOrderNumber } : undefined,
    })
    return easyshipRequest(context.auth, '/shipments', 'POST', body)
  },
})

const createLabelAction = createAction({
  name: 'create_label',
  displayName: 'Buy Label',
  description: 'Buy or generate a label for an Easyship shipment using the selected courier service.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Easyship Shipment ID', description: 'Easyship shipment ID, such as ESSG...', required: true }),
    courierServiceId: Property.ShortText({ displayName: 'Courier Service ID', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Label Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { shipmentId: string; courierServiceId: string; additionalBody?: unknown }
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/label`, 'POST', clean({
      ...(jsonObject(props.additionalBody, 'Additional Label Fields') ?? {}),
      courier_service_id: props.courierServiceId,
    }))
  },
})

const createReturnShipmentAction = createAction({
  name: 'create_return_shipment',
  displayName: 'Create Return Shipment',
  description: 'Create an Easyship return shipment from an existing outbound shipment.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Original Easyship Shipment ID', required: true }),
    destinationAddressId: Property.ShortText({ displayName: 'Destination Address ID', description: 'Optional return destination address ID.', required: false }),
    courierSelection: Property.Json({ displayName: 'Courier Selection', required: false }),
    parcels: Property.Json({ displayName: 'Parcels', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Return Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(String(props.shipmentId))}/return`, 'POST', clean({
      ...(jsonObject(props.additionalBody, 'Additional Return Fields') ?? {}),
      destination_address_id: props.destinationAddressId,
      courier_selection: jsonObject(props.courierSelection, 'Courier Selection'),
      parcels: jsonArray(props.parcels, 'Parcels'),
    }))
  },
})

const cancelShipmentAction = createAction({
  name: 'cancel_shipment',
  displayName: 'Cancel Shipment',
  description: 'Cancel an Easyship shipment after a label has been requested, while it is still eligible for cancellation.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Easyship Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { shipmentId: string }
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/cancel`, 'POST', {})
  },
})

const deleteShipmentAction = createAction({
  name: 'delete_shipment',
  displayName: 'Delete Shipment',
  description: 'Delete an Easyship shipment before a label has been requested.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Easyship Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { shipmentId: string }
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}`, 'DELETE')
  },
})

const listShipmentsAction = createAction({
  name: 'list_shipments',
  displayName: 'List Shipments',
  description: 'List Easyship shipments with optional state and order filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    labelState: Property.ShortText({ displayName: 'Label State', required: false }),
    deliveryState: Property.ShortText({ displayName: 'Delivery State', required: false }),
    platformOrderNumber: Property.ShortText({ displayName: 'Platform Order Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return easyshipRequest(context.auth, '/shipments', 'GET', undefined, {
      per_page: props.limit,
      page: props.page,
      label_state: props.labelState,
      delivery_state: props.deliveryState,
      platform_order_number: props.platformOrderNumber,
    })
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Retrieve an Easyship shipment by ID.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Easyship Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { shipmentId: string }
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}`)
  },
})

const listRatesAction = createAction({
  name: 'list_rates',
  displayName: 'List Rates',
  description: 'Retrieve courier rates for an Easyship shipment.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Easyship Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { shipmentId: string }
    return easyshipRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/rates`)
  },
})

const createTrackingAction = createAction({
  name: 'create_tracking',
  displayName: 'Create Tracking',
  description: 'Create tracking for a shipment created outside Easyship when the account supports external tracking.',
  requireAuth: true,
  props: {
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: true }),
    courierId: Property.ShortText({ displayName: 'Courier ID', required: true }),
    platformOrderNumber: Property.ShortText({ displayName: 'Platform Order Number', required: false }),
    originAddressId: Property.ShortText({ displayName: 'Origin Address ID', required: false }),
    originAddress: Property.Json({ displayName: 'Origin Address', required: false }),
    destinationAddress: Property.Json({ displayName: 'Destination Address', required: true }),
    items: Property.Json({ displayName: 'Items', description: 'Array of tracking item objects.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return easyshipRequest(context.auth, '/trackings', 'POST', clean({
      tracking_number: props.trackingNumber,
      courier_id: props.courierId,
      platform_order_number: props.platformOrderNumber,
      origin_address_id: props.originAddressId,
      origin_address: jsonObject(props.originAddress, 'Origin Address'),
      destination_address: jsonObject(props.destinationAddress, 'Destination Address'),
      items: jsonArray(props.items, 'Items'),
    }))
  },
})

const trackingUpdatedTrigger = createTrigger({
  name: 'tracking_updated',
  displayName: 'Tracking Updated',
  description: 'Triggers when Easyship sends a shipment tracking status or checkpoint event.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventTypes: Property.ShortText({
      displayName: 'Event Types',
      description: 'Comma-separated Easyship webhook event types.',
      required: false,
      defaultValue: 'shipment.tracking.status.changed,shipment.tracking.checkpoints.created',
    }),
  },
  sampleData: {
    event_type: 'shipment.tracking.status.changed',
    shipment: {
      easyship_shipment_id: 'ESSG10006002',
      tracking_number: 'TESTTRACKING123',
      tracking_status: 'active',
    },
  },
  async onEnable(context) {
    const props = context.propsValue as { eventTypes?: string }
    const eventTypes = (props.eventTypes || 'shipment.tracking.status.changed,shipment.tracking.checkpoints.created')
      .split(',')
      .map((event) => event.trim())
      .filter(Boolean)
    const response = await easyshipRequest(context.auth, '/webhooks', 'POST', {
      version: '2024-09',
      endpoint: context.webhookUrl,
      event_types: eventTypes,
    }) as JsonObject
    const webhook = response.webhook as JsonObject | undefined
    await context.store.put('webhookId', webhook?.id ?? response.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await easyshipRequest(context.auth, `/webhooks/${encodeURIComponent(String(webhookId))}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const easyship = createPiece({
  displayName: 'Easyship',
  description: 'Multi-carrier shipping, labels, rates, returns, and tracking through Easyship.',
  logoUrl: 'https://weavz.io/integrations/easyship.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: easyshipAuth,
  actions: [
    createShipmentAction,
    createLabelAction,
    createReturnShipmentAction,
    cancelShipmentAction,
    deleteShipmentAction,
    listShipmentsAction,
    getShipmentAction,
    listRatesAction,
    createTrackingAction,
  ],
  triggers: [trackingUpdatedTrigger],
})
