import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, JsonObject, parseJsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

const BASE_URL = 'https://api.samsara.com'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function csv(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.map(String).filter(Boolean).join(',')
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

async function samsaraRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const token = requiredString(auth, 'Samsara API token')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  return requestJson('Samsara', url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listVehiclesAction = createAction({
  name: 'list_vehicles',
  displayName: 'List Vehicles',
  description: 'List Samsara vehicles with bounded pagination and optional tag filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    tagIds: Property.Array({ displayName: 'Tag IDs', description: 'Optional Samsara tag IDs for least-privilege fleet scoping.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; after?: string; tagIds?: unknown[] }
    return samsaraRequest(context.auth, '/fleet/vehicles', {
      query: { limit: boundedNumber(props.limit, 50, 1, 512), after: props.after, tagIds: csv(props.tagIds) },
    })
  },
})

const getVehicleAction = createAction({
  name: 'get_vehicle',
  displayName: 'Get Vehicle',
  description: 'Fetch one Samsara vehicle by exact vehicle ID.',
  requireAuth: true,
  props: { vehicleId: Property.ShortText({ displayName: 'Vehicle ID', required: true }) },
  async run(context) {
    const { vehicleId } = context.propsValue as { vehicleId: string }
    return samsaraRequest(context.auth, `/fleet/vehicles/${encodeURIComponent(vehicleId)}`)
  },
})

const listDriversAction = createAction({
  name: 'list_drivers',
  displayName: 'List Drivers',
  description: 'List Samsara drivers with bounded pagination. Driver PII is returned only when the token scope allows it.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    tagIds: Property.Array({ displayName: 'Tag IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; after?: string; tagIds?: unknown[] }
    return samsaraRequest(context.auth, '/fleet/drivers', {
      query: { limit: boundedNumber(props.limit, 50, 1, 512), after: props.after, tagIds: csv(props.tagIds) },
    })
  },
})

const vehicleStatsFeedAction = createAction({
  name: 'get_vehicle_stats_feed',
  displayName: 'Get Vehicle Stats Feed',
  description: 'Read Samsara vehicle stats feed updates. Store and pass the returned cursor to continue from the last feed position.',
  requireAuth: true,
  props: {
    types: Property.Array({ displayName: 'Stat Types', description: 'For example gps, engineStates, fuelPercents, odometerMeters.', required: true }),
    vehicleIds: Property.Array({ displayName: 'Vehicle IDs', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { types?: unknown[]; vehicleIds?: unknown[]; after?: string }
    return samsaraRequest(context.auth, '/fleet/vehicles/stats/feed', {
      query: { types: csv(props.types), vehicleIds: csv(props.vehicleIds), after: props.after },
    })
  },
})

const createRouteAction = createAction({
  name: 'create_route',
  displayName: 'Create Route',
  description: 'Create a Samsara route plan using the documented route request body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Route Body', required: true }) },
  async run(context) {
    return samsaraRequest(context.auth, '/fleet/routes', { method: 'POST', body: parseJsonObject((context.propsValue as { body: unknown }).body, 'Route body') })
  },
})

const updateRouteAction = createAction({
  name: 'update_route',
  displayName: 'Update Route',
  description: 'Update a Samsara route plan by exact route ID using documented route fields.',
  requireAuth: true,
  props: {
    routeId: Property.ShortText({ displayName: 'Route ID', required: true }),
    body: Property.Json({ displayName: 'Route Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { routeId: string; body: unknown }
    return samsaraRequest(context.auth, `/fleet/routes/${encodeURIComponent(props.routeId)}`, { method: 'PATCH', body: parseJsonObject(props.body, 'Route fields') })
  },
})

const deleteRouteAction = createAction({
  name: 'delete_route',
  displayName: 'Delete Route',
  description: 'Delete a Samsara route plan by exact route ID.',
  requireAuth: true,
  props: { routeId: Property.ShortText({ displayName: 'Route ID', required: true }) },
  async run(context) {
    const { routeId } = context.propsValue as { routeId: string }
    return samsaraRequest(context.auth, `/fleet/routes/${encodeURIComponent(routeId)}`, { method: 'DELETE' })
  },
})

const vehicleStatsUpdatedTrigger = createTrigger({
  name: 'vehicle_stats_updated',
  displayName: 'Vehicle Stats Updated',
  description: 'Poll Samsara vehicle stats feed after an initial baseline cursor.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    types: Property.Array({ displayName: 'Stat Types', required: true }),
    vehicleIds: Property.Array({ displayName: 'Vehicle IDs', required: false }),
  },
  sampleData: { id: 'vehicle-id', gps: [{ time: '2026-06-22T00:00:00Z', latitude: 37.7, longitude: -122.4 }] },
  async onEnable(context) {
    const props = context.propsValue as { types?: unknown[]; vehicleIds?: unknown[] }
    const result = await samsaraRequest(context.auth, '/fleet/vehicles/stats/feed', { query: { types: csv(props.types), vehicleIds: csv(props.vehicleIds) } })
    await baselineState(context, 'samsara:vehicle-stats', recordsFromResponse(result, ['data']))
  },
  async onDisable(context) {
    await context.store.delete('samsara:vehicle-stats')
  },
  async run(context) {
    const props = context.propsValue as { types?: unknown[]; vehicleIds?: unknown[] }
    const result = await samsaraRequest(context.auth, '/fleet/vehicles/stats/feed', { query: { types: csv(props.types), vehicleIds: csv(props.vehicleIds) } })
    return changedItems(context, 'samsara:vehicle-stats', recordsFromResponse(result, ['data']))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Samsara webhook events such as vehicle, driver, route, geofence, issue, and alert events. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', description: 'Optional exact Samsara event type filter.', required: false }),
  },
  sampleData: { eventType: 'VehicleUpdated', data: { id: 'vehicle-id' } },
  async onEnable(context) {
    await context.store.put('samsaraWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('samsaraWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.eventType && String(body.eventType ?? body.type ?? '') !== props.eventType) return []
    return [body]
  },
})

export const samsara = createPiece({
  displayName: 'Samsara',
  description: 'Fleet telematics API for vehicles, drivers, vehicle stats feeds, routes, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/samsara.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Samsara API Token',
    description: 'Bearer API token from Samsara Dashboard API Tokens with only the scopes needed for enabled actions.',
    required: true,
  }),
  actions: [listVehiclesAction, getVehicleAction, listDriversAction, vehicleStatsFeedAction, createRouteAction, updateRouteAction, deleteRouteAction],
  triggers: [vehicleStatsUpdatedTrigger, webhookEventTrigger],
})
