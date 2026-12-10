import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type KillBillAuth = {
  baseUrl: string
  username: string
  password: string
  apiKey: string
  apiSecret: string
}

function kbAuth(auth: unknown): KillBillAuth {
  const value = customAuthProps<KillBillAuth>(auth, 'Kill Bill authentication')
  if (!value.baseUrl || !value.username || !value.password || !value.apiKey || !value.apiSecret) {
    throw new Error('Kill Bill base URL, username, password, tenant API key, and tenant API secret are required.')
  }
  return value
}

function base(auth: KillBillAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Kill Bill Base URL')
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function kbRequest(authValue: KillBillAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${base(authValue)}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${authValue.username}:${authValue.password}`)}`,
      'X-Killbill-ApiKey': authValue.apiKey,
      'X-Killbill-ApiSecret': authValue.apiSecret,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Killbill-CreatedBy': 'weavz',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Kill Bill API error (${response.status}): ${text}`)
  return data
}

const paginationProps = {
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  limit: Property.Number({ displayName: 'Limit', description: '1-100 records.', required: false, defaultValue: 20 }),
}

const listAccounts = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Kill Bill accounts with bounded pagination.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as { offset?: number; limit?: number }
    const params = new URLSearchParams()
    add(params, 'offset', props.offset ?? 0)
    add(params, 'limit', Math.min(Math.max(Math.floor(props.limit ?? 20), 1), 100))
    return kbRequest(kbAuth(context.auth), `/1.0/kb/accounts${query(params)}`)
  },
})

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a Kill Bill account by account ID.',
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', required: true }) },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: string }
    return kbRequest(kbAuth(context.auth), `/1.0/kb/accounts/${encodeURIComponent(accountId)}`)
  },
})

const createAccount = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a Kill Bill account for a customer.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    externalKey: Property.ShortText({ displayName: 'External Key', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return kbRequest(kbAuth(context.auth), '/1.0/kb/accounts', 'POST', {
      name: props.name,
      externalKey: props.externalKey,
      email: props.email,
      currency: props.currency,
      timeZone: props.timeZone || 'UTC',
    })
  },
})

const updateAccount = createAction({
  name: 'update_account',
  displayName: 'Update Account',
  description: 'Update selected Kill Bill account fields.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
  },
  async run(context) {
    const { accountId, ...body } = context.propsValue as Record<string, unknown> & { accountId: string }
    return kbRequest(kbAuth(context.auth), `/1.0/kb/accounts/${encodeURIComponent(accountId)}`, 'PUT', body)
  },
})

const getSubscription = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a Kill Bill subscription by ID.',
  requireAuth: true,
  props: { subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }) },
  async run(context) {
    const { subscriptionId } = context.propsValue as { subscriptionId: string }
    return kbRequest(kbAuth(context.auth), `/1.0/kb/subscriptions/${encodeURIComponent(subscriptionId)}`)
  },
})

const createSubscription = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a Kill Bill subscription for an account and plan.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    planName: Property.ShortText({ displayName: 'Plan Name', required: true }),
    externalKey: Property.ShortText({ displayName: 'External Key', required: false }),
    productName: Property.ShortText({ displayName: 'Product Name', required: false }),
    billingPeriod: Property.ShortText({ displayName: 'Billing Period', required: false }),
    priceList: Property.ShortText({ displayName: 'Price List', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return kbRequest(kbAuth(context.auth), '/1.0/kb/subscriptions', 'POST', {
      accountId: props.accountId,
      planName: props.planName,
      externalKey: props.externalKey,
      productName: props.productName,
      billingPeriod: props.billingPeriod,
      priceList: props.priceList,
    })
  },
})

const cancelSubscription = createAction({
  name: 'cancel_subscription',
  displayName: 'Cancel Subscription',
  description: 'Cancel a Kill Bill subscription by ID with an optional requested date.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    requestedDate: Property.ShortText({ displayName: 'Requested Date', description: 'Optional YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    const { subscriptionId, requestedDate } = context.propsValue as { subscriptionId: string; requestedDate?: string }
    const params = new URLSearchParams()
    add(params, 'requestedDate', requestedDate)
    return kbRequest(kbAuth(context.auth), `/1.0/kb/subscriptions/${encodeURIComponent(subscriptionId)}${query(params)}`, 'DELETE')
  },
})

const listInvoicesForAccount = createAction({
  name: 'list_account_invoices',
  displayName: 'List Account Invoices',
  description: 'List invoices for a specific Kill Bill account.',
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', required: true }) },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: string }
    return kbRequest(kbAuth(context.auth), `/1.0/kb/accounts/${encodeURIComponent(accountId)}/invoices`)
  },
})

const listPaymentsForAccount = createAction({
  name: 'list_account_payments',
  displayName: 'List Account Payments',
  description: 'List payment attempts and transactions for a specific Kill Bill account.',
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', required: true }) },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: string }
    return kbRequest(kbAuth(context.auth), `/1.0/kb/accounts/${encodeURIComponent(accountId)}/payments`)
  },
})

const triggerInvoiceDryRun = createAction({
  name: 'trigger_invoice_dry_run',
  displayName: 'Trigger Invoice Dry Run',
  description: 'Run a Kill Bill invoice dry run for a precise account without posting an invoice.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    targetDate: Property.ShortText({ displayName: 'Target Date', description: 'YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    const { accountId, targetDate } = context.propsValue as { accountId: string; targetDate?: string }
    return kbRequest(kbAuth(context.auth), '/1.0/kb/invoices/dryRun', 'POST', { accountId, targetDate })
  },
})

const recentInvoices = createTrigger({
  name: 'recent_invoice',
  displayName: 'Recent Invoice',
  description: 'Poll recent Kill Bill invoices after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', description: 'Optional account scope for least-privilege polling.', required: false }) },
  sampleData: { invoiceId: 'invoice-id', status: 'COMMITTED' },
  async onEnable(context) {
    await context.store.put('lastSeenAt', new Date().toISOString().slice(0, 10))
  },
  async onDisable(context) {
    await context.store.delete('lastSeenAt')
  },
  async run(context) {
    const { accountId } = context.propsValue as { accountId?: string }
    if (!accountId) return []
    const data = await kbRequest(kbAuth(context.auth), `/1.0/kb/accounts/${encodeURIComponent(accountId)}/invoices`) as unknown[]
    return Array.isArray(data) ? data : []
  },
})

export const killBill = createPiece({
  displayName: 'Kill Bill',
  description: 'Open-source subscription billing, invoicing, and payments platform.',
  logoUrl: 'https://weavz.io/integrations/kill-bill.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Kill Bill API Credentials',
    description: 'HTTP Basic user credentials plus Kill Bill tenant API key and secret.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'For example https://billing.example.com.', required: true }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'Tenant API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'Tenant API Secret', required: true }),
    },
  }),
  actions: [listAccounts, getAccount, createAccount, updateAccount, getSubscription, createSubscription, cancelSubscription, listInvoicesForAccount, listPaymentsForAccount, triggerInvoiceDryRun],
  triggers: [recentInvoices],
})
