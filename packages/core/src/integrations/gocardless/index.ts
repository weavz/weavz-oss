import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken, secretTextValue } from '../auth-helpers'

type GoCardlessAuth = string | { access_token?: string; secret_text?: string; props?: { accessToken?: string; environment?: 'live' | 'sandbox' } }

const API_VERSION = '2015-07-06'

function getAuth(auth: GoCardlessAuth): { accessToken: string; environment: 'live' | 'sandbox' } {
  if (typeof auth === 'string' || (auth && typeof auth === 'object' && 'secret_text' in auth)) {
    return { accessToken: secretTextValue(auth, 'GoCardless access token'), environment: 'live' }
  }
  if (auth && typeof auth === 'object' && auth.access_token) {
    return { accessToken: oauthAccessToken(auth, 'GoCardless OAuth access token'), environment: 'live' }
  }
  const props = auth?.props ?? {}
  if (!props.accessToken) throw new Error('GoCardless access token is required.')
  return { accessToken: props.accessToken, environment: props.environment === 'sandbox' ? 'sandbox' : 'live' }
}

function baseUrl(environment: 'live' | 'sandbox') {
  return environment === 'sandbox' ? 'https://api-sandbox.gocardless.com' : 'https://api.gocardless.com'
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function goCardlessRequest(authValue: GoCardlessAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const auth = getAuth(authValue)
  const response = await fetch(`${baseUrl(auth.environment)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'GoCardless-Version': API_VERSION,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`GoCardless API error (${response.status}): ${text}`)
  return data
}

const limitProp = Property.Number({ displayName: 'Limit', description: '1-500 records.', required: false, defaultValue: 50 })
const afterProp = Property.ShortText({ displayName: 'After Cursor', description: 'Cursor from response meta.cursors.after.', required: false })

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List GoCardless customers with cursor pagination.',
  requireAuth: true,
  props: { limit: limitProp, after: afterProp, email: Property.ShortText({ displayName: 'Email', required: false }) },
  async run(context) {
    const { limit, after, email } = context.propsValue as { limit?: number; after?: string; email?: string }
    const params = new URLSearchParams()
    addParam(params, 'limit', Math.min(Math.max(Math.floor(limit ?? 50), 1), 500))
    addParam(params, 'after', after)
    addParam(params, 'email', email)
    return goCardlessRequest(context.auth as GoCardlessAuth, `/customers${query(params)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one GoCardless customer by ID.',
  requireAuth: true,
  props: { customerId: Property.ShortText({ displayName: 'Customer ID', required: true }) },
  async run(context) {
    const { customerId } = context.propsValue as { customerId: string }
    return goCardlessRequest(context.auth as GoCardlessAuth, `/customers/${encodeURIComponent(customerId)}`)
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a GoCardless customer record.',
  requireAuth: true,
  props: {
    givenName: Property.ShortText({ displayName: 'Given Name', required: false }),
    familyName: Property.ShortText({ displayName: 'Family Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return goCardlessRequest(context.auth as GoCardlessAuth, '/customers', 'POST', {
      customers: {
        given_name: props.givenName,
        family_name: props.familyName,
        email: props.email,
        company_name: props.companyName,
        metadata: props.metadata,
      },
    })
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List GoCardless payments with optional customer, mandate, status, and date filters.',
  requireAuth: true,
  props: {
    limit: limitProp,
    after: afterProp,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    mandateId: Property.ShortText({ displayName: 'Mandate ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    createdAtGte: Property.ShortText({ displayName: 'Created At GTE', description: 'ISO 8601 timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'limit', Math.min(Math.max(Math.floor(Number(props.limit ?? 50)), 1), 500))
    addParam(params, 'after', props.after)
    addParam(params, 'customer', props.customerId)
    addParam(params, 'mandate', props.mandateId)
    addParam(params, 'status', props.status)
    addParam(params, 'created_at[gte]', props.createdAtGte)
    return goCardlessRequest(context.auth as GoCardlessAuth, `/payments${query(params)}`)
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get one GoCardless payment by ID.',
  requireAuth: true,
  props: { paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    const { paymentId } = context.propsValue as { paymentId: string }
    return goCardlessRequest(context.auth as GoCardlessAuth, `/payments/${encodeURIComponent(paymentId)}`)
  },
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a bank debit payment against an existing mandate.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code.', required: true }),
    mandateId: Property.ShortText({ displayName: 'Mandate ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    chargeDate: Property.ShortText({ displayName: 'Charge Date', description: 'Optional YYYY-MM-DD charge date.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return goCardlessRequest(context.auth as GoCardlessAuth, '/payments', 'POST', {
      payments: {
        amount: Math.floor(Number(props.amount)),
        currency: props.currency,
        links: { mandate: props.mandateId },
        description: props.description,
        reference: props.reference,
        charge_date: props.chargeDate,
        idempotency_key: props.idempotencyKey,
        metadata: props.metadata,
      },
    })
  },
})

const cancelPaymentAction = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel a pending GoCardless payment by ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const { paymentId, metadata } = context.propsValue as { paymentId: string; metadata?: unknown }
    return goCardlessRequest(context.auth as GoCardlessAuth, `/payments/${encodeURIComponent(paymentId)}/actions/cancel`, 'POST', {
      data: { metadata },
    })
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a refund for a GoCardless payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units. Leave empty for full eligible amount.', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const { paymentId, amount, reference, metadata } = context.propsValue as { paymentId: string; amount?: number; reference?: string; metadata?: unknown }
    return goCardlessRequest(context.auth as GoCardlessAuth, '/refunds', 'POST', {
      refunds: {
        links: { payment: paymentId },
        ...(amount ? { amount: Math.floor(amount) } : {}),
        reference,
        metadata,
      },
    })
  },
})

const listMandatesAction = createAction({
  name: 'list_mandates',
  displayName: 'List Mandates',
  description: 'List mandates with optional customer and status filters.',
  requireAuth: true,
  props: {
    limit: limitProp,
    after: afterProp,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'limit', Math.min(Math.max(Math.floor(Number(props.limit ?? 50)), 1), 500))
    addParam(params, 'after', props.after)
    addParam(params, 'customer', props.customerId)
    addParam(params, 'status', props.status)
    return goCardlessRequest(context.auth as GoCardlessAuth, `/mandates${query(params)}`)
  },
})

const newEventTrigger = createTrigger({
  name: 'new_event',
  displayName: 'New Event',
  description: 'Poll GoCardless events after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', description: 'Optional event resource type, for example payments or mandates.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'EV123', resource_type: 'payments', action: 'created', created_at: '2026-06-20T12:00:00.000Z' },
  async onEnable(context) {
    await context.store.put('lastCreatedAt', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastCreatedAt')
  },
  async run(context) {
    const lastCreatedAt = (await context.store.get('lastCreatedAt')) as string | null
    const now = new Date().toISOString()
    const { resourceType, limit } = context.propsValue as { resourceType?: string; limit?: number }
    const params = new URLSearchParams()
    addParam(params, 'created_at[gte]', lastCreatedAt ?? now)
    addParam(params, 'limit', Math.min(Math.max(Math.floor(limit ?? 50), 1), 500))
    addParam(params, 'resource_type', resourceType)
    const data = await goCardlessRequest(context.auth as GoCardlessAuth, `/events${query(params)}`) as { events?: Array<Record<string, unknown>> }
    await context.store.put('lastCreatedAt', now)
    return (data.events ?? []).filter((event) => typeof event.created_at !== 'string' || event.created_at > (lastCreatedAt ?? ''))
  },
})

const goCardlessOAuth = PieceAuth.OAuth2({
  displayName: 'GoCardless OAuth2',
  description: 'Connect a GoCardless account with OAuth for live accounts.',
  authUrl: 'https://connect.gocardless.com/oauth/authorize',
  tokenUrl: 'https://connect.gocardless.com/oauth/access_token',
  scope: ['read_write'],
  required: true,
} as any)
;(goCardlessOAuth as any).authorizationMethod = 'BODY'

const goCardlessAccessToken = PieceAuth.CustomAuth({
  displayName: 'Access Token',
  description: 'Use a live or sandbox GoCardless access token from the dashboard.',
  required: true,
  props: {
    accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: false,
      defaultValue: 'live',
      options: { options: [{ label: 'Live', value: 'live' }, { label: 'Sandbox', value: 'sandbox' }] },
    }),
  },
})

export const gocardless = createPiece({
  displayName: 'GoCardless',
  description: 'Bank debit payments, mandates, refunds, and payment events.',
  logoUrl: 'https://weavz.io/integrations/gocardless.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: [goCardlessOAuth, goCardlessAccessToken],
  actions: [
    listCustomersAction,
    getCustomerAction,
    createCustomerAction,
    listMandatesAction,
    listPaymentsAction,
    getPaymentAction,
    createPaymentAction,
    cancelPaymentAction,
    createRefundAction,
  ],
  triggers: [newEventTrigger],
})
