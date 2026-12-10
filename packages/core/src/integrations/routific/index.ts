import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  appendQuery,
  baselineState,
  changedItems,
  JsonObject,
  jsonBodyProp,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

const BASE_URL = 'https://planning-service.beta.routific.com/v1'

async function routificRequest(apiKeyInput: unknown, path: string, method = 'GET', body?: JsonObject | JsonObject[], query?: JsonObject) {
  const apiKey = requiredString(apiKeyInput, 'Routific API token')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  return requestJson('Routific', url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const createOrdersAction = createAction({
  name: 'create_orders',
  displayName: 'Create Orders',
  description: 'Push one or more delivery orders into a Routific workspace.',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    orders: Property.Json({ displayName: 'Orders Array', description: 'Array of documented Routific order objects.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { workspaceId: string; orders: unknown }
    const orders = Array.isArray(props.orders) ? props.orders as JsonObject[] : [parseJsonObject(props.orders, 'Orders')]
    return routificRequest(context.auth, '/orders', 'POST', orders, { workspaceId: props.workspaceId })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch a Routific order by Routific-generated order UUID.',
  requireAuth: true,
  props: {
    orderUuid: Property.ShortText({ displayName: 'Order UUID', required: true }),
  },
  async run(context) {
    return routificRequest(context.auth, `/orders/${encodeURIComponent((context.propsValue as { orderUuid: string }).orderUuid)}`)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update an existing Routific order using the same format as Create Orders.',
  requireAuth: true,
  props: {
    orderUuid: Property.ShortText({ displayName: 'Order UUID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { orderUuid: string; body?: unknown }
    return routificRequest(context.auth, `/orders/${encodeURIComponent(props.orderUuid)}`, 'PUT', parseJsonObject(props.body, 'Order body'))
  },
})

const listRoutesAction = createAction({
  name: 'list_routes',
  displayName: 'List Routes',
  description: 'Fetch route summaries for a Routific workspace and route date.',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Route date in YYYY-MM-DD format.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as { workspaceId: string; date: string; page?: number }
    return routificRequest(context.auth, '/routes', 'GET', undefined, { workspaceId: props.workspaceId, date: props.date, page: props.page })
  },
})

const getRouteTimelineAction = createAction({
  name: 'get_route_timeline',
  displayName: 'Get Route Timeline',
  description: 'Fetch route stop sequence, ETAs, actual timings, and order status details for one route.',
  requireAuth: true,
  props: {
    routeUuid: Property.ShortText({ displayName: 'Route UUID', required: true }),
  },
  async run(context) {
    return routificRequest(context.auth, `/routes/${encodeURIComponent((context.propsValue as { routeUuid: string }).routeUuid)}/timeline`)
  },
})

const publishRoutesAction = createAction({
  name: 'publish_routes',
  displayName: 'Publish Routes',
  description: 'Publish Routific routes for a workspace/date so drivers can receive route plans.',
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Route date in YYYY-MM-DD format.', required: true }),
    body: Property.Json({ displayName: 'Publish Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { workspaceId: string; date: string; body?: unknown }
    return routificRequest(context.auth, '/publish', 'POST', parseJsonObject(props.body, 'Publish body'), { workspaceId: props.workspaceId, date: props.date })
  },
})

const getPublishingStatusAction = createAction({
  name: 'get_publishing_status',
  displayName: 'Get Publishing Status',
  description: 'Fetch Routific route publishing status.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Publishing Job ID', required: true }),
  },
  async run(context) {
    return routificRequest(context.auth, `/publish/${encodeURIComponent((context.propsValue as { jobId: string }).jobId)}`)
  },
})

const routesPollingTrigger = createTrigger({
  name: 'route_created_or_updated',
  displayName: 'Route Created or Updated',
  description: 'Poll Routific route summaries for a workspace/date after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', required: true }),
  },
  sampleData: { uuid: '246612f0-f160-4649-bb16-292ebaa43555', status: 'published' },
  async onEnable(context) {
    const props = context.propsValue as { workspaceId: string; date: string }
    const result = await routificRequest(context.auth, '/routes', 'GET', undefined, { workspaceId: props.workspaceId, date: props.date })
    await baselineState(context, 'routific:routes', recordsFromResponse(result, ['routes']))
  },
  async onDisable(context) {
    await context.store.delete('routific:routes')
  },
  async run(context) {
    const props = context.propsValue as { workspaceId: string; date: string }
    const result = await routificRequest(context.auth, '/routes', 'GET', undefined, { workspaceId: props.workspaceId, date: props.date })
    return changedItems(context, 'routific:routes', recordsFromResponse(result, ['routes']))
  },
})

export const routific = createPiece({
  displayName: 'Routific',
  description: 'Regional delivery route planning operations for order intake, route publishing, timelines, and driver route status.',
  logoUrl: 'https://weavz.io/integrations/routific.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Routific API Token',
    description: 'API token from Company Settings > Integrations.',
    required: true,
  }),
  actions: [
    createOrdersAction,
    getOrderAction,
    updateOrderAction,
    listRoutesAction,
    getRouteTimelineAction,
    publishRoutesAction,
    getPublishingStatusAction,
  ],
  triggers: [routesPollingTrigger],
})
