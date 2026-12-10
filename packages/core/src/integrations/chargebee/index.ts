import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type ChargebeeAuth = {
  site: string
  apiKey: string
}

function normalizeSite(site: string): string {
  return site
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\.chargebee\.com\/?$/, '')
    .replace(/\/$/, '')
}

function clampLimit(value: unknown): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 20
  return Math.min(Math.max(parsed, 1), 100)
}

function addOptionalParam(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim().length > 0) {
    params.set(key, value.trim())
  }
}

function buildListQuery(props: { limit?: number; offset?: string }): URLSearchParams {
  const params = new URLSearchParams()
  params.set('limit', String(clampLimit(props.limit)))
  addOptionalParam(params, 'offset', props.offset)
  return params
}

async function chargebeeRequest(auth: ChargebeeAuth, path: string) {
  const site = normalizeSite(auth.site)
  const response = await fetch(`https://${site}.chargebee.com/api/v2${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.apiKey}:`)}`,
      Accept: 'application/json',
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Chargebee API error (${response.status}): ${text}`)
  }
  return data
}

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Chargebee subscriptions with offset pagination and common filters.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'In Trial', value: 'in_trial' },
          { label: 'Future', value: 'future' },
          { label: 'Paused', value: 'paused' },
          { label: 'Non Renewing', value: 'non_renewing' },
          { label: 'Cancelled', value: 'cancelled' },
        ],
      },
    }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    itemPriceId: Property.ShortText({ displayName: 'Item Price ID', required: false }),
    updatedAfter: Property.Number({ displayName: 'Updated After', description: 'Unix timestamp in seconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 20 }),
    offset: Property.ShortText({ displayName: 'Offset', description: 'Use next_offset from the previous response.', required: false }),
  },
  async run(context) {
    const { status, customerId, itemPriceId, updatedAfter, limit, offset } = context.propsValue as unknown as {
      status?: string
      customerId?: string
      itemPriceId?: string
      updatedAfter?: number
      limit?: number
      offset?: string
    }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    const params = buildListQuery({ limit, offset })
    addOptionalParam(params, 'status[is]', status)
    addOptionalParam(params, 'customer_id[is]', customerId)
    addOptionalParam(params, 'item_price_id[is]', itemPriceId)
    if (typeof updatedAfter === 'number' && Number.isFinite(updatedAfter)) {
      params.set('updated_at[after]', String(Math.floor(updatedAfter)))
      params.set('sort_by[asc]', 'updated_at')
    }
    return chargebeeRequest(auth, `/subscriptions?${params}`)
  },
})

const getSubscriptionAction = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a specific Chargebee subscription by ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as unknown as { subscriptionId: string }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    return chargebeeRequest(auth, `/subscriptions/${encodeURIComponent(subscriptionId)}`)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List or find Chargebee customers without creating billing records.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Exact email filter.', required: false }),
    firstNameStartsWith: Property.ShortText({ displayName: 'First Name Starts With', required: false }),
    lastNameStartsWith: Property.ShortText({ displayName: 'Last Name Starts With', required: false }),
    updatedAfter: Property.Number({ displayName: 'Updated After', description: 'Unix timestamp in seconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 20 }),
    offset: Property.ShortText({ displayName: 'Offset', description: 'Use next_offset from the previous response.', required: false }),
  },
  async run(context) {
    const { email, firstNameStartsWith, lastNameStartsWith, updatedAfter, limit, offset } = context.propsValue as unknown as {
      email?: string
      firstNameStartsWith?: string
      lastNameStartsWith?: string
      updatedAfter?: number
      limit?: number
      offset?: string
    }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    const params = buildListQuery({ limit, offset })
    addOptionalParam(params, 'email[is]', email)
    addOptionalParam(params, 'first_name[starts_with]', firstNameStartsWith)
    addOptionalParam(params, 'last_name[starts_with]', lastNameStartsWith)
    if (typeof updatedAfter === 'number' && Number.isFinite(updatedAfter)) {
      params.set('updated_at[after]', String(Math.floor(updatedAfter)))
      params.set('sort_by[asc]', 'updated_at')
    }
    return chargebeeRequest(auth, `/customers?${params}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Chargebee customer by ID.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { customerId } = context.propsValue as unknown as { customerId: string }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    return chargebeeRequest(auth, `/customers/${encodeURIComponent(customerId)}`)
  },
})

const listInvoicesAction = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Chargebee invoices for reconciliation without collecting or refunding payments.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Paid', value: 'paid' },
          { label: 'Posted', value: 'posted' },
          { label: 'Payment Due', value: 'payment_due' },
          { label: 'Not Paid', value: 'not_paid' },
          { label: 'Voided', value: 'voided' },
          { label: 'Pending', value: 'pending' },
        ],
      },
    }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: false }),
    dateAfter: Property.Number({ displayName: 'Invoice Date After', description: 'Unix timestamp in seconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 20 }),
    offset: Property.ShortText({ displayName: 'Offset', description: 'Use next_offset from the previous response.', required: false }),
  },
  async run(context) {
    const { status, customerId, subscriptionId, dateAfter, limit, offset } = context.propsValue as unknown as {
      status?: string
      customerId?: string
      subscriptionId?: string
      dateAfter?: number
      limit?: number
      offset?: string
    }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    const params = buildListQuery({ limit, offset })
    addOptionalParam(params, 'status[is]', status)
    addOptionalParam(params, 'customer_id[is]', customerId)
    addOptionalParam(params, 'subscription_id[is]', subscriptionId)
    if (typeof dateAfter === 'number' && Number.isFinite(dateAfter)) {
      params.set('date[after]', String(Math.floor(dateAfter)))
    }
    return chargebeeRequest(auth, `/invoices?${params}`)
  },
})

const getInvoiceAction = createAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get a Chargebee invoice by ID.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const { invoiceId } = context.propsValue as unknown as { invoiceId: string }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    return chargebeeRequest(auth, `/invoices/${encodeURIComponent(invoiceId)}`)
  },
})

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List Chargebee product catalog items.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'Plan', value: 'plan' },
          { label: 'Addon', value: 'addon' },
          { label: 'Charge', value: 'charge' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 20 }),
    offset: Property.ShortText({ displayName: 'Offset', description: 'Use next_offset from the previous response.', required: false }),
  },
  async run(context) {
    const { type, limit, offset } = context.propsValue as unknown as { type?: string; limit?: number; offset?: string }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    const params = buildListQuery({ limit, offset })
    addOptionalParam(params, 'type[is]', type)
    return chargebeeRequest(auth, `/items?${params}`)
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Chargebee catalog item by ID.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as unknown as { itemId: string }
    const auth = customAuthProps<ChargebeeAuth>(context.auth, 'Chargebee authentication')
    return chargebeeRequest(auth, `/items/${encodeURIComponent(itemId)}`)
  },
})

export const chargebee = createPiece({
  displayName: 'Chargebee',
  description: 'Subscription billing and revenue management platform.',
  logoUrl: 'https://weavz.io/integrations/chargebee.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Chargebee API credentials.',
    required: true,
    props: {
      site: Property.ShortText({
        displayName: 'Site',
        description: 'Your Chargebee site name, for example acme-test. Do not include the API path.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Chargebee API key.', required: true }),
    },
  }),
  actions: [
    listSubscriptionsAction,
    getSubscriptionAction,
    listCustomersAction,
    getCustomerAction,
    listInvoicesAction,
    getInvoiceAction,
    listItemsAction,
    getItemAction,
  ],
  triggers: [],
})
