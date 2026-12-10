import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type LagoAuth = {
  apiKey: string
  baseUrl?: string
}

function lagoAuth(auth: unknown): LagoAuth {
  const value = customAuthPropsWithLegacySecret<LagoAuth>(auth, (apiKey) => ({ apiKey }), 'Lago authentication')
  if (!value.apiKey) throw new Error('Lago API key is required.')
  return value
}

function base(auth: LagoAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Lago API Base URL', 'https://api.getlago.com/api/v1')
}

function clamp(value: unknown, fallback = 20, max = 100): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(Math.max(parsed, 1), max)
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function lagoRequest(authValue: LagoAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${base(authValue)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${authValue.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Lago API error (${response.status}): ${text}`)
  return data
}

const pageProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Page Size', description: '1-100 records.', required: false, defaultValue: 20 }),
}

const listCustomers = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Lago customers with bounded pagination.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    const { page, perPage } = context.propsValue as { page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'page', page ?? 1)
    add(params, 'per_page', clamp(perPage))
    return lagoRequest(lagoAuth(context.auth), `/customers${query(params)}`)
  },
})

const getCustomer = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Lago customer by external customer ID.',
  requireAuth: true,
  props: { externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }) },
  async run(context) {
    const { externalCustomerId } = context.propsValue as { externalCustomerId: string }
    return lagoRequest(lagoAuth(context.auth), `/customers/${encodeURIComponent(externalCustomerId)}`)
  },
})

const upsertCustomer = createAction({
  name: 'upsert_customer',
  displayName: 'Upsert Customer',
  description: 'Create or update a Lago customer by external customer ID.',
  requireAuth: true,
  props: {
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code.', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return lagoRequest(lagoAuth(context.auth), '/customers', 'POST', {
      customer: {
        external_id: props.externalCustomerId,
        name: props.name,
        email: props.email,
        currency: props.currency,
        timezone: props.timezone,
        metadata: props.metadata,
      },
    })
  },
})

const deleteCustomer = createAction({
  name: 'delete_customer',
  displayName: 'Delete Customer',
  description: 'Delete a Lago customer by external customer ID.',
  requireAuth: true,
  props: { externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }) },
  async run(context) {
    const { externalCustomerId } = context.propsValue as { externalCustomerId: string }
    return lagoRequest(lagoAuth(context.auth), `/customers/${encodeURIComponent(externalCustomerId)}`, 'DELETE')
  },
})

const listSubscriptions = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Lago subscriptions with optional external customer filter.',
  requireAuth: true,
  props: {
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { externalCustomerId?: string; status?: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'external_customer_id', props.externalCustomerId)
    add(params, 'status', props.status)
    add(params, 'page', props.page ?? 1)
    add(params, 'per_page', clamp(props.perPage))
    return lagoRequest(lagoAuth(context.auth), `/subscriptions${query(params)}`)
  },
})

const createSubscription = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a Lago subscription for an existing customer and plan.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External Subscription ID', required: true }),
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }),
    planCode: Property.ShortText({ displayName: 'Plan Code', required: true }),
    billingTime: Property.StaticDropdown({
      displayName: 'Billing Time',
      required: false,
      options: { options: [{ label: 'Calendar', value: 'calendar' }, { label: 'Anniversary', value: 'anniversary' }] },
    }),
    subscriptionAt: Property.ShortText({ displayName: 'Subscription At', description: 'Optional ISO timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return lagoRequest(lagoAuth(context.auth), '/subscriptions', 'POST', {
      subscription: {
        external_id: props.externalId,
        external_customer_id: props.externalCustomerId,
        plan_code: props.planCode,
        billing_time: props.billingTime,
        subscription_at: props.subscriptionAt,
      },
    })
  },
})

const terminateSubscription = createAction({
  name: 'terminate_subscription',
  displayName: 'Terminate Subscription',
  description: 'Terminate a Lago subscription by external subscription ID.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External Subscription ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Termination Mode',
      required: false,
      options: { options: [{ label: 'Terminate now', value: 'terminated' }, { label: 'Cancel at period end', value: 'canceled' }] },
    }),
  },
  async run(context) {
    const { externalId, status } = context.propsValue as { externalId: string; status?: string }
    const params = new URLSearchParams()
    add(params, 'status', status)
    return lagoRequest(lagoAuth(context.auth), `/subscriptions/${encodeURIComponent(externalId)}${query(params)}`, 'DELETE')
  },
})

const listInvoices = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Lago invoices for reconciliation without exporting all account history by default.',
  requireAuth: true,
  props: {
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { externalCustomerId?: string; status?: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'external_customer_id', props.externalCustomerId)
    add(params, 'status', props.status)
    add(params, 'page', props.page ?? 1)
    add(params, 'per_page', clamp(props.perPage))
    return lagoRequest(lagoAuth(context.auth), `/invoices${query(params)}`)
  },
})

const ingestUsageEvent = createAction({
  name: 'ingest_usage_event',
  displayName: 'Ingest Usage Event',
  description: 'Send a metering event to Lago with an idempotent transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    externalSubscriptionId: Property.ShortText({ displayName: 'External Subscription ID', required: true }),
    code: Property.ShortText({ displayName: 'Billable Metric Code', required: true }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'ISO timestamp. Defaults to provider receive time when omitted.', required: false }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return lagoRequest(lagoAuth(context.auth), '/events', 'POST', {
      event: {
        transaction_id: props.transactionId,
        external_subscription_id: props.externalSubscriptionId,
        code: props.code,
        timestamp: props.timestamp,
        properties: props.properties,
      },
    })
  },
})

const newInvoice = createTrigger({
  name: 'new_invoice',
  displayName: 'New Invoice',
  description: 'Poll Lago invoices after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { invoice: { lago_id: 'invoice-id', status: 'finalized' } },
  async onEnable(context) {
    await context.store.put('lastSeenAt', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastSeenAt')
  },
  async run(context) {
    const lastSeenAt = (await context.store.get('lastSeenAt')) as string | null
    const now = new Date().toISOString()
    const params = new URLSearchParams({ page: '1', per_page: '50' })
    const data = await lagoRequest(lagoAuth(context.auth), `/invoices${query(params)}`) as { invoices?: Array<Record<string, unknown>> }
    await context.store.put('lastSeenAt', now)
    return (data.invoices ?? []).filter((invoice) => typeof invoice.created_at !== 'string' || invoice.created_at > (lastSeenAt ?? ''))
  },
})

export const lago = createPiece({
  displayName: 'Lago',
  description: 'Open-source metering, billing, invoicing, and subscription lifecycle management.',
  logoUrl: 'https://weavz.io/integrations/lago.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Lago API Key',
    description: 'Use a Lago API key. For self-hosted Lago, set the API base URL.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Defaults to https://api.getlago.com/api/v1.', required: false }),
    },
  }),
  actions: [listCustomers, getCustomer, upsertCustomer, deleteCustomer, listSubscriptions, createSubscription, terminateSubscription, listInvoices, ingestUsageEvent],
  triggers: [newInvoice],
})
