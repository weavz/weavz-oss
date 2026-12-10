import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.revenuecat.com/v2'

type JsonObject = Record<string, unknown>

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''))
}

function pageQuery(props: JsonObject): string {
  const params = new URLSearchParams()
  if (typeof props.limit === 'number' && Number.isFinite(props.limit)) params.set('limit', String(Math.min(Math.max(Math.floor(props.limit), 1), 100)))
  if (typeof props.startingAfter === 'string' && props.startingAfter.trim()) params.set('starting_after', props.startingAfter.trim())
  const query = params.toString()
  return query ? `?${query}` : ''
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const record = headers as Record<string, unknown>
  const direct = record[name] ?? record[name.toLowerCase()] ?? record[name.toUpperCase()]
  return Array.isArray(direct) ? String(direct[0] ?? '') : typeof direct === 'string' ? direct : undefined
}

async function revenueCatRequest(auth: unknown, path: string, init: RequestInit = {}) {
  const apiKey = secretTextValue(auth, 'RevenueCat v2 secret API key')
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`RevenueCat API error (${response.status}): ${text}`)
  return data
}

const pageProps = {
  limit: Property.Number({ displayName: 'Limit', description: '1-100 items. RevenueCat defaults to 20.', required: false }),
  startingAfter: Property.ShortText({ displayName: 'Starting After', description: 'Object ID from the previous page.', required: false }),
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List RevenueCat projects visible to the API key.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return revenueCatRequest(context.auth, `/projects${pageQuery(context.propsValue as JsonObject)}`)
  },
})

const listAppsAction = createAction({
  name: 'list_apps',
  displayName: 'List Apps',
  description: 'List apps in a RevenueCat project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}/apps${pageQuery(props)}`)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List RevenueCat customers with cursor pagination.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}/customers${pageQuery(props)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one RevenueCat customer by customer ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { projectId: string; customerId: string }
    return revenueCatRequest(context.auth, `/projects/${encodeURIComponent(props.projectId)}/customers/${encodeURIComponent(props.customerId)}`)
  },
})

const listCustomerSubscriptionsAction = createAction({
  name: 'list_customer_subscriptions',
  displayName: 'List Customer Subscriptions',
  description: 'List subscriptions associated with a RevenueCat customer.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(
      context.auth,
      `/projects/${encodeURIComponent(String(props.projectId))}/customers/${encodeURIComponent(String(props.customerId))}/subscriptions${pageQuery(props)}`,
    )
  },
})

const listCustomerPurchasesAction = createAction({
  name: 'list_customer_purchases',
  displayName: 'List Customer Purchases',
  description: 'List purchases associated with a RevenueCat customer.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(
      context.auth,
      `/projects/${encodeURIComponent(String(props.projectId))}/customers/${encodeURIComponent(String(props.customerId))}/purchases${pageQuery(props)}`,
    )
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List RevenueCat products configured for a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}/products${pageQuery(props)}`)
  },
})

const listOfferingsAction = createAction({
  name: 'list_offerings',
  displayName: 'List Offerings',
  description: 'List RevenueCat offerings configured for a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return revenueCatRequest(context.auth, `/projects/${encodeURIComponent(String(props.projectId))}/offerings${pageQuery(props)}`)
  },
})

const subscriptionEventTrigger = createTrigger({
  name: 'subscription_event',
  displayName: 'Subscription Event',
  description: 'Triggers from a RevenueCat webhook integration created for this project.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Webhook Name', required: false, defaultValue: 'Weavz subscription events' }),
    authorizationHeader: Property.ShortText({ displayName: 'Authorization Header', description: 'Optional exact header value RevenueCat should send to Weavz.', required: false }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: false,
      options: {
        options: [
          { label: 'Both', value: '' },
          { label: 'Production', value: 'production' },
          { label: 'Sandbox', value: 'sandbox' },
        ],
      },
    }),
    appId: Property.ShortText({ displayName: 'App ID', description: 'Optional RevenueCat app ID to scope events.', required: false }),
    eventTypes: Property.Array({ displayName: 'Event Types', description: 'Optional RevenueCat webhook event types such as renewal, cancellation, billing_issue.', required: false }),
  },
  sampleData: { event: { type: 'RENEWAL', app_user_id: 'user_123', product_id: 'monthly_pro' } },
  async onEnable(context) {
    const props = context.propsValue as unknown as {
      projectId: string
      name?: string
      authorizationHeader?: string
      environment?: string
      appId?: string
      eventTypes?: string[]
    }
    const body = compact({
      name: props.name || 'Weavz subscription events',
      url: context.webhookUrl,
      authorization_header: props.authorizationHeader,
      environment: props.environment || null,
      app_id: props.appId,
      event_types: Array.isArray(props.eventTypes) && props.eventTypes.length > 0 ? props.eventTypes : null,
    })
    const created = await revenueCatRequest(context.auth, `/projects/${encodeURIComponent(props.projectId)}/integrations/webhooks`, {
      method: 'POST',
      body: JSON.stringify(body),
    }) as JsonObject
    if (typeof created.id === 'string') await context.store.put('webhookIntegrationId', created.id)
  },
  async onDisable(context) {
    const props = context.propsValue as unknown as { projectId: string }
    const id = await context.store.get('webhookIntegrationId') as string | undefined
    if (id) {
      await revenueCatRequest(context.auth, `/projects/${encodeURIComponent(props.projectId)}/integrations/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' })
    }
    await context.store.delete('webhookIntegrationId')
  },
  async run(context) {
    const expected = (context.propsValue as unknown as { authorizationHeader?: string }).authorizationHeader
    if (expected) {
      const actual = headerValue(context.payload?.headers, 'authorization')
      if (actual !== expected) throw new Error('Invalid RevenueCat webhook authorization header.')
    }
    return [context.payload.body]
  },
})

export const revenuecat = createPiece({
  displayName: 'RevenueCat',
  description: 'Subscription analytics, customer, purchase, offering, and webhook automation for app monetization.',
  logoUrl: 'https://weavz.io/integrations/revenuecat.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'RevenueCat API Key',
    description: 'RevenueCat REST API v2 secret key with the needed read or webhook configuration permissions.',
    required: true,
  }),
  actions: [
    listProjectsAction,
    listAppsAction,
    listCustomersAction,
    getCustomerAction,
    listCustomerSubscriptionsAction,
    listCustomerPurchasesAction,
    listProductsAction,
    listOfferingsAction,
  ],
  triggers: [subscriptionEventTrigger],
})
