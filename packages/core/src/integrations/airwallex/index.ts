import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AirwallexAuth = {
  clientId: string
  apiKey: string
  environment?: string
  loginAsAccountId?: string
  apiVersion?: string
}

type AirwallexToken = {
  token: string
  expiresAtMs: number
}

type AirwallexRequestOptions = {
  method?: string
  query?: Record<string, unknown>
  body?: unknown
  onBehalfOf?: string
  auth2faToken?: string
  scaSessionCode?: string
}

const tokenCache = new Map<string, AirwallexToken>()

function getBaseUrl(environment?: string): string {
  return environment === 'production'
    ? 'https://api.airwallex.com'
    : 'https://api-demo.airwallex.com'
}

function tokenCacheKey(auth: AirwallexAuth): string {
  return [
    auth.environment === 'production' ? 'production' : 'demo',
    auth.clientId,
    auth.apiKey,
    auth.loginAsAccountId ?? '',
  ].join(':')
}

function normalizePath(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    throw new Error('Airwallex API path must be relative, for example /api/v1/balances/current')
  }
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (!normalized.startsWith('/api/v1/')) {
    throw new Error('Airwallex API path must start with /api/v1/')
  }
  return normalized
}

function appendQuery(url: URL, query?: Record<string, unknown>): void {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') {
          url.searchParams.append(key, String(item))
        }
      }
      continue
    }
    url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
}

async function parseAirwallexResponse(response: Response, label: string): Promise<unknown> {
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`${label} (${response.status}): ${text}`)
  }
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function getAccessToken(auth: AirwallexAuth): Promise<string> {
  const key = tokenCacheKey(auth)
  const cached = tokenCache.get(key)
  if (cached && cached.expiresAtMs - Date.now() > 60_000) {
    return cached.token
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-client-id': auth.clientId,
    'x-api-key': auth.apiKey,
  }
  if (auth.loginAsAccountId) {
    headers['x-login-as'] = auth.loginAsAccountId
  }

  const response = await fetch(`${getBaseUrl(auth.environment)}/api/v1/authentication/login`, {
    method: 'POST',
    headers,
    body: '',
  })
  const data = await parseAirwallexResponse(response, 'Airwallex authentication error') as {
    token?: string
    access_token?: string
    expires_at?: string
  }
  const token = data.token ?? data.access_token
  if (!token) {
    throw new Error('Airwallex authentication response did not include an access token')
  }

  const parsedExpiry = data.expires_at ? Date.parse(data.expires_at) : Number.NaN
  tokenCache.set(key, {
    token,
    expiresAtMs: Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 25 * 60_000,
  })
  return token
}

async function airwallexRequest(auth: AirwallexAuth, path: string, options: AirwallexRequestOptions = {}) {
  const token = await getAccessToken(auth)
  const url = new URL(`${getBaseUrl(auth.environment)}${normalizePath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  }
  if (auth.apiVersion) headers['x-api-version'] = auth.apiVersion
  if (options.onBehalfOf) headers['x-on-behalf-of'] = options.onBehalfOf
  if (options.auth2faToken) headers['x-auth-2fa-token'] = options.auth2faToken
  if (options.scaSessionCode) headers['x-sca-session-code'] = options.scaSessionCode

  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  return parseAirwallexResponse(response, 'Airwallex API error')
}

function getAuth(context: { auth: unknown }): AirwallexAuth {
  return context.auth as unknown as AirwallexAuth
}

type AirwallexContextProps = {
  on_behalf_of?: string
  auth_2fa_token?: string
  sca_session_code?: string
}

function commonHeaderProps() {
  return {
    on_behalf_of: Property.ShortText({
      displayName: 'On Behalf Of',
      description: 'Connected account open ID for platform requests, for example acct_xxxxxx',
      required: false,
    }),
    auth_2fa_token: Property.ShortText({
      displayName: 'Auth 2FA Token',
      description: 'x-auth-2fa-token value when Airwallex requires second-factor authorization',
      required: false,
    }),
    sca_session_code: Property.ShortText({
      displayName: 'SCA Session Code',
      description: 'x-sca-session-code value from Airwallex SCA Verify when applicable',
      required: false,
    }),
  }
}

function requestContextOptions(props: AirwallexContextProps): Pick<AirwallexRequestOptions, 'onBehalfOf' | 'auth2faToken' | 'scaSessionCode'> {
  return {
    onBehalfOf: props.on_behalf_of,
    auth2faToken: props.auth_2fa_token,
    scaSessionCode: props.sca_session_code,
  }
}

function requireFundsMovementConfirmation(value: unknown) {
  if (value !== true) throw new Error('Airwallex funds movement or mutating API requests require confirmFundsMovement=true.')
}

function confirmFundsMovementProp() {
  return Property.Checkbox({
    displayName: 'Confirm Funds Movement',
    description: 'Required for transfers, conversions, and mutating custom Airwallex API requests.',
    required: true,
    defaultValue: false,
  })
}

function paginationProps() {
  return {
    page_num: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  }
}

function createAirwallexListAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: Record<string, any>
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      ...(config.props ?? {}),
      ...commonHeaderProps(),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown> & AirwallexContextProps
      const { on_behalf_of: _onBehalfOf, auth_2fa_token: _auth2faToken, sca_session_code: _scaSessionCode, ...query } = props
      return airwallexRequest(getAuth(context), config.path, {
        query,
        ...requestContextOptions(props),
      })
    },
  })
}

function createAirwallexGetAction(config: {
  name: string
  displayName: string
  description: string
  idProp: string
  idDisplayName: string
  path: (id: string) => string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idDisplayName, required: true }),
      ...commonHeaderProps(),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown> & AirwallexContextProps
      const id = props[config.idProp]
      if (typeof id !== 'string' || !id) throw new Error(`${config.idDisplayName} is required`)
      return airwallexRequest(getAuth(context), config.path(id), {
        ...requestContextOptions(props),
      })
    },
  })
}

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Retrieve details for the authenticated Airwallex account',
  requireAuth: true,
  props: {},
  async run(context) {
    return airwallexRequest(getAuth(context), '/api/v1/account')
  },
})

const listConnectedAccountsAction = createAction({
  name: 'list_connected_accounts',
  displayName: 'List Connected Accounts',
  description: 'List connected accounts available to a platform account',
  requireAuth: true,
  props: {
    page_num: Property.Number({ displayName: 'Page Number', description: 'Page number starting from 0', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { page_num, page_size } = context.propsValue as unknown as { page_num?: number; page_size?: number }
    return airwallexRequest(getAuth(context), '/api/v1/accounts', {
      query: { page_num, page_size },
    })
  },
})

const listGlobalAccountsAction = createAirwallexListAction({
  name: 'list_global_accounts',
  displayName: 'List Global Accounts',
  description: 'List Airwallex global accounts for receiving funds',
  path: '/api/v1/global_accounts',
  props: {
    country_code: Property.ShortText({ displayName: 'Country Code', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    nick_name: Property.ShortText({ displayName: 'Nickname', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...paginationProps(),
  },
})

const getGlobalAccountAction = createAirwallexGetAction({
  name: 'get_global_account',
  displayName: 'Get Global Account',
  description: 'Retrieve a global account by ID',
  idProp: 'global_account_id',
  idDisplayName: 'Global Account ID',
  path: (id) => `/api/v1/global_accounts/${encodeURIComponent(id)}`,
})

const listDepositsAction = createAirwallexListAction({
  name: 'list_deposits',
  displayName: 'List Deposits',
  description: 'List deposits received into Airwallex accounts',
  path: '/api/v1/deposits',
  props: {
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    ...paginationProps(),
  },
})

const listPaymentIntentsAction = createAirwallexListAction({
  name: 'list_payment_intents',
  displayName: 'List Payment Intents',
  description: 'List payment intents for receivables and payment acceptance workflows',
  path: '/api/v1/pa/payment_intents',
  props: {
    connected_account_id: Property.ShortText({ displayName: 'Connected Account ID', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    merchant_order_id: Property.ShortText({ displayName: 'Merchant Order ID', required: false }),
    payment_consent_id: Property.ShortText({ displayName: 'Payment Consent ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...paginationProps(),
  },
})

const getPaymentIntentAction = createAirwallexGetAction({
  name: 'get_payment_intent',
  displayName: 'Get Payment Intent',
  description: 'Retrieve a payment intent by ID',
  idProp: 'payment_intent_id',
  idDisplayName: 'Payment Intent ID',
  path: (id) => `/api/v1/pa/payment_intents/${encodeURIComponent(id)}`,
})

const listPaymentLinksAction = createAirwallexListAction({
  name: 'list_payment_links',
  displayName: 'List Payment Links',
  description: 'List payment links for receivables workflows',
  path: '/api/v1/pa/payment_links',
  props: {
    active: Property.StaticDropdown({
      displayName: 'Active',
      required: false,
      options: { options: [
        { label: 'True', value: true },
        { label: 'False', value: false },
      ] },
    }),
    reusable: Property.StaticDropdown({
      displayName: 'Reusable',
      required: false,
      options: { options: [
        { label: 'True', value: true },
        { label: 'False', value: false },
      ] },
    }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    ...paginationProps(),
  },
})

const getPaymentLinkAction = createAirwallexGetAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Retrieve a payment link by ID',
  idProp: 'payment_link_id',
  idDisplayName: 'Payment Link ID',
  path: (id) => `/api/v1/pa/payment_links/${encodeURIComponent(id)}`,
})

const listChargesAction = createAirwallexListAction({
  name: 'list_charges',
  displayName: 'List Charges',
  description: 'List charges for payment reconciliation',
  path: '/api/v1/charges',
  props: {
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...paginationProps(),
  },
})

const getChargeAction = createAirwallexGetAction({
  name: 'get_charge',
  displayName: 'Get Charge',
  description: 'Retrieve a charge by ID',
  idProp: 'charge_id',
  idDisplayName: 'Charge ID',
  path: (id) => `/api/v1/charges/${encodeURIComponent(id)}`,
})

const listInvoicesAction = createAirwallexListAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Airwallex invoices for receivables review',
  path: '/api/v1/invoices',
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: false }),
    subscription_id: Property.ShortText({ displayName: 'Subscription ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    ...paginationProps(),
  },
})

const getInvoiceAction = createAirwallexGetAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Retrieve an invoice by ID',
  idProp: 'invoice_id',
  idDisplayName: 'Invoice ID',
  path: (id) => `/api/v1/invoices/${encodeURIComponent(id)}`,
})

const listInvoiceItemsByInvoiceAction = createAction({
  name: 'list_invoice_items',
  displayName: 'List Invoice Items',
  description: 'List line items for an invoice',
  requireAuth: true,
  props: {
    invoice_id: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    ...paginationProps(),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      invoice_id: string
      page_num?: number
      page_size?: number
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), `/api/v1/invoices/${encodeURIComponent(props.invoice_id)}/items`, {
      query: { page_num: props.page_num, page_size: props.page_size },
      ...requestContextOptions(props),
    })
  },
})

const listBillsAction = createAirwallexListAction({
  name: 'list_bills',
  displayName: 'List Bills',
  description: 'List Airwallex spend bills for payables review',
  path: '/api/v1/spend/bills',
  props: {
    page: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Bill status, for example AWAITING_PAYMENT, SCHEDULED, or PAID', required: false }),
    sync_status: Property.ShortText({ displayName: 'Sync Status', required: false }),
    legal_entity_id: Property.ShortText({ displayName: 'Legal Entity ID', required: false }),
    purchase_order_id: Property.ShortText({ displayName: 'Purchase Order ID', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    from_updated_at: Property.DateTime({ displayName: 'From Updated At', required: false }),
    to_updated_at: Property.DateTime({ displayName: 'To Updated At', required: false }),
  },
})

const getBillAction = createAirwallexGetAction({
  name: 'get_bill',
  displayName: 'Get Bill',
  description: 'Retrieve a spend bill by ID',
  idProp: 'bill_id',
  idDisplayName: 'Bill ID',
  path: (id) => `/api/v1/spend/bills/${encodeURIComponent(id)}`,
})

const listExpensesAction = createAirwallexListAction({
  name: 'list_expenses',
  displayName: 'List Expenses',
  description: 'List Airwallex spend expenses',
  path: '/api/v1/spend/expenses',
  props: {
    page: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    status: Property.Json({ displayName: 'Statuses', description: 'Optional array of expense statuses', required: false }),
    sync_status: Property.Json({ displayName: 'Sync Statuses', description: 'Optional array of sync statuses', required: false }),
    legal_entity_id: Property.ShortText({ displayName: 'Legal Entity ID', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
  },
})

const getExpenseAction = createAirwallexGetAction({
  name: 'get_expense',
  displayName: 'Get Expense',
  description: 'Retrieve a spend expense by ID',
  idProp: 'expense_id',
  idDisplayName: 'Expense ID',
  path: (id) => `/api/v1/spend/expenses/${encodeURIComponent(id)}`,
})

const listReimbursementReportsAction = createAirwallexListAction({
  name: 'list_reimbursement_reports',
  displayName: 'List Reimbursement Reports',
  description: 'List reimbursement reports for upcoming payables review',
  path: '/api/v1/spend/reimbursement_reports',
  props: {
    page: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    status: Property.Json({ displayName: 'Statuses', description: 'Optional array of reimbursement report statuses', required: false }),
    sync_status: Property.Json({ displayName: 'Sync Statuses', description: 'Optional array of sync statuses', required: false }),
    legal_entity_id: Property.ShortText({ displayName: 'Legal Entity ID', required: false }),
    approver: Property.ShortText({ displayName: 'Approver', required: false }),
    from_updated_at: Property.DateTime({ displayName: 'From Updated At', required: false }),
    to_updated_at: Property.DateTime({ displayName: 'To Updated At', required: false }),
  },
})

const getReimbursementReportAction = createAirwallexGetAction({
  name: 'get_reimbursement_report',
  displayName: 'Get Reimbursement Report',
  description: 'Retrieve a reimbursement report by ID',
  idProp: 'reimbursement_report_id',
  idDisplayName: 'Reimbursement Report ID',
  path: (id) => `/api/v1/spend/reimbursement_reports/${encodeURIComponent(id)}`,
})

const listCardholdersAction = createAirwallexListAction({
  name: 'list_cardholders',
  displayName: 'List Cardholders',
  description: 'List Airwallex issuing cardholders',
  path: '/api/v1/issuing/cardholders',
  props: {
    cardholder_status: Property.ShortText({ displayName: 'Cardholder Status', description: 'For example PENDING, READY, DISABLED, or INCOMPLETE', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    ...paginationProps(),
  },
})

const getCardholderAction = createAirwallexGetAction({
  name: 'get_cardholder',
  displayName: 'Get Cardholder',
  description: 'Retrieve a cardholder by ID',
  idProp: 'cardholder_id',
  idDisplayName: 'Cardholder ID',
  path: (id) => `/api/v1/issuing/cardholders/${encodeURIComponent(id)}`,
})

const listCardsAction = createAirwallexListAction({
  name: 'list_cards',
  displayName: 'List Cards',
  description: 'List Airwallex issuing cards without exposing card PAN details',
  path: '/api/v1/issuing/cards',
  props: {
    card_status: Property.ShortText({ displayName: 'Card Status', description: 'For example ACTIVE, INACTIVE, LOST, STOLEN, CLOSED, or BLOCKED', required: false }),
    cardholder_id: Property.ShortText({ displayName: 'Cardholder ID', required: false }),
    nick_name: Property.ShortText({ displayName: 'Nickname', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    from_updated_at: Property.DateTime({ displayName: 'From Updated At', required: false }),
    to_updated_at: Property.DateTime({ displayName: 'To Updated At', required: false }),
    ...paginationProps(),
  },
})

const getCardAction = createAirwallexGetAction({
  name: 'get_card',
  displayName: 'Get Card',
  description: 'Retrieve card metadata by ID without calling the sensitive card-details endpoint',
  idProp: 'card_id',
  idDisplayName: 'Card ID',
  path: (id) => `/api/v1/issuing/cards/${encodeURIComponent(id)}`,
})

const listCardTransactionsAction = createAirwallexListAction({
  name: 'list_card_transactions',
  displayName: 'List Card Transactions',
  description: 'List issuing card transactions for spend reconciliation',
  path: '/api/v1/issuing/card_transactions',
  props: {
    billing_currency: Property.ShortText({ displayName: 'Billing Currency', required: false }),
    card_id: Property.ShortText({ displayName: 'Card ID', required: false }),
    lifecycle_id: Property.ShortText({ displayName: 'Lifecycle ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'For example AUTHORIZED, CLEARED, DECLINED, EXPIRED, or REVERSED', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    page: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
})

const getCardTransactionAction = createAirwallexGetAction({
  name: 'get_card_transaction',
  displayName: 'Get Card Transaction',
  description: 'Retrieve a card transaction by ID',
  idProp: 'card_transaction_id',
  idDisplayName: 'Card Transaction ID',
  path: (id) => `/api/v1/issuing/card_transactions/${encodeURIComponent(id)}`,
})

const getCurrentBalancesAction = createAction({
  name: 'get_current_balances',
  displayName: 'Get Current Balances',
  description: 'Get available and pending balances by currency',
  requireAuth: true,
  props: commonHeaderProps(),
  async run(context) {
    const props = context.propsValue as unknown as AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/balances/current', {
      ...requestContextOptions(props),
    })
  },
})

const getBalanceHistoryAction = createAction({
  name: 'get_balance_history',
  displayName: 'Get Balance History',
  description: 'Get balance history records for reconciliation and cashflow review',
  requireAuth: true,
  props: {
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code', required: false }),
    account_type: Property.ShortText({ displayName: 'Account Type', description: 'Optional account type filter, for example cash', required: false }),
    from_post_at: Property.DateTime({ displayName: 'From Posted At', description: 'Start posted_at timestamp, inclusive', required: false }),
    to_post_at: Property.DateTime({ displayName: 'To Posted At', description: 'End posted_at timestamp, exclusive', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', description: 'Client request_id for the transaction', required: false }),
    page_num: Property.Number({ displayName: 'Page Number', description: 'Page number starting from 0', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page, max 2000', required: false, defaultValue: 100 }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      currency?: string
      account_type?: string
      from_post_at?: string
      to_post_at?: string
      request_id?: string
      page_num?: number
      page_size?: number
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/balances/history', {
      query: {
        currency: props.currency,
        account_type: props.account_type,
        from_post_at: props.from_post_at,
        to_post_at: props.to_post_at,
        request_id: props.request_id,
        page_num: props.page_num,
        page_size: props.page_size,
      },
      ...requestContextOptions(props),
    })
  },
})

const listFinancialTransactionsAction = createAction({
  name: 'list_financial_transactions',
  displayName: 'List Financial Transactions',
  description: 'List financial transactions by date, source, batch, or status',
  requireAuth: true,
  props: {
    batch_id: Property.ShortText({ displayName: 'Batch ID', required: false }),
    source_id: Property.ShortText({ displayName: 'Source ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Pending', value: 'PENDING' },
        { label: 'Settled', value: 'SETTLED' },
      ] },
    }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', description: 'Start created_at timestamp, inclusive', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', description: 'End created_at timestamp, inclusive', required: false }),
    page_num: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page, max 1000', required: false, defaultValue: 100 }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      batch_id?: string
      source_id?: string
      status?: string
      from_created_at?: string
      to_created_at?: string
      page_num?: number
      page_size?: number
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/financial_transactions', {
      query: {
        batch_id: props.batch_id,
        source_id: props.source_id,
        status: props.status,
        from_created_at: props.from_created_at,
        to_created_at: props.to_created_at,
        page_num: props.page_num,
        page_size: props.page_size,
      },
      ...requestContextOptions(props),
    })
  },
})

const getFinancialTransactionAction = createAction({
  name: 'get_financial_transaction',
  displayName: 'Get Financial Transaction',
  description: 'Retrieve one financial transaction by ID',
  requireAuth: true,
  props: {
    financial_transaction_id: Property.ShortText({ displayName: 'Financial Transaction ID', required: true }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      financial_transaction_id: string
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), `/api/v1/financial_transactions/${encodeURIComponent(props.financial_transaction_id)}`, {
      ...requestContextOptions(props),
    })
  },
})

const listBeneficiariesAction = createAction({
  name: 'list_beneficiaries',
  displayName: 'List Beneficiaries',
  description: 'List saved beneficiaries for payouts',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', description: 'Personal beneficiary name filter', required: false }),
    company_name: Property.ShortText({ displayName: 'Company Name', description: 'Company beneficiary name filter', required: false }),
    nick_name: Property.ShortText({ displayName: 'Nickname', required: false }),
    bank_account_number: Property.ShortText({ displayName: 'Bank Account Number', required: false }),
    entity_type: Property.StaticDropdown({
      displayName: 'Entity Type',
      required: false,
      options: { options: [
        { label: 'Company', value: 'COMPANY' },
        { label: 'Personal', value: 'PERSONAL' },
      ] },
    }),
    from_date: Property.DateTime({ displayName: 'From Date', required: false }),
    to_date: Property.DateTime({ displayName: 'To Date', required: false }),
    page_num: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    on_behalf_of: Property.ShortText({ displayName: 'On Behalf Of', description: 'Connected account open ID for platform requests', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name?: string
      company_name?: string
      nick_name?: string
      bank_account_number?: string
      entity_type?: string
      from_date?: string
      to_date?: string
      page_num?: number
      page_size?: number
      on_behalf_of?: string
    }
    return airwallexRequest(getAuth(context), '/api/v1/beneficiaries', {
      query: {
        name: props.name,
        company_name: props.company_name,
        nick_name: props.nick_name,
        bank_account_number: props.bank_account_number,
        entity_type: props.entity_type,
        from_date: props.from_date,
        to_date: props.to_date,
        page_num: props.page_num,
        page_size: props.page_size,
      },
      onBehalfOf: props.on_behalf_of,
    })
  },
})

const getBeneficiaryAction = createAction({
  name: 'get_beneficiary',
  displayName: 'Get Beneficiary',
  description: 'Retrieve a saved beneficiary by ID',
  requireAuth: true,
  props: {
    beneficiary_id: Property.ShortText({ displayName: 'Beneficiary ID', required: true }),
    on_behalf_of: Property.ShortText({ displayName: 'On Behalf Of', description: 'Connected account open ID for platform requests', required: false }),
  },
  async run(context) {
    const { beneficiary_id, on_behalf_of } = context.propsValue as unknown as { beneficiary_id: string; on_behalf_of?: string }
    return airwallexRequest(getAuth(context), `/api/v1/beneficiaries/${encodeURIComponent(beneficiary_id)}`, {
      onBehalfOf: on_behalf_of,
    })
  },
})

const createBeneficiaryAction = createAction({
  name: 'create_beneficiary',
  displayName: 'Create Beneficiary',
  description: 'Create a saved payout beneficiary from an Airwallex beneficiary JSON body',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Beneficiary Body', description: 'Request body for POST /api/v1/beneficiaries/create', required: true }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      body: unknown
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/beneficiaries/create', {
      method: 'POST',
      body: props.body,
      ...requestContextOptions(props),
    })
  },
})

const validateBeneficiaryAction = createAction({
  name: 'validate_beneficiary',
  displayName: 'Validate Beneficiary',
  description: 'Validate a beneficiary JSON body before creating or updating it',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Beneficiary Body', description: 'Request body for POST /api/v1/beneficiaries/validate', required: true }),
    on_behalf_of: Property.ShortText({ displayName: 'On Behalf Of', description: 'Connected account open ID for platform requests', required: false }),
  },
  async run(context) {
    const { body, on_behalf_of } = context.propsValue as unknown as { body: unknown; on_behalf_of?: string }
    return airwallexRequest(getAuth(context), '/api/v1/beneficiaries/validate', {
      method: 'POST',
      body,
      onBehalfOf: on_behalf_of,
    })
  },
})

const verifyBeneficiaryAccountAction = createAction({
  name: 'verify_beneficiary_account',
  displayName: 'Verify Beneficiary Account',
  description: 'Verify beneficiary bank account details and retrieve name-matching results where supported',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Verification Body', description: 'Request body for POST /api/v1/beneficiaries/verify_account', required: true }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      body: unknown
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/beneficiaries/verify_account', {
      method: 'POST',
      body: props.body,
      ...requestContextOptions(props),
    })
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List payouts and account transfers by date, status, currency, or request ID',
  requireAuth: true,
  props: {
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code', required: false }),
    destination: Property.ShortText({ displayName: 'Destination', description: 'Airwallex account ID or destination filter', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional Airwallex transfer status filter, for example PROCESSING, SENT, PAID, FAILED, or CANCELLED', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    page_num: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page, max 2000', required: false, defaultValue: 100 }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      currency?: string
      destination?: string
      request_id?: string
      status?: string
      from_created_at?: string
      to_created_at?: string
      page_num?: number
      page_size?: number
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), '/api/v1/transfers', {
      query: {
        currency: props.currency,
        destination: props.destination,
        request_id: props.request_id,
        status: props.status,
        from_created_at: props.from_created_at,
        to_created_at: props.to_created_at,
        page_num: props.page_num,
        page_size: props.page_size,
      },
      ...requestContextOptions(props),
    })
  },
})

const getTransferAction = createAction({
  name: 'get_transfer',
  displayName: 'Get Transfer',
  description: 'Retrieve a transfer by ID',
  requireAuth: true,
  props: {
    transfer_id: Property.ShortText({ displayName: 'Transfer ID', required: true }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      transfer_id: string
    } & AirwallexContextProps
    return airwallexRequest(getAuth(context), `/api/v1/transfers/${encodeURIComponent(props.transfer_id)}`, {
      ...requestContextOptions(props),
    })
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Create a transfer from an Airwallex transfer JSON body; may require SCA and appropriate account permissions',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transfer Body', description: 'Request body for POST /api/v1/transfers/create', required: true }),
    confirmFundsMovement: confirmFundsMovementProp(),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      body: unknown
      confirmFundsMovement?: boolean
    } & AirwallexContextProps
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return airwallexRequest(getAuth(context), '/api/v1/transfers/create', {
      method: 'POST',
      body: props.body,
      ...requestContextOptions(props),
    })
  },
})

const validateTransferAction = createAction({
  name: 'validate_transfer',
  displayName: 'Validate Transfer',
  description: 'Validate a transfer JSON body before creating it',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transfer Body', description: 'Request body for POST /api/v1/transfers/validate', required: true }),
    on_behalf_of: Property.ShortText({ displayName: 'On Behalf Of', description: 'Connected account open ID for platform requests', required: false }),
  },
  async run(context) {
    const { body, on_behalf_of } = context.propsValue as unknown as { body: unknown; on_behalf_of?: string }
    return airwallexRequest(getAuth(context), '/api/v1/transfers/validate', {
      method: 'POST',
      body,
      onBehalfOf: on_behalf_of,
    })
  },
})

const getIndicativeFxQuoteAction = createAction({
  name: 'get_indicative_fx_quote',
  displayName: 'Get Indicative FX Quote',
  description: 'Retrieve an indicative FX quote for a buy/sell currency pair and amount',
  requireAuth: true,
  props: {
    buy_currency: Property.ShortText({ displayName: 'Buy Currency', description: 'ISO 4217 currency code to buy', required: true }),
    sell_currency: Property.ShortText({ displayName: 'Sell Currency', description: 'ISO 4217 currency code to sell', required: true }),
    buy_amount: Property.Number({ displayName: 'Buy Amount', description: 'Amount to buy. Provide either buy amount or sell amount.', required: false }),
    sell_amount: Property.Number({ displayName: 'Sell Amount', description: 'Amount to sell. Provide either buy amount or sell amount.', required: false }),
    settlement_date: Property.ShortText({ displayName: 'Settlement Date', description: 'Optional settlement date in YYYY-MM-DD format', required: false }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      buy_currency: string
      sell_currency: string
      buy_amount?: number
      sell_amount?: number
      settlement_date?: string
    } & AirwallexContextProps
    if (props.buy_amount === undefined && props.sell_amount === undefined) {
      throw new Error('Provide either buy_amount or sell_amount for an Airwallex FX quote.')
    }
    return airwallexRequest(getAuth(context), '/api/v1/rates/quote', {
      query: {
        buy_currency: props.buy_currency,
        sell_currency: props.sell_currency,
        buy_amount: props.buy_amount,
        sell_amount: props.sell_amount,
        settlement_date: props.settlement_date,
      },
      ...requestContextOptions(props),
    })
  },
})

const listConversionsAction = createAirwallexListAction({
  name: 'list_conversions',
  displayName: 'List Conversions',
  description: 'List FX conversions by currency, date, request ID, or status',
  path: '/api/v1/conversions',
  props: {
    buy_currency: Property.ShortText({ displayName: 'Buy Currency', required: false }),
    sell_currency: Property.ShortText({ displayName: 'Sell Currency', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from_created_at: Property.DateTime({ displayName: 'From Created At', required: false }),
    to_created_at: Property.DateTime({ displayName: 'To Created At', required: false }),
    ...paginationProps(),
  },
})

const getConversionAction = createAirwallexGetAction({
  name: 'get_conversion',
  displayName: 'Get Conversion',
  description: 'Retrieve an FX conversion by ID',
  idProp: 'conversion_id',
  idDisplayName: 'Conversion ID',
  path: (id) => `/api/v1/conversions/${encodeURIComponent(id)}`,
})

const createConversionAction = createAction({
  name: 'create_conversion',
  displayName: 'Create Conversion',
  description: 'Create an FX conversion from an Airwallex conversion JSON body; may move funds between currencies',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Conversion Body', description: 'Request body for POST /api/v1/conversions/create', required: true }),
    confirmFundsMovement: confirmFundsMovementProp(),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      body: unknown
      confirmFundsMovement?: boolean
    } & AirwallexContextProps
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return airwallexRequest(getAuth(context), '/api/v1/conversions/create', {
      method: 'POST',
      body: props.body,
      ...requestContextOptions(props),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a read-only custom GET request to the Airwallex API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative path starting with /api/v1/', required: true }),
    query_params: Property.Json({ displayName: 'Query Parameters', description: 'JSON object of query parameters', required: false }),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      method: string
      path: string
      query_params?: Record<string, unknown>
    } & AirwallexContextProps
    if (props.method !== 'GET') throw new Error('Use custom_write_api_call for mutating Airwallex API requests.')
    return airwallexRequest(getAuth(context), props.path, {
      method: 'GET',
      query: props.query_params,
      ...requestContextOptions(props),
    })
  },
})

const customWriteApiCallAction = createAction({
  name: 'custom_write_api_call',
  displayName: 'Custom Write API Call',
  description: 'Make a mutating custom API call to Airwallex; requires explicit confirmation because it can move money or change account state',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative path starting with /api/v1/', required: true }),
    query_params: Property.Json({ displayName: 'Query Parameters', description: 'JSON object of query parameters', required: false }),
    body: Property.Json({ displayName: 'Body', description: 'JSON request body', required: false }),
    confirmFundsMovement: confirmFundsMovementProp(),
    ...commonHeaderProps(),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      method: string
      path: string
      query_params?: Record<string, unknown>
      body?: unknown
      confirmFundsMovement?: boolean
    } & AirwallexContextProps
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    if (props.method === 'GET') throw new Error('Use custom_api_call for read-only Airwallex API requests.')
    return airwallexRequest(getAuth(context), props.path, {
      method: props.method,
      query: props.query_params,
      body: props.body,
      ...requestContextOptions(props),
    })
  },
})

export const airwallex = createPiece({
  displayName: 'Airwallex',
  description: 'Global payments, treasury, payouts, and embedded finance APIs',
  logoUrl: 'https://weavz.io/integrations/airwallex.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.ACCOUNTING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Airwallex API credentials',
    required: true,
    props: {
      clientId: PieceAuth.SecretText({ displayName: 'Client ID', description: 'Your Airwallex API client ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Airwallex API key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'demo',
        options: { options: [
          { label: 'Sandbox / Demo', value: 'demo' },
          { label: 'Production', value: 'production' },
        ] },
      }),
      loginAsAccountId: Property.ShortText({
        displayName: 'Login As Account ID',
        description: 'Optional x-login-as account ID used when obtaining the access token',
        required: false,
      }),
      apiVersion: Property.ShortText({
        displayName: 'API Version',
        description: 'Optional Airwallex x-api-version override. Leave empty to use the account default version.',
        required: false,
      }),
    },
  }),
  actions: [
    getAccountAction,
    listConnectedAccountsAction,
    listGlobalAccountsAction,
    getGlobalAccountAction,
    listDepositsAction,
    getCurrentBalancesAction,
    getBalanceHistoryAction,
    listFinancialTransactionsAction,
    getFinancialTransactionAction,
    listBeneficiariesAction,
    getBeneficiaryAction,
    createBeneficiaryAction,
    validateBeneficiaryAction,
    verifyBeneficiaryAccountAction,
    listTransfersAction,
    getTransferAction,
    createTransferAction,
    validateTransferAction,
    getIndicativeFxQuoteAction,
    listConversionsAction,
    getConversionAction,
    createConversionAction,
    listPaymentIntentsAction,
    getPaymentIntentAction,
    listPaymentLinksAction,
    getPaymentLinkAction,
    listChargesAction,
    getChargeAction,
    listInvoicesAction,
    getInvoiceAction,
    listInvoiceItemsByInvoiceAction,
    listBillsAction,
    getBillAction,
    listExpensesAction,
    getExpenseAction,
    listReimbursementReportsAction,
    getReimbursementReportAction,
    listCardholdersAction,
    getCardholderAction,
    listCardsAction,
    getCardAction,
    listCardTransactionsAction,
    getCardTransactionAction,
    customApiCallAction,
    customWriteApiCallAction,
  ],
  triggers: [],
})
