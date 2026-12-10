import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.easypost.com/v2'

async function easypostRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const credentials = btoa(`${apiKey}:`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`EasyPost API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create a new shipment with to/from addresses and parcel details',
  requireAuth: true,
  props: {
    fromName: Property.ShortText({ displayName: 'From Name', required: true }),
    fromStreet1: Property.ShortText({ displayName: 'From Street', required: true }),
    fromCity: Property.ShortText({ displayName: 'From City', required: true }),
    fromState: Property.ShortText({ displayName: 'From State', required: true }),
    fromZip: Property.ShortText({ displayName: 'From ZIP', required: true }),
    fromCountry: Property.ShortText({ displayName: 'From Country', required: false, defaultValue: 'US' }),
    toName: Property.ShortText({ displayName: 'To Name', required: true }),
    toStreet1: Property.ShortText({ displayName: 'To Street', required: true }),
    toCity: Property.ShortText({ displayName: 'To City', required: true }),
    toState: Property.ShortText({ displayName: 'To State', required: true }),
    toZip: Property.ShortText({ displayName: 'To ZIP', required: true }),
    toCountry: Property.ShortText({ displayName: 'To Country', required: false, defaultValue: 'US' }),
    length: Property.Number({ displayName: 'Parcel Length (in)', required: true }),
    width: Property.Number({ displayName: 'Parcel Width (in)', required: true }),
    height: Property.Number({ displayName: 'Parcel Height (in)', required: true }),
    weight: Property.Number({ displayName: 'Parcel Weight (oz)', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return easypostRequest(context.auth as unknown as string, '/shipments', 'POST', {
      shipment: {
        from_address: {
          name: props.fromName,
          street1: props.fromStreet1,
          city: props.fromCity,
          state: props.fromState,
          zip: props.fromZip,
          country: props.fromCountry ?? 'US',
        },
        to_address: {
          name: props.toName,
          street1: props.toStreet1,
          city: props.toCity,
          state: props.toState,
          zip: props.toZip,
          country: props.toCountry ?? 'US',
        },
        parcel: {
          length: props.length,
          width: props.width,
          height: props.height,
          weight: props.weight,
        },
      },
    })
  },
})

const buyShipmentAction = createAction({
  name: 'buy_shipment',
  displayName: 'Buy Shipment',
  description: 'Purchase a shipping label for an existing shipment',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', description: 'The shipment ID (e.g., shp_...)', required: true }),
    rateId: Property.ShortText({ displayName: 'Rate ID', description: 'The selected rate ID from shipment rates', required: true }),
  },
  async run(context) {
    const { shipmentId, rateId } = context.propsValue as unknown as { shipmentId: string; rateId: string }
    return easypostRequest(context.auth as unknown as string, `/shipments/${shipmentId}/buy`, 'POST', {
      rate: { id: rateId },
    })
  },
})

const listTrackersAction = createAction({
  name: 'list_trackers',
  displayName: 'List Trackers',
  description: 'List all trackers for your account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { pageSize } = context.propsValue as unknown as { pageSize?: number }
    return easypostRequest(context.auth as unknown as string, `/trackers?page_size=${pageSize ?? 20}`)
  },
})

const createAddressAction = createAction({
  name: 'create_address',
  displayName: 'Create Address',
  description: 'Create and optionally verify an address',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    street1: Property.ShortText({ displayName: 'Street 1', required: true }),
    street2: Property.ShortText({ displayName: 'Street 2', required: false }),
    city: Property.ShortText({ displayName: 'City', required: true }),
    state: Property.ShortText({ displayName: 'State', required: true }),
    zip: Property.ShortText({ displayName: 'ZIP Code', required: true }),
    country: Property.ShortText({ displayName: 'Country', required: false, defaultValue: 'US' }),
    verify: Property.Checkbox({ displayName: 'Verify Address', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const addressData: Record<string, unknown> = {
      name: props.name,
      company: props.company,
      street1: props.street1,
      street2: props.street2,
      city: props.city,
      state: props.state,
      zip: props.zip,
      country: props.country ?? 'US',
    }
    const params = props.verify ? '?verify[]=delivery' : ''
    return easypostRequest(context.auth as unknown as string, `/addresses${params}`, 'POST', {
      address: addressData,
    })
  },
})

export const easypost = createPiece({
  displayName: 'EasyPost',
  description: 'Shipping API for label generation, tracking, and address verification',
  logoUrl: 'https://cdn.activepieces.com/pieces/easypost.png',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your EasyPost API key',
    required: true,
  }),
  actions: [createShipmentAction, buyShipmentAction, listTrackersAction, createAddressAction],
  triggers: [],
})
