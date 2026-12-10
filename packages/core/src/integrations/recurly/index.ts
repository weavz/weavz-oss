import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const RECURLY_API_BASE_URL = 'https://v3.recurly.com'
const RECURLY_API_VERSION = 'application/vnd.recurly.v2021-02-25'

function clampLimit(value: unknown): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 20
  return Math.min(Math.max(parsed, 1), 200)
}

function addOptionalParam(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim().length > 0) {
    params.set(key, value.trim())
  }
}

function buildListQuery(props: { limit?: number; cursor?: string; order?: string; sort?: string }): URLSearchParams {
  const params = new URLSearchParams()
  params.set('limit', String(clampLimit(props.limit)))
  addOptionalParam(params, 'cursor', props.cursor)
  addOptionalParam(params, 'order', props.order)
  addOptionalParam(params, 'sort', props.sort)
  return params
}

async function recurlyRequest(apiKey: string, path: string) {
  const response = await fetch(`${RECURLY_API_BASE_URL}${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${apiKey}:`)}`,
      Accept: RECURLY_API_VERSION,
      'Content-Type': 'application/json',
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Recurly API error (${response.status}): ${text}`)
  }
  return data
}

const orderDropdown = Property.StaticDropdown({
  displayName: 'Order',
  required: false,
  defaultValue: 'desc',
  options: {
    options: [
      { label: 'Descending', value: 'desc' },
      { label: 'Ascending', value: 'asc' },
    ],
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Recurly accounts with cursor pagination.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Closed', value: 'closed' },
        ],
      },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from the previous Recurly page.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-200 results.', required: false, defaultValue: 20 }),
    order: orderDropdown,
  },
  async run(context) {
    const { limit, order, state, cursor } = context.propsValue as unknown as {
      limit?: number
      order?: string
      state?: string
      cursor?: string
    }
    const params = buildListQuery({ limit, cursor, order, sort: 'updated_at' })
    addOptionalParam(params, 'state', state)
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/accounts?${params}`)
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get one Recurly account by UUID or code-prefixed ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Use the account UUID or code-<account_code>.', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as unknown as { accountId: string }
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/accounts/${encodeURIComponent(accountId)}`)
  },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Recurly subscriptions by state with cursor pagination.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Canceled', value: 'canceled' },
          { label: 'Expired', value: 'expired' },
          { label: 'Future', value: 'future' },
          { label: 'In Trial', value: 'in_trial' },
          { label: 'Live', value: 'live' },
          { label: 'Past Due', value: 'past_due' },
          { label: 'Paused', value: 'paused' },
        ],
      },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from the previous Recurly page.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-200 results.', required: false, defaultValue: 20 }),
    order: orderDropdown,
  },
  async run(context) {
    const { limit, state, cursor, order } = context.propsValue as unknown as {
      limit?: number
      state?: string
      cursor?: string
      order?: string
    }
    const params = buildListQuery({ limit, cursor, order, sort: 'updated_at' })
    addOptionalParam(params, 'state', state)
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/subscriptions?${params}`)
  },
})

const getSubscriptionAction = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a Recurly subscription by UUID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', description: 'Subscription UUID.', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as unknown as { subscriptionId: string }
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/subscriptions/${encodeURIComponent(subscriptionId)}`)
  },
})

const listInvoicesAction = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Recurly invoices for billing reconciliation.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Pending', value: 'pending' },
          { label: 'Processing', value: 'processing' },
          { label: 'Past Due', value: 'past_due' },
          { label: 'Paid', value: 'paid' },
          { label: 'Failed', value: 'failed' },
          { label: 'Voided', value: 'voided' },
        ],
      },
    }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'Charge', value: 'charge' },
          { label: 'Credit', value: 'credit' },
          { label: 'Legacy', value: 'legacy' },
        ],
      },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from the previous Recurly page.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-200 results.', required: false, defaultValue: 20 }),
    order: orderDropdown,
  },
  async run(context) {
    const { limit, state, type, cursor, order } = context.propsValue as unknown as {
      limit?: number
      state?: string
      type?: string
      cursor?: string
      order?: string
    }
    const params = buildListQuery({ limit, cursor, order, sort: 'updated_at' })
    addOptionalParam(params, 'state', state)
    addOptionalParam(params, 'type', type)
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/invoices?${params}`)
  },
})

const getInvoiceAction = createAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get a Recurly invoice by ID.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const { invoiceId } = context.propsValue as unknown as { invoiceId: string }
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/invoices/${encodeURIComponent(invoiceId)}`)
  },
})

const listPlansAction = createAction({
  name: 'list_plans',
  displayName: 'List Plans',
  description: 'List Recurly plans with cursor pagination.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
        ],
      },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from the previous Recurly page.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-200 results.', required: false, defaultValue: 20 }),
    order: orderDropdown,
  },
  async run(context) {
    const { limit, state, cursor, order } = context.propsValue as unknown as {
      limit?: number
      state?: string
      cursor?: string
      order?: string
    }
    const params = buildListQuery({ limit, cursor, order, sort: 'updated_at' })
    addOptionalParam(params, 'state', state)
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/plans?${params}`)
  },
})

const getPlanAction = createAction({
  name: 'get_plan',
  displayName: 'Get Plan',
  description: 'Get a Recurly plan by UUID or code.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', description: 'Plan UUID or code.', required: true }),
  },
  async run(context) {
    const { planId } = context.propsValue as unknown as { planId: string }
    return recurlyRequest(secretTextValue(context.auth, 'Recurly API key'), `/plans/${encodeURIComponent(planId)}`)
  },
})

export const recurly = createPiece({
  displayName: 'Recurly',
  description: 'Subscription management and recurring billing platform.',
  logoUrl: 'https://weavz.io/integrations/recurly.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Recurly private API key.',
    required: true,
  }),
  actions: [
    listAccountsAction,
    getAccountAction,
    listSubscriptionsAction,
    getSubscriptionAction,
    listInvoicesAction,
    getInvoiceAction,
    listPlansAction,
    getPlanAction,
  ],
  triggers: [],
})
