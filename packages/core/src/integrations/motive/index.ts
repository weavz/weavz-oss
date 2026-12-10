import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, JsonObject, parseJsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

const BASE_URL = 'https://api.gomotive.com'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function motiveRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const apiKey = requiredString(auth, 'Motive API key')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  return requestJson('Motive', url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listVehicleLocationsAction = createAction({
  name: 'list_vehicle_locations',
  displayName: 'List Vehicle Locations',
  description: 'List Motive vehicle locations through the v3 Vehicle Gateway endpoint. Use filters for least-privilege location reads.',
  requireAuth: true,
  props: {
    vehicleId: Property.Number({ displayName: 'Vehicle ID', required: false }),
    vehicleStatus: Property.ShortText({ displayName: 'Vehicle Status', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    pageNo: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { vehicleId?: number; vehicleStatus?: string; perPage?: number; pageNo?: number }
    return motiveRequest(context.auth, '/v3/vehicle_locations', {
      query: { vehicle_id: props.vehicleId, vehicle_status: props.vehicleStatus, per_page: boundedNumber(props.perPage, 25, 1, 100), page_no: boundedNumber(props.pageNo, 1, 1, 100000) },
    })
  },
})

const listVehiclesAction = createAction({
  name: 'list_vehicles',
  displayName: 'List Vehicles',
  description: 'List Motive company vehicles, optionally restricted to vehicles updated after a UTC timestamp.',
  requireAuth: true,
  props: {
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'UTC timestamp such as 2026-06-22T00:00:00Z.', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    pageNo: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { updatedAfter?: string; perPage?: number; pageNo?: number }
    return motiveRequest(context.auth, '/v1/vehicles', { query: { updated_after: props.updatedAfter, per_page: boundedNumber(props.perPage, 25, 1, 100), page_no: boundedNumber(props.pageNo, 1, 1, 100000) } })
  },
})

const getVehicleAction = createAction({
  name: 'get_vehicle',
  displayName: 'Get Vehicle',
  description: 'Fetch one Motive vehicle by exact vehicle ID.',
  requireAuth: true,
  props: { vehicleId: Property.Number({ displayName: 'Vehicle ID', required: true }) },
  async run(context) {
    const { vehicleId } = context.propsValue as { vehicleId: number }
    return motiveRequest(context.auth, `/v1/vehicles/${encodeURIComponent(String(vehicleId))}`)
  },
})

const createVehicleAction = createAction({
  name: 'create_vehicle',
  displayName: 'Create Vehicle',
  description: 'Create a Motive vehicle using the documented vehicle body. Include gateway and external ID details when required by your account.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Vehicle Body', required: true }) },
  async run(context) {
    return motiveRequest(context.auth, '/v1/vehicles', { method: 'POST', body: parseJsonObject((context.propsValue as { body: unknown }).body, 'Vehicle body') })
  },
})

const updateVehicleAction = createAction({
  name: 'update_vehicle',
  displayName: 'Update Vehicle',
  description: 'Update a Motive vehicle by exact vehicle ID using documented vehicle fields.',
  requireAuth: true,
  props: {
    vehicleId: Property.Number({ displayName: 'Vehicle ID', required: true }),
    body: Property.Json({ displayName: 'Vehicle Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { vehicleId: number; body: unknown }
    return motiveRequest(context.auth, `/v1/vehicles/${encodeURIComponent(String(props.vehicleId))}`, { method: 'PUT', body: parseJsonObject(props.body, 'Vehicle fields') })
  },
})

const listDriverLocationsAction = createAction({
  name: 'list_driver_locations',
  displayName: 'List Driver Locations',
  description: 'List Motive drivers with current location and vehicle information. Use bounded pages for PII-heavy operations.',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    pageNo: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { perPage?: number; pageNo?: number }
    return motiveRequest(context.auth, '/v1/driver_locations', { query: { per_page: boundedNumber(props.perPage, 25, 1, 100), page_no: boundedNumber(props.pageNo, 1, 1, 100000) } })
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Motive user such as a driver, fleet user, or admin using the documented user body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'User Body', required: true }) },
  async run(context) {
    return motiveRequest(context.auth, '/v1/users', { method: 'POST', body: parseJsonObject((context.propsValue as { body: unknown }).body, 'User body') })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a Motive user by exact user ID.',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
    body: Property.Json({ displayName: 'User Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: number; body: unknown }
    return motiveRequest(context.auth, `/v1/users/${encodeURIComponent(String(props.userId))}`, { method: 'PUT', body: parseJsonObject(props.body, 'User fields') })
  },
})

const vehicleLocationUpdatedTrigger = createTrigger({
  name: 'vehicle_location_updated',
  displayName: 'Vehicle Location Updated',
  description: 'Poll Motive vehicle locations after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    vehicleId: Property.Number({ displayName: 'Vehicle ID', required: false }),
    vehicleStatus: Property.ShortText({ displayName: 'Vehicle Status', required: false }),
  },
  sampleData: { vehicle: { id: 123, number: 'Truck 12' }, current_location: { lat: 37.7, lon: -122.4 } },
  async onEnable(context) {
    const props = context.propsValue as { vehicleId?: number; vehicleStatus?: string }
    const result = await motiveRequest(context.auth, '/v3/vehicle_locations', { query: { vehicle_id: props.vehicleId, vehicle_status: props.vehicleStatus, per_page: 100 } })
    await baselineState(context, 'motive:vehicle-locations', recordsFromResponse(result, ['vehicle_locations', 'vehicles', 'data']))
  },
  async onDisable(context) {
    await context.store.delete('motive:vehicle-locations')
  },
  async run(context) {
    const props = context.propsValue as { vehicleId?: number; vehicleStatus?: string }
    const result = await motiveRequest(context.auth, '/v3/vehicle_locations', { query: { vehicle_id: props.vehicleId, vehicle_status: props.vehicleStatus, per_page: 100 } })
    return changedItems(context, 'motive:vehicle-locations', recordsFromResponse(result, ['vehicle_locations', 'vehicles', 'data']))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Motive company webhook events. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }) },
  sampleData: { event_type: 'vehicle.updated', vehicle: { id: 123 } },
  async onEnable(context) {
    await context.store.put('motiveWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('motiveWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.eventType && String(body.event_type ?? body.eventType ?? '') !== props.eventType) return []
    return [body]
  },
})

export const motive = createPiece({
  displayName: 'Motive',
  description: 'Fleet operations API for Motive vehicles, locations, drivers, users, and company webhooks.',
  logoUrl: 'https://weavz.io/integrations/motive.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Motive API Key',
    description: 'API key from Motive Dashboard Developers. Requests use the X-API-Key header.',
    required: true,
  }),
  actions: [listVehicleLocationsAction, listVehiclesAction, getVehicleAction, createVehicleAction, updateVehicleAction, listDriverLocationsAction, createUserAction, updateUserAction],
  triggers: [vehicleLocationUpdatedTrigger, webhookEventTrigger],
})
