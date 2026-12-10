import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.goshippo.com'

async function shippoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `ShippoToken ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Shippo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create a shipment to get shipping rates',
  requireAuth: true,
  props: {
    addressFromName: Property.ShortText({ displayName: 'From Name', required: true }),
    addressFromStreet: Property.ShortText({ displayName: 'From Street', required: true }),
    addressFromCity: Property.ShortText({ displayName: 'From City', required: true }),
    addressFromState: Property.ShortText({ displayName: 'From State', required: true }),
    addressFromZip: Property.ShortText({ displayName: 'From ZIP', required: true }),
    addressFromCountry: Property.ShortText({ displayName: 'From Country', description: 'ISO 2-letter country code (e.g., US)', required: true, defaultValue: 'US' }),
    addressToName: Property.ShortText({ displayName: 'To Name', required: true }),
    addressToStreet: Property.ShortText({ displayName: 'To Street', required: true }),
    addressToCity: Property.ShortText({ displayName: 'To City', required: true }),
    addressToState: Property.ShortText({ displayName: 'To State', required: true }),
    addressToZip: Property.ShortText({ displayName: 'To ZIP', required: true }),
    addressToCountry: Property.ShortText({ displayName: 'To Country', description: 'ISO 2-letter country code (e.g., US)', required: true, defaultValue: 'US' }),
    parcelLength: Property.Number({ displayName: 'Parcel Length (in)', required: true }),
    parcelWidth: Property.Number({ displayName: 'Parcel Width (in)', required: true }),
    parcelHeight: Property.Number({ displayName: 'Parcel Height (in)', required: true }),
    parcelWeight: Property.Number({ displayName: 'Parcel Weight (oz)', required: true }),
    async: Property.Checkbox({ displayName: 'Async', description: 'Process shipment asynchronously', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return shippoRequest(context.auth as unknown as string, '/shipments', 'POST', {
      address_from: {
        name: props.addressFromName,
        street1: props.addressFromStreet,
        city: props.addressFromCity,
        state: props.addressFromState,
        zip: props.addressFromZip,
        country: props.addressFromCountry,
      },
      address_to: {
        name: props.addressToName,
        street1: props.addressToStreet,
        city: props.addressToCity,
        state: props.addressToState,
        zip: props.addressToZip,
        country: props.addressToCountry,
      },
      parcels: [{
        length: String(props.parcelLength),
        width: String(props.parcelWidth),
        height: String(props.parcelHeight),
        distance_unit: 'in',
        weight: String(props.parcelWeight),
        mass_unit: 'oz',
      }],
      async: props.async ?? false,
    })
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Get details of a specific shipment',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
  },
  async run(context) {
    const { shipmentId } = context.propsValue as unknown as { shipmentId: string }
    return shippoRequest(context.auth as unknown as string, `/shipments/${shipmentId}`)
  },
})

const listRatesAction = createAction({
  name: 'list_rates',
  displayName: 'List Rates',
  description: 'List available shipping rates for a shipment',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', description: 'Shipment object ID to get rates for', required: true }),
  },
  async run(context) {
    const { shipmentId } = context.propsValue as unknown as { shipmentId: string }
    return shippoRequest(context.auth as unknown as string, `/shipments/${shipmentId}/rates`)
  },
})

const createLabelAction = createAction({
  name: 'create_label',
  displayName: 'Create Label (Transaction)',
  description: 'Purchase a shipping label by creating a transaction from a rate',
  requireAuth: true,
  props: {
    rateId: Property.ShortText({ displayName: 'Rate ID', description: 'Rate object ID to purchase', required: true }),
    labelFileType: Property.StaticDropdown({
      displayName: 'Label File Type', required: false, defaultValue: 'PDF',
      options: { options: [{ label: 'PDF', value: 'PDF' }, { label: 'PNG', value: 'PNG' }, { label: 'PDF 4x6', value: 'PDF_4x6' }, { label: 'ZPLII', value: 'ZPLII' }] },
    }),
    async: Property.Checkbox({ displayName: 'Async', description: 'Process transaction asynchronously', required: false, defaultValue: false }),
  },
  async run(context) {
    const { rateId, labelFileType, async: asyncFlag } = context.propsValue as unknown as { rateId: string; labelFileType?: string; async?: boolean }
    return shippoRequest(context.auth as unknown as string, '/transactions', 'POST', {
      rate: rateId,
      label_file_type: labelFileType ?? 'PDF',
      async: asyncFlag ?? false,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Shippo API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return shippoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const trackingUpdatedTrigger = createTrigger({
  name: 'tracking_updated',
  displayName: 'Tracking Updated',
  description: 'Triggers when a shipment tracking status is updated',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    carrier: 'usps',
    tracking_number: '9400111899223456789012',
    tracking_status: {
      status: 'TRANSIT',
      substatus: 'in_transit',
      status_date: '2025-01-15T10:00:00Z',
      location: { city: 'San Francisco', state: 'CA', zip: '94107', country: 'US' },
    },
    transaction: 'abc123',
  },
  async onEnable(context) {
    const webhookUrl = context.webhookUrl
    const response = await shippoRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: webhookUrl,
      event: 'track_updated',
      is_test: false,
    })
    await context.store.put('webhookId', (response as any).object_id ?? (response as any).id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await shippoRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const shippo = createPiece({
  displayName: 'Shippo',
  description: 'Multi-carrier shipping API for rates, labels, and tracking',
  logoUrl: 'https://weavz.io/integrations/shippo.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Shippo API token (Settings > API)',
    required: true,
  }),
  actions: [createShipmentAction, getShipmentAction, listRatesAction, createLabelAction, customApiCallAction],
  triggers: [trackingUpdatedTrigger],
})
