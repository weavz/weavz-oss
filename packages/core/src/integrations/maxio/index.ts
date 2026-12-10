import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type MaxioAuth = {
  subdomain: string
  apiKey: string
}

function site(auth: MaxioAuth): string {
  return auth.subdomain.trim().replace(/^https?:\/\//, '').replace(/\.chargify\.com\/?$/, '').replace(/\.maxio\.com\/?$/, '').replace(/\/$/, '')
}

function clamp(value: unknown, fallback = 20, max = 200): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(Math.max(parsed, 1), max)
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function qs(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function request(auth: MaxioAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`https://${site(auth)}.chargify.com${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${auth.apiKey}:x`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Maxio API error (${response.status}): ${text}`)
  return data
}

function auth(contextAuth: unknown): MaxioAuth {
  const value = customAuthProps<MaxioAuth>(contextAuth, 'Maxio authentication')
  if (!value.subdomain || !value.apiKey) throw new Error('Maxio subdomain and API key are required.')
  return value
}

const listProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Page Size', description: '1-200 records.', required: false, defaultValue: 20 }),
}

const listCustomers = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Maxio customers with narrow pagination and optional email search.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Optional exact email filter when supported by the site.', required: false }),
    ...listProps,
  },
  async run(context) {
    const props = context.propsValue as { email?: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'page', props.page ?? 1)
    add(params, 'per_page', clamp(props.perPage))
    add(params, 'q', props.email)
    return request(auth(context.auth), `/customers.json${qs(params)}`)
  },
})

const getCustomer = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one Maxio customer by ID.',
  requireAuth: true,
  props: { customerId: Property.ShortText({ displayName: 'Customer ID', required: true }) },
  async run(context) {
    const { customerId } = context.propsValue as { customerId: string }
    return request(auth(context.auth), `/customers/${encodeURIComponent(customerId)}.json`)
  },
})

const createCustomer = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Maxio customer record without creating a subscription.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return request(auth(context.auth), '/customers.json', 'POST', {
      customer: {
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        organization: props.organization,
        reference: props.reference,
      },
    })
  },
})

const updateCustomer = createAction({
  name: 'update_customer',
  displayName: 'Update Customer',
  description: 'Update selected Maxio customer fields by ID.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
  },
  async run(context) {
    const { customerId, ...customer } = context.propsValue as Record<string, unknown> & { customerId: string }
    return request(auth(context.auth), `/customers/${encodeURIComponent(customerId)}.json`, 'PUT', { customer })
  },
})

const listSubscriptions = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Maxio subscriptions with status and customer filters.',
  requireAuth: true,
  props: {
    state: Property.ShortText({ displayName: 'State', description: 'For example active, canceled, past_due, trialing.', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    ...listProps,
  },
  async run(context) {
    const props = context.propsValue as { state?: string; customerId?: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'page', props.page ?? 1)
    add(params, 'per_page', clamp(props.perPage))
    add(params, 'state', props.state)
    add(params, 'customer_id', props.customerId)
    return request(auth(context.auth), `/subscriptions.json${qs(params)}`)
  },
})

const getSubscription = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get one Maxio subscription by ID.',
  requireAuth: true,
  props: { subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }) },
  async run(context) {
    const { subscriptionId } = context.propsValue as { subscriptionId: string }
    return request(auth(context.auth), `/subscriptions/${encodeURIComponent(subscriptionId)}.json`)
  },
})

const cancelSubscription = createAction({
  name: 'cancel_subscription',
  displayName: 'Cancel Subscription',
  description: 'Cancel a Maxio subscription by ID. Provide an optional cancellation message for audit context.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    cancellationMessage: Property.LongText({ displayName: 'Cancellation Message', required: false }),
  },
  async run(context) {
    const { subscriptionId, cancellationMessage } = context.propsValue as { subscriptionId: string; cancellationMessage?: string }
    return request(auth(context.auth), `/subscriptions/${encodeURIComponent(subscriptionId)}.json`, 'DELETE', cancellationMessage ? { subscription: { cancellation_message: cancellationMessage } } : undefined)
  },
})

const listInvoices = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Maxio invoices for reconciliation with optional status filter.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    ...listProps,
  },
  async run(context) {
    const props = context.propsValue as { status?: string; customerId?: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'page', props.page ?? 1)
    add(params, 'per_page', clamp(props.perPage))
    add(params, 'status', props.status)
    add(params, 'customer_id', props.customerId)
    return request(auth(context.auth), `/invoices.json${qs(params)}`)
  },
})

const recordUsage = createAction({
  name: 'record_component_usage',
  displayName: 'Record Component Usage',
  description: 'Record metered component usage for a subscription. Uses a precise subscription and component ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    componentId: Property.ShortText({ displayName: 'Component ID', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: true }),
    memo: Property.ShortText({ displayName: 'Memo', required: false }),
  },
  async run(context) {
    const { subscriptionId, componentId, quantity, memo } = context.propsValue as { subscriptionId: string; componentId: string; quantity: number; memo?: string }
    return request(auth(context.auth), `/subscriptions/${encodeURIComponent(subscriptionId)}/components/${encodeURIComponent(componentId)}/usages.json`, 'POST', {
      usage: { quantity, memo },
    })
  },
})

const newInvoice = createTrigger({
  name: 'new_invoice',
  displayName: 'New Invoice',
  description: 'Poll for Maxio invoices created after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { invoice: { uid: 'inv_123', status: 'open' } },
  async onEnable(context) {
    await context.store.put('lastSeenAt', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastSeenAt')
  },
  async run(context) {
    const lastSeenAt = (await context.store.get('lastSeenAt')) as string | null
    const now = new Date().toISOString()
    const params = new URLSearchParams({ per_page: '50', page: '1' })
    add(params, 'since_date', lastSeenAt)
    const data = await request(auth(context.auth), `/invoices.json${qs(params)}`) as unknown[]
    await context.store.put('lastSeenAt', now)
    return Array.isArray(data) ? data : []
  },
})

export const maxio = createPiece({
  displayName: 'Maxio Advanced Billing',
  description: 'Subscription billing, metered usage, invoices, and revenue operations for SaaS.',
  logoUrl: 'https://weavz.io/integrations/maxio.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Maxio API Key',
    description: 'Use your Maxio Advanced Billing site subdomain and private API key.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Site Subdomain', description: 'For acme.chargify.com enter acme.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listCustomers, getCustomer, createCustomer, updateCustomer, listSubscriptions, getSubscription, cancelSubscription, listInvoices, recordUsage],
  triggers: [newInvoice],
})
