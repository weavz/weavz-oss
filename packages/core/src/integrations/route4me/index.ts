import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function r4mRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const sep = path.includes('?') ? '&' : '?'
  const response = await fetch(`https://api.route4me.com/api.v4${path}${sep}api_key=${apiKey}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Route4Me API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const optimizeRouteAction = createAction({
  name: 'optimize_route',
  displayName: 'Optimize Route',
  description: 'Create and optimize a new route',
  requireAuth: true,
  props: {
    addresses: Property.Json({
      displayName: 'Addresses',
      description: 'Array of addresses: [{address, lat, lng, is_depot?}]',
      required: true,
    }),
    algorithm_type: Property.Number({
      displayName: 'Algorithm Type',
      description: 'Optimization algorithm (default: 1 = TSP)',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const { addresses, algorithm_type } = context.propsValue as unknown as {
      addresses: unknown; algorithm_type?: number
    }
    const token = context.auth as unknown as string
    return r4mRequest(token, '/optimization_problem.php', 'POST', {
      addresses,
      parameters: { algorithm_type: algorithm_type ?? 1 },
    })
  },
})

const createAddressAction = createAction({
  name: 'create_address',
  displayName: 'Create Address',
  description: 'Add an address to an existing route',
  requireAuth: true,
  props: {
    route_id: Property.ShortText({ displayName: 'Route ID', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: true }),
    lat: Property.Number({ displayName: 'Latitude', required: true }),
    lng: Property.Number({ displayName: 'Longitude', required: true }),
  },
  async run(context) {
    const { route_id, address, lat, lng } = context.propsValue as unknown as {
      route_id: string; address: string; lat: number; lng: number
    }
    const token = context.auth as unknown as string
    return r4mRequest(token, '/address.php', 'POST', {
      route_id,
      addresses: [{ address, lat, lng }],
    })
  },
})

const getOrdersAction = createAction({
  name: 'get_orders',
  displayName: 'Get Orders',
  description: 'List orders in Route4Me',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const token = context.auth as unknown as string
    return r4mRequest(token, `/order.php?limit=${limit ?? 30}`)
  },
})

const trackVehicleAction = createAction({
  name: 'track_vehicle',
  displayName: 'Track Vehicle',
  description: 'Get route details with tracking information',
  requireAuth: true,
  props: {
    route_id: Property.ShortText({ displayName: 'Route ID', required: true }),
  },
  async run(context) {
    const { route_id } = context.propsValue as unknown as { route_id: string }
    const token = context.auth as unknown as string
    return r4mRequest(token, `/route.php?route_id=${route_id}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Route4Me API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /route.php)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = context.auth as unknown as string
    return r4mRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const routeCompletedTrigger = createTrigger({
  name: 'route_completed',
  displayName: 'Route Completed',
  description: 'Triggers when a route is marked as completed',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { route_id: '123', state: 'completed' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    await context.store.put('completedRouteIds', JSON.stringify([]))
  },
  async onDisable() {},
  async run(context) {
    const token = context.auth as unknown as string
    const knownCompleted = JSON.parse((await context.store.get('completedRouteIds') as string) || '[]') as string[]
    const result = await r4mRequest(token, '/route.php?limit=20')
    const routes = Array.isArray(result) ? result : (result.results || [])
    const newlyCompleted = routes.filter(
      (r: any) => r.state === 'completed' && !knownCompleted.includes(r.route_id),
    )
    if (newlyCompleted.length > 0) {
      const updatedIds = [...knownCompleted, ...newlyCompleted.map((r: any) => r.route_id)]
      await context.store.put('completedRouteIds', JSON.stringify(updatedIds.slice(-200)))
    }
    await context.store.put('lastPoll', new Date().toISOString())
    return newlyCompleted
  },
})

// --- Piece ---

export const route4me = createPiece({
  displayName: 'Route4Me',
  description: 'Route optimization and fleet management',
  logoUrl: 'https://weavz.io/integrations/route4me.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Route4Me API key',
    required: true,
  }),
  actions: [optimizeRouteAction, createAddressAction, getOrdersAction, trackVehicleAction, customApiCallAction],
  triggers: [routeCompletedTrigger],
})
