import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.bring.com'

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

function csv(value: string | undefined, fallback: string): string[] {
  return (value || fallback).split(',').map((item) => item.trim()).filter(Boolean)
}

function queryString(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function bringHeaders(auth: unknown): Record<string, string> {
  const credentials = customAuthProps<{ uid: string; apiKey: string; clientUrl?: string }>(auth, 'Bring credentials')
  return {
    'X-Mybring-API-Uid': credentials.uid,
    'X-Mybring-API-Key': credentials.apiKey,
    'X-Bring-Client-URL': credentials.clientUrl || 'https://weavz.io/',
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

async function bringRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers = bringHeaders(auth)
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
    throw new Error(`Bring API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const bookShipmentAction = createAction({
  name: 'book_shipment',
  displayName: 'Book Shipment',
  description: 'Book a Bring shipment and receive shipment numbers, labels, waybills, and tracking links.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking Body', description: 'Bring Booking API request body for /booking/api/create.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { booking: unknown }
    return bringRequest(context.auth, '/booking/api/create', 'POST', jsonObject(props.booking, 'Booking Body'))
  },
})

const trackShipmentAction = createAction({
  name: 'track_shipment',
  displayName: 'Track Shipment',
  description: 'Get Bring tracking information by tracking number, shipment number, or supported reference.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Tracking Query', description: 'Tracking number, shipment number, or reference.', required: true }),
    version: Property.ShortText({ displayName: 'Tracking API Version', required: false, defaultValue: '2' }),
    extraInfo: Property.Checkbox({ displayName: 'Extra Info', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; version?: string; extraInfo?: boolean }
    return bringRequest(context.auth, `/tracking/api/${encodeURIComponent(props.version || '2')}/tracking.json`, 'GET', undefined, {
      q: props.query,
      extraInfo: props.extraInfo === true ? 'true' : undefined,
    })
  },
})

const listCustomerWebhooksAction = createAction({
  name: 'list_customer_webhooks',
  displayName: 'List Customer Webhooks',
  description: 'List Bring Event Cast customer-number webhook subscriptions available to the authenticated user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bringRequest(context.auth, '/event-cast/api/v1/customer/webhooks')
  },
})

const renewCustomerWebhookAction = createAction({
  name: 'renew_customer_webhook',
  displayName: 'Renew Customer Webhook',
  description: 'Renew a Bring customer-number Event Cast webhook subscription.',
  requireAuth: true,
  props: {
    webhookSubscriptionId: Property.ShortText({ displayName: 'Webhook Subscription ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookSubscriptionId: string }
    return bringRequest(context.auth, `/event-cast/api/v1/customer/webhooks/renew/${encodeURIComponent(props.webhookSubscriptionId)}`, 'POST', {})
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Bring Event Cast customer or tracking webhook subscription.',
  requireAuth: true,
  props: {
    webhookSubscriptionId: Property.ShortText({ displayName: 'Webhook Subscription ID', required: true }),
    webhookType: Property.StaticDropdown({
      displayName: 'Webhook Type',
      required: true,
      defaultValue: 'tracking',
      options: { options: [{ label: 'Tracking Number', value: 'tracking' }, { label: 'Customer Number', value: 'customer' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { webhookSubscriptionId: string; webhookType: string }
    const base = props.webhookType === 'customer' ? '/event-cast/api/v1/customer/webhooks' : '/event-cast/api/v1/webhooks'
    return bringRequest(context.auth, `${base}/${encodeURIComponent(props.webhookSubscriptionId)}`, 'DELETE')
  },
})

const trackingEventTrigger = createTrigger({
  name: 'tracking_event',
  displayName: 'Tracking Event',
  description: 'Triggers when Bring Event Cast sends customer-number or tracking-number shipment events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    subscriptionType: Property.StaticDropdown({
      displayName: 'Subscription Type',
      required: true,
      defaultValue: 'tracking',
      options: { options: [{ label: 'Tracking Number', value: 'tracking' }, { label: 'Customer Number', value: 'customer' }] },
    }),
    trackingId: Property.ShortText({ displayName: 'Tracking ID', description: 'Required for tracking-number subscriptions.', required: false }),
    customerNumber: Property.ShortText({ displayName: 'Customer Number', description: 'Required for customer-number subscriptions.', required: false }),
    eventGroups: Property.ShortText({ displayName: 'Event Groups', required: false, defaultValue: 'DELIVERED,IN_TRANSIT,DEVIATION,DELIVERY_CHANGED,PRE_NOTIFIED' }),
    webhookHeaders: Property.Json({ displayName: 'Webhook Headers', description: 'Optional array of { "key": "...", "value": "..." } headers Bring should send.', required: false }),
  },
  sampleData: {
    trackingId: 'TESTSWIPBOXBANKIDVERIFICATIONSE',
    event_groups: ['IN_TRANSIT'],
    event: { status: 'IN_TRANSIT', description: 'Shipment is in transit' },
  },
  async onEnable(context) {
    const props = context.propsValue as {
      subscriptionType: string
      trackingId?: string
      customerNumber?: string
      eventGroups?: string
      webhookHeaders?: unknown
    }
    const eventSet = csv(props.eventGroups, 'DELIVERED,IN_TRANSIT,DEVIATION,DELIVERY_CHANGED,PRE_NOTIFIED')
    const headers = props.webhookHeaders ? (JSON.parse(JSON.stringify(props.webhookHeaders)) as unknown) : undefined
    if (props.subscriptionType === 'customer') {
      if (!props.customerNumber) throw new Error('Customer Number is required for customer-number subscriptions.')
      const response = await bringRequest(context.auth, '/event-cast/api/v1/customer/webhooks', 'POST', {
        customerNumber: props.customerNumber,
        eventSet,
        webhookConfiguration: {
          contentType: 'application/json',
          webhookUrl: context.webhookUrl,
          ...(headers ? { headers } : {}),
        },
      }) as JsonObject
      await context.store.put('subscriptionType', 'customer')
      await context.store.put('webhookSubscriptionId', response.id)
      return
    }
    if (!props.trackingId) throw new Error('Tracking ID is required for tracking-number subscriptions.')
    const response = await bringRequest(context.auth, '/event-cast/api/v1/webhooks', 'POST', {
      trackingId: props.trackingId,
      event_groups: eventSet,
      configuration: {
        content_type: 'application/json',
        url: context.webhookUrl,
        ...(headers ? { headers } : {}),
      },
    }) as JsonObject
    await context.store.put('subscriptionType', 'tracking')
    await context.store.put('webhookSubscriptionId', response.id)
  },
  async onDisable(context) {
    const webhookSubscriptionId = await context.store.get('webhookSubscriptionId')
    if (!webhookSubscriptionId) return
    const subscriptionType = await context.store.get('subscriptionType')
    const base = subscriptionType === 'customer' ? '/event-cast/api/v1/customer/webhooks' : '/event-cast/api/v1/webhooks'
    await bringRequest(context.auth, `${base}/${encodeURIComponent(String(webhookSubscriptionId))}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const bring = createPiece({
  displayName: 'Bring',
  description: 'Bring shipment booking, labels, tracking, and Event Cast webhook subscriptions.',
  logoUrl: 'https://weavz.io/integrations/bring.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Mybring API Credentials',
    description: 'Use your Mybring login ID, API key, and a client URL identifying your integration.',
    required: true,
    props: {
      uid: Property.ShortText({ displayName: 'Mybring Login ID', description: 'Usually your Mybring email address.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'Mybring API Key', required: true }),
      clientUrl: Property.ShortText({ displayName: 'Client URL', description: 'URL identifying where you use the Bring APIs.', required: false, defaultValue: 'https://weavz.io/' }),
    },
  }),
  actions: [
    bookShipmentAction,
    trackShipmentAction,
    listCustomerWebhooksAction,
    renewCustomerWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [trackingEventTrigger],
})
