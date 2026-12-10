import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://panel.sendcloud.sc/api/v3'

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

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function authHeaders(auth: unknown): Record<string, string> {
  const credentials = customAuthProps<{ publicKey: string; privateKey: string }>(auth, 'Sendcloud credentials')
  return {
    Authorization: `Basic ${btoa(`${credentials.publicKey}:${credentials.privateKey}`)}`,
    Accept: 'application/json',
  }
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

async function sendcloudRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers = authHeaders(auth)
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
    throw new Error(`Sendcloud API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create and announce an outgoing Sendcloud shipment asynchronously.',
  requireAuth: true,
  props: {
    shipment: Property.Json({ displayName: 'Shipment Body', description: 'Sendcloud v3 shipment request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shipment: unknown }
    return sendcloudRequest(context.auth, '/shipments', 'POST', jsonObject(props.shipment, 'Shipment Body'))
  },
})

const createAndAnnounceShipmentAction = createAction({
  name: 'create_and_announce_shipment',
  displayName: 'Create And Announce Shipment',
  description: 'Create a Sendcloud shipment and announce it to the carrier; use synchronous mode for immediate carrier feedback.',
  requireAuth: true,
  props: {
    shipment: Property.Json({ displayName: 'Shipment Body', description: 'Sendcloud v3 /shipments/announce request body.', required: true }),
    synchronous: Property.Checkbox({ displayName: 'Synchronous', description: 'Use the synchronous announce endpoint when immediate carrier feedback is needed.', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { shipment: unknown; synchronous?: boolean }
    const path = props.synchronous === false ? '/shipments' : '/shipments/announce'
    return sendcloudRequest(context.auth, path, 'POST', jsonObject(props.shipment, 'Shipment Body'))
  },
})

const createReturnAction = createAction({
  name: 'create_return',
  displayName: 'Create Return',
  description: 'Create a Sendcloud return shipment through the Returns API.',
  requireAuth: true,
  props: {
    returnBody: Property.Json({ displayName: 'Return Body', description: 'Sendcloud v3 return request body.', required: true }),
    synchronous: Property.Checkbox({ displayName: 'Synchronous', description: 'Use the synchronous return endpoint when immediate carrier feedback is needed.', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { returnBody: unknown; synchronous?: boolean }
    const path = props.synchronous === false ? '/returns' : '/returns/announce-synchronously'
    return sendcloudRequest(context.auth, path, 'POST', jsonObject(props.returnBody, 'Return Body'))
  },
})

const cancelShipmentAction = createAction({
  name: 'cancel_shipment',
  displayName: 'Cancel Shipment',
  description: 'Cancel a Sendcloud shipment before carrier cutoff when the shipment is eligible.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string; reason?: string }
    return sendcloudRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}/cancel`, 'POST', props.reason ? { reason: props.reason } : {})
  },
})

const cancelReturnAction = createAction({
  name: 'cancel_return',
  displayName: 'Cancel Return',
  description: 'Request cancellation of a Sendcloud return shipment.',
  requireAuth: true,
  props: {
    returnId: Property.ShortText({ displayName: 'Return ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { returnId: string; reason?: string }
    return sendcloudRequest(context.auth, `/returns/${encodeURIComponent(props.returnId)}/cancel`, 'PATCH', props.reason ? { reason: props.reason } : {})
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Retrieve a Sendcloud shipment by ID.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string }
    return sendcloudRequest(context.auth, `/shipments/${encodeURIComponent(props.shipmentId)}`)
  },
})

const listShipmentsAction = createAction({
  name: 'list_shipments',
  displayName: 'List Shipments',
  description: 'List Sendcloud shipments with cursor pagination and optional filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: false }),
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return sendcloudRequest(context.auth, '/shipments', 'GET', undefined, {
      cursor: props.cursor,
      limit: props.limit,
      tracking_number: props.trackingNumber,
      order_number: props.orderNumber,
    })
  },
})

const trackParcelAction = createAction({
  name: 'track_parcel',
  displayName: 'Track Parcel',
  description: 'Retrieve Sendcloud parcel tracking information.',
  requireAuth: true,
  props: {
    parcelId: Property.ShortText({ displayName: 'Parcel ID', required: false }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: false }),
    carrierCode: Property.ShortText({ displayName: 'Carrier Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (props.parcelId) return sendcloudRequest(context.auth, `/parcels/tracking/${encodeURIComponent(String(props.parcelId))}`)
    return sendcloudRequest(context.auth, '/parcels/tracking', 'GET', undefined, {
      tracking_number: props.trackingNumber,
      carrier_code: props.carrierCode,
    })
  },
})

const parcelEventCreatedTrigger = createTrigger({
  name: 'parcel_event_created',
  displayName: 'Parcel Event Created',
  description: 'Triggers when Sendcloud delivers a parcel event such as shipped, delivered, returned, or another tracking status change.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    authType: Property.StaticDropdown({
      displayName: 'Webhook Delivery Auth',
      description: 'Optional authentication Sendcloud should use when posting to this webhook URL.',
      required: false,
      defaultValue: 'none',
      options: {
        options: [
          { label: 'None', value: 'none' },
          { label: 'Bearer', value: 'bearer' },
          { label: 'API Key Header', value: 'api_key' },
        ],
      },
    }),
    authToken: Property.ShortText({ displayName: 'Webhook Auth Token', description: 'Bearer token or API key value for Sendcloud delivery auth.', required: false }),
    authHeaderName: Property.ShortText({ displayName: 'Webhook API Key Header', description: 'Header name when Webhook Delivery Auth is API Key Header.', required: false }),
  },
  sampleData: {
    event_type: 'parcels.event.created',
    data: {
      parcel: { parcel_id: 12345678, tracking_number: '3SYZXG132912330', carrier_code: 'dpd' },
      event: { phase: 'in_transit', status_type: 'success', timestamp: '2026-01-15T10:30:00Z' },
    },
  },
  async onEnable(context) {
    const props = context.propsValue as { authType?: string; authToken?: string; authHeaderName?: string }
    const configuration: JsonObject = {
      url: context.webhookUrl,
      auth_type: props.authType ?? 'none',
    }
    if (props.authType === 'bearer' && props.authToken) {
      configuration.auth_config = { token: props.authToken }
    }
    if (props.authType === 'api_key' && props.authToken) {
      configuration.auth_config = { header_name: props.authHeaderName || 'X-Api-Key', api_key: props.authToken }
    }
    const connection = await sendcloudRequest(context.auth, '/event-subscriptions/connections', 'POST', {
      type: 'webhook',
      configuration,
    }) as JsonObject
    const connectionData = (connection.data ?? connection) as JsonObject
    const subscription = await sendcloudRequest(context.auth, '/event-subscriptions/subscriptions', 'POST', {
      connection_id: connectionData.id,
      event_type: 'parcels.event.created',
      is_active: true,
    }) as JsonObject
    const subscriptionData = (subscription.data ?? subscription) as JsonObject
    await context.store.put('connectionId', connectionData.id)
    await context.store.put('subscriptionId', subscriptionData.id)
  },
  async onDisable(context) {
    const subscriptionId = await context.store.get('subscriptionId')
    if (subscriptionId) {
      await sendcloudRequest(context.auth, `/event-subscriptions/subscriptions/${encodeURIComponent(String(subscriptionId))}`, 'DELETE')
    }
    const connectionId = await context.store.get('connectionId')
    if (connectionId) {
      await sendcloudRequest(context.auth, `/event-subscriptions/connections/${encodeURIComponent(String(connectionId))}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const sendcloud = createPiece({
  displayName: 'Sendcloud',
  description: 'European multi-carrier shipping, returns, labels, parcel tracking, and parcel event subscriptions.',
  logoUrl: 'https://weavz.io/integrations/sendcloud.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Sendcloud API Keys',
    description: 'Use your Sendcloud Public Key as the username and Private Key as the password for Basic Authentication.',
    required: true,
    props: {
      publicKey: Property.ShortText({ displayName: 'Public Key', required: true }),
      privateKey: PieceAuth.SecretText({ displayName: 'Private Key', required: true }),
    },
  }),
  actions: [
    createShipmentAction,
    createAndAnnounceShipmentAction,
    createReturnAction,
    cancelShipmentAction,
    cancelReturnAction,
    getShipmentAction,
    listShipmentsAction,
    trackParcelAction,
  ],
  triggers: [parcelEventCreatedTrigger],
})
