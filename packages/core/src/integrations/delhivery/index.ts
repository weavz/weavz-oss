import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DelhiveryAuth = {
  apiToken: string
  environment?: 'production' | 'staging'
}

const PRODUCTION_BASE_URL = 'https://track.delhivery.com'
const STAGING_BASE_URL = 'https://staging-express.delhivery.com'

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

function auth(authInput: unknown): { token: string; baseUrl: string } {
  const props = customAuthProps<DelhiveryAuth>(authInput, 'Delhivery authentication')
  return {
    token: props.apiToken,
    baseUrl: props.environment === 'staging' ? STAGING_BASE_URL : PRODUCTION_BASE_URL,
  }
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function delhiveryRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject; form?: JsonObject } = {}) {
  const connection = auth(authInput)
  const headers: Record<string, string> = {
    Authorization: `Token ${connection.token}`,
    Accept: 'application/json',
  }
  let body: string | undefined
  if (options.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(options.form)) {
      if (hasValue(value)) params.set(key, typeof value === 'string' ? value : JSON.stringify(value))
    }
    body = params.toString()
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  const response = await fetch(`${connection.baseUrl}${appendQuery(path, options.query)}`, {
    method: options.method || 'GET',
    headers,
    ...(body ? { body } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Delhivery API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const createPackageOrderAction = createAction({
  name: 'create_package_order',
  displayName: 'Create Package Order',
  description: 'Create a Delhivery package order using the package order creation API.',
  requireAuth: true,
  props: {
    shipment: Property.Json({ displayName: 'Shipment Body', description: 'Delhivery shipment/order payload.', required: true }),
    pickupLocation: Property.Json({ displayName: 'Pickup Location', description: 'Optional Delhivery pickup location object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { shipment: unknown; pickupLocation?: unknown }
    return delhiveryRequest(context.auth, '/api/cmu/create.json', {
      method: 'POST',
      form: compact({
        format: 'json',
        data: {
          shipments: [jsonObject(props.shipment, 'Shipment Body')],
          pickup_location: jsonObject(props.pickupLocation, 'Pickup Location'),
        },
      }),
    })
  },
})

const generateWaybillsAction = createAction({
  name: 'generate_waybills',
  displayName: 'Generate Waybills',
  description: 'Generate one or more Delhivery waybill numbers.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { count?: number }
    return delhiveryRequest(context.auth, '/waybill/api/bulk/json/', { query: { count: props.count ?? 1 } })
  },
})

const trackPackagesAction = createAction({
  name: 'track_packages',
  displayName: 'Track Packages',
  description: 'Track one or more Delhivery packages by waybill number.',
  requireAuth: true,
  props: {
    waybills: Property.ShortText({ displayName: 'Waybills', description: 'Comma-separated waybill numbers.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { waybills: string }
    return delhiveryRequest(context.auth, '/api/v1/packages/json/', { query: { waybill: props.waybills } })
  },
})

const editPackageAction = createAction({
  name: 'edit_package',
  displayName: 'Edit Package',
  description: 'Update a Delhivery package/order while the package is still editable.',
  requireAuth: true,
  props: {
    editBody: Property.Json({ displayName: 'Edit Body', description: 'Delhivery package edit payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { editBody: unknown }
    return delhiveryRequest(context.auth, '/api/p/edit', { method: 'POST', body: jsonObject(props.editBody, 'Edit Body') })
  },
})

const cancelPackageAction = createAction({
  name: 'cancel_package',
  displayName: 'Cancel Package',
  description: 'Cancel a Delhivery package by waybill number.',
  requireAuth: true,
  props: {
    waybill: Property.ShortText({ displayName: 'Waybill', required: true }),
    cancellation: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { waybill: string; cancellation: boolean }
    if (props.cancellation !== true) throw new Error('Confirm cancellation before cancelling the Delhivery package.')
    return delhiveryRequest(context.auth, '/api/p/edit', { method: 'POST', body: { waybill: props.waybill, cancellation: true } })
  },
})

const createPickupRequestAction = createAction({
  name: 'create_pickup_request',
  displayName: 'Create Pickup Request',
  description: 'Create a Delhivery first-mile pickup request.',
  requireAuth: true,
  props: {
    pickup: Property.Json({ displayName: 'Pickup Body', description: 'Delhivery pickup request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { pickup: unknown }
    return delhiveryRequest(context.auth, '/fm/request/new/', { method: 'POST', body: jsonObject(props.pickup, 'Pickup Body') })
  },
})

export const delhivery = createPiece({
  displayName: 'Delhivery',
  description: 'India logistics APIs for package order creation, waybill generation, tracking, edits, cancellations, and pickup requests.',
  logoUrl: 'https://weavz.io/integrations/delhivery.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Delhivery API Token',
    description: 'Use the static Delhivery API token from Delhivery One or your business SPOC.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Staging', value: 'staging' }] },
      }),
    },
  }),
  actions: [
    createPackageOrderAction,
    generateWaybillsAction,
    trackPackagesAction,
    editPackageAction,
    cancelPackageAction,
    createPickupRequestAction,
  ],
  triggers: [],
})
