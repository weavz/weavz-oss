import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type FrisbiiAuth = {
  privateKey: string
}

function frisbiiAuth(auth: unknown): FrisbiiAuth {
  const value = customAuthPropsWithLegacySecret<FrisbiiAuth>(auth, (privateKey) => ({ privateKey }), 'Frisbii authentication')
  if (!value.privateKey) throw new Error('Frisbii private API key is required.')
  return value
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function frisbiiRequest(authValue: FrisbiiAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`https://api.frisbii.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${authValue.privateKey}:`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Frisbii API error (${response.status}): ${text}`)
  return data
}

const getCustomer = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Frisbii customer by handle.',
  requireAuth: true,
  props: { customerHandle: Property.ShortText({ displayName: 'Customer Handle', required: true }) },
  async run(context) {
    const { customerHandle } = context.propsValue as { customerHandle: string }
    return frisbiiRequest(frisbiiAuth(context.auth), `/customer/${encodeURIComponent(customerHandle)}`)
  },
})

const createCustomer = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Frisbii customer record without charging payment methods.',
  requireAuth: true,
  props: {
    handle: Property.ShortText({ displayName: 'Customer Handle', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return frisbiiRequest(frisbiiAuth(context.auth), '/customer', 'POST', {
      handle: props.handle,
      email: props.email,
      first_name: props.firstName,
      last_name: props.lastName,
      company: props.company,
      metadata: props.metadata,
    })
  },
})

const updateCustomer = createAction({
  name: 'update_customer',
  displayName: 'Update Customer',
  description: 'Update selected Frisbii customer fields by handle.',
  requireAuth: true,
  props: {
    customerHandle: Property.ShortText({ displayName: 'Customer Handle', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const { customerHandle, firstName, lastName, ...rest } = context.propsValue as Record<string, unknown> & { customerHandle: string }
    return frisbiiRequest(frisbiiAuth(context.auth), `/customer/${encodeURIComponent(customerHandle)}`, 'PATCH', {
      ...rest,
      first_name: firstName,
      last_name: lastName,
    })
  },
})

const listSubscriptions = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Frisbii subscriptions with customer, plan, and state filters.',
  requireAuth: true,
  props: {
    customer: Property.ShortText({ displayName: 'Customer Handle', required: false }),
    plan: Property.ShortText({ displayName: 'Plan Handle', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'customer', props.customer)
    add(params, 'plan', props.plan)
    add(params, 'state', props.state)
    add(params, 'size', Math.min(Math.max(Math.floor(Number(props.size ?? 20)), 1), 100))
    add(params, 'page', props.page ?? 1)
    return frisbiiRequest(frisbiiAuth(context.auth), `/subscription${query(params)}`)
  },
})

const getSubscription = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a Frisbii subscription by handle.',
  requireAuth: true,
  props: { subscriptionHandle: Property.ShortText({ displayName: 'Subscription Handle', required: true }) },
  async run(context) {
    const { subscriptionHandle } = context.propsValue as { subscriptionHandle: string }
    return frisbiiRequest(frisbiiAuth(context.auth), `/subscription/${encodeURIComponent(subscriptionHandle)}`)
  },
})

const cancelSubscription = createAction({
  name: 'cancel_subscription',
  displayName: 'Cancel Subscription',
  description: 'Cancel a Frisbii subscription by handle with optional expiry settings.',
  requireAuth: true,
  props: {
    subscriptionHandle: Property.ShortText({ displayName: 'Subscription Handle', required: true }),
    expireAt: Property.ShortText({ displayName: 'Expire At', description: 'Optional date/time accepted by Frisbii.', required: false }),
    noticePeriods: Property.Number({ displayName: 'Notice Periods', required: false }),
  },
  async run(context) {
    const { subscriptionHandle, expireAt, noticePeriods } = context.propsValue as { subscriptionHandle: string; expireAt?: string; noticePeriods?: number }
    return frisbiiRequest(frisbiiAuth(context.auth), `/subscription/${encodeURIComponent(subscriptionHandle)}/cancel`, 'POST', {
      expire_at: expireAt,
      notice_periods: noticePeriods,
    })
  },
})

const listInvoices = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Frisbii invoices with narrow customer, subscription, status, and due filters.',
  requireAuth: true,
  props: {
    customer: Property.ShortText({ displayName: 'Customer Handle', required: false }),
    subscription: Property.ShortText({ displayName: 'Subscription Handle', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    due: Property.ShortText({ displayName: 'Due Date Filter', required: false }),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'customer', props.customer)
    add(params, 'subscription', props.subscription)
    add(params, 'state', props.state)
    add(params, 'due', props.due)
    add(params, 'size', Math.min(Math.max(Math.floor(Number(props.size ?? 20)), 1), 100))
    add(params, 'page', props.page ?? 1)
    return frisbiiRequest(frisbiiAuth(context.auth), `/invoice${query(params)}`)
  },
})

const createCustomerInvoice = createAction({
  name: 'create_customer_invoice',
  displayName: 'Create Customer Invoice',
  description: 'Create a Frisbii customer invoice with explicit order lines and optional settlement settings.',
  requireAuth: true,
  props: {
    customerHandle: Property.ShortText({ displayName: 'Customer Handle', required: true }),
    handle: Property.ShortText({ displayName: 'Invoice Handle', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    orderLines: Property.Json({ displayName: 'Order Lines', description: 'Array of Frisbii order line objects.', required: true }),
    settle: Property.Json({ displayName: 'Settle', description: 'Optional Frisbii settle object.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return frisbiiRequest(frisbiiAuth(context.auth), `/customer/${encodeURIComponent(String(props.customerHandle))}/invoice`, 'POST', {
      handle: props.handle,
      currency: props.currency,
      order_lines: props.orderLines,
      settle: props.settle,
      metadata: props.metadata,
    })
  },
})

const createChargeSession = createAction({
  name: 'create_charge_session',
  displayName: 'Create Charge Session',
  description: 'Create a Frisbii checkout charge session for an invoice or explicit order.',
  requireAuth: true,
  props: {
    customerHandle: Property.ShortText({ displayName: 'Customer Handle', required: false }),
    invoice: Property.ShortText({ displayName: 'Invoice Handle', required: false }),
    order: Property.Json({ displayName: 'Order', description: 'Required when invoice is omitted.', required: false }),
    settle: Property.Checkbox({ displayName: 'Settle Immediately', required: false, defaultValue: false }),
    acceptUrl: Property.ShortText({ displayName: 'Accept URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return frisbiiRequest(frisbiiAuth(context.auth), '/charge/session', 'POST', {
      customer: props.customerHandle,
      invoice: props.invoice,
      order: props.order,
      settle: props.settle,
      accept_url: props.acceptUrl,
      cancel_url: props.cancelUrl,
    })
  },
})

const invoiceCreated = createTrigger({
  name: 'invoice_created',
  displayName: 'Invoice Created',
  description: 'Poll Frisbii invoices after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { customer: Property.ShortText({ displayName: 'Customer Handle', required: false }) },
  sampleData: { handle: 'inv-123', state: 'pending' },
  async onEnable(context) {
    await context.store.put('enabledAt', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('enabledAt')
  },
  async run(context) {
    const { customer } = context.propsValue as { customer?: string }
    const params = new URLSearchParams({ page: '1', size: '50' })
    add(params, 'customer', customer)
    const data = await frisbiiRequest(frisbiiAuth(context.auth), `/invoice${query(params)}`) as { content?: unknown[] }
    return Array.isArray(data.content) ? data.content : []
  },
})

export const frisbii = createPiece({
  displayName: 'Frisbii Billing & Pay',
  description: 'Billwerk+ Frisbii subscription billing, invoices, checkout charge sessions, and customer lifecycle.',
  logoUrl: 'https://weavz.io/integrations/frisbii.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Frisbii Private API Key',
    description: 'Private server-side API key used as the HTTP Basic username with an empty password.',
    required: true,
    props: {
      privateKey: PieceAuth.SecretText({ displayName: 'Private API Key', required: true }),
    },
  }),
  actions: [getCustomer, createCustomer, updateCustomer, listSubscriptions, getSubscription, cancelSubscription, listInvoices, createCustomerInvoice, createChargeSession],
  triggers: [invoiceCreated],
})
