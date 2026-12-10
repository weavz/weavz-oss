import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type MercuryAuth = {
  apiToken: string
  environment?: 'production' | 'sandbox'
}

type RequestOptions = {
  method?: string
  query?: Record<string, unknown>
  body?: unknown
}

const MERCURY_PRODUCTION_URL = 'https://api.mercury.com/api/v1'
const MERCURY_SANDBOX_URL = 'https://api-sandbox.mercury.com/api/v1'

const mercuryAuthMarkdown = `
## Mercury API token

Create an API token in Mercury with the scopes required for the accounts, transactions, recipients, categories, invoices, events, and money movement endpoints you plan to use.

This integration sends the token as \`Authorization: Bearer <token>\`. Mercury OAuth2 access is partner-approved, so this piece intentionally uses API-token auth instead of adding customer-managed OAuth client fields.
`

export const mercuryAuth = PieceAuth.CustomAuth({
  required: true,
  description: mercuryAuthMarkdown,
  props: {
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Mercury API token. It is sent only as Authorization: Bearer <token>.',
      required: true,
    }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: true,
      defaultValue: 'production',
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Sandbox', value: 'sandbox' },
        ],
      },
    }),
  },
  validate: async ({ auth }) => {
    try {
      await mercuryRequest(getAuth(auth), '/accounts', { query: { limit: 1 } })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Mercury token: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): MercuryAuth {
  if (typeof auth === 'string') return { apiToken: auth, environment: 'production' }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: MercuryAuth }).props
    : auth as MercuryAuth | undefined
  if (!value?.apiToken) throw new Error('Mercury API token is required.')
  return {
    apiToken: value.apiToken,
    environment: value.environment === 'sandbox' ? 'sandbox' : 'production',
  }
}

function baseUrl(auth: MercuryAuth): string {
  return auth.environment === 'sandbox' ? MERCURY_SANDBOX_URL : MERCURY_PRODUCTION_URL
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Mercury ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} must be a JSON object.`)
    }
    return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  throw new Error(`${label} must be a JSON object.`)
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
}

function normalizeMercuryPath(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    throw new Error('Mercury API path must be relative, for example /accounts.')
  }
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized.includes('\\') || normalized.includes('?') || normalized.includes('#') || normalized.split('/').includes('..')) {
    throw new Error('Mercury API path must not contain query strings, fragments, backslashes, or dot segments.')
  }
  const allowedPrefixes = [
    '/accounts',
    '/account/',
    '/transactions',
    '/transaction/',
    '/recipients',
    '/recipient/',
    '/categories',
    '/ar/invoices',
    '/events',
    '/transfer',
  ]
  if (!allowedPrefixes.some((prefix) => normalized === prefix || normalized.startsWith(prefix))) {
    throw new Error('Mercury API path is outside the finance resources exposed by this integration.')
  }
  return normalized
}

async function parseMercuryResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Mercury API error (${response.status}): ${text || response.statusText}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function mercuryRequest(auth: MercuryAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${baseUrl(auth)}${normalizeMercuryPath(path)}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiToken}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  return parseMercuryResponse(response)
}

function idProp(displayName: string) {
  return Property.ShortText({ displayName, required: true })
}

function queryProp(description = 'Official Mercury query parameters as a JSON object.'): any {
  return Property.Json({ displayName: 'Query Parameters', description, required: false })
}

function bodyProp(description = 'Official Mercury request body as a JSON object.'): any {
  return Property.Json({ displayName: 'Body', description, required: true })
}

function confirmProp(label = 'Confirm Financial Change', required = true): any {
  return Property.Checkbox({
    displayName: label,
    description: 'Required because this action changes financial data, cancels an object, or initiates a money movement workflow.',
    required,
    defaultValue: false,
  })
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function readAction(config: {
  name: string
  displayName: string
  description: string
  path: (props: Record<string, unknown>) => string
  props?: Record<string, any>
  query?: (props: Record<string, unknown>) => Record<string, unknown> | undefined
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return mercuryRequest(getAuth(context.auth), config.path(props), { query: config.query?.(props) })
    },
  })
}

function writeAction(config: {
  name: string
  displayName: string
  description: string
  method: 'POST' | 'PATCH' | 'DELETE'
  path: (props: Record<string, unknown>) => string
  props: Record<string, any>
  body?: (props: Record<string, unknown>) => unknown
  confirmationLabel?: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props,
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      requireConfirmation(props.confirmFinancialChange, config.confirmationLabel ?? config.displayName)
      return mercuryRequest(getAuth(context.auth), config.path(props), {
        method: config.method,
        body: config.body?.(props),
      })
    },
  })
}

const validateConnectionAction = readAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Mercury API token by listing one account.',
  path: () => '/accounts',
  query: () => ({ limit: 1 }),
})

const listAccountsAction = readAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Mercury accounts with official cursor pagination parameters.',
  path: () => '/accounts',
  props: { query: queryProp('Supports official parameters such as limit, order, start_after, and end_before.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getAccountAction = readAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a Mercury account by ID.',
  path: (props) => `/account/${encodeSegment(props.accountId, 'account ID')}`,
  props: { accountId: idProp('Account ID') },
})

const listAccountTransactionsAction = readAction({
  name: 'list_account_transactions',
  displayName: 'List Account Transactions',
  description: 'List transactions for a Mercury account.',
  path: (props) => `/account/${encodeSegment(props.accountId, 'account ID')}/transactions`,
  props: {
    accountId: idProp('Account ID'),
    query: queryProp('Supports date range, status, search, and cursor parameters from Mercury docs.'),
  },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const listTransactionsAction = readAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Mercury transactions across accounts.',
  path: () => '/transactions',
  props: { query: queryProp('Official Mercury transaction query parameters as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getTransactionAction = readAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get a Mercury transaction by ID.',
  path: (props) => `/transaction/${encodeSegment(props.transactionId, 'transaction ID')}`,
  props: { transactionId: idProp('Transaction ID') },
})

const listRecipientsAction = readAction({
  name: 'list_recipients',
  displayName: 'List Recipients',
  description: 'List Mercury payment recipients.',
  path: () => '/recipients',
  props: { query: queryProp('Supports cursor parameters from Mercury docs.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getRecipientAction = readAction({
  name: 'get_recipient',
  displayName: 'Get Recipient',
  description: 'Get a Mercury recipient by ID.',
  path: (props) => `/recipient/${encodeSegment(props.recipientId, 'recipient ID')}`,
  props: { recipientId: idProp('Recipient ID') },
})

const createRecipientAction = writeAction({
  name: 'create_recipient',
  displayName: 'Create Recipient',
  description: 'Create a Mercury payment recipient using the official recipient request body.',
  method: 'POST',
  path: () => '/recipients',
  props: {
    body: bodyProp('Recipient creation body from Mercury docs.'),
    confirmFinancialChange: confirmProp('Confirm Custom Mutation', false),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateRecipientAction = writeAction({
  name: 'update_recipient',
  displayName: 'Update Recipient',
  description: 'Update a Mercury recipient by ID.',
  method: 'PATCH',
  path: (props) => `/recipient/${encodeSegment(props.recipientId, 'recipient ID')}`,
  props: {
    recipientId: idProp('Recipient ID'),
    body: bodyProp('Recipient update body from Mercury docs.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listCategoriesAction = readAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List Mercury custom expense categories.',
  path: () => '/categories',
  props: { query: queryProp('Supports cursor parameters from Mercury docs.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const createCategoryAction = writeAction({
  name: 'create_category',
  displayName: 'Create Category',
  description: 'Create a Mercury custom expense category.',
  method: 'POST',
  path: () => '/categories',
  props: {
    body: bodyProp('Category creation body from Mercury docs.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateCategoryAction = writeAction({
  name: 'update_category',
  displayName: 'Update Category',
  description: 'Update a Mercury custom expense category.',
  method: 'PATCH',
  path: (props) => `/categories/${encodeSegment(props.categoryId, 'category ID')}`,
  props: {
    categoryId: idProp('Category ID'),
    body: bodyProp('Category update body from Mercury docs.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const deleteCategoryAction = writeAction({
  name: 'delete_category',
  displayName: 'Delete Category',
  description: 'Delete a Mercury custom expense category. This cannot be undone in Mercury.',
  method: 'DELETE',
  path: (props) => `/categories/${encodeSegment(props.categoryId, 'category ID')}`,
  props: {
    categoryId: idProp('Category ID'),
    confirmFinancialChange: confirmProp('Confirm Category Deletion'),
  },
  confirmationLabel: 'Delete Category',
})

const listInvoicesAction = readAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List Mercury Accounts Receivable invoices.',
  path: () => '/ar/invoices',
  props: { query: queryProp('Supports official invoice pagination and filtering parameters as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getInvoiceAction = readAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get a Mercury invoice by ID.',
  path: (props) => `/ar/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`,
  props: { invoiceId: idProp('Invoice ID') },
})

const createInvoiceAction = writeAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a Mercury Accounts Receivable invoice.',
  method: 'POST',
  path: () => '/ar/invoices',
  props: {
    body: bodyProp('Invoice creation body from Mercury docs.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateInvoiceAction = writeAction({
  name: 'update_invoice',
  displayName: 'Update Invoice',
  description: 'Update a Mercury Accounts Receivable invoice.',
  method: 'PATCH',
  path: (props) => `/ar/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`,
  props: {
    invoiceId: idProp('Invoice ID'),
    body: bodyProp('Invoice update body from Mercury docs.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const cancelInvoiceAction = writeAction({
  name: 'cancel_invoice',
  displayName: 'Cancel Invoice',
  description: 'Cancel a Mercury invoice. This cannot be undone in Mercury.',
  method: 'POST',
  path: (props) => `/ar/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}/cancel`,
  props: {
    invoiceId: idProp('Invoice ID'),
    confirmFinancialChange: confirmProp('Confirm Invoice Cancellation'),
  },
  confirmationLabel: 'Cancel Invoice',
})

const listEventsAction = readAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Mercury audit events.',
  path: () => '/events',
  props: { query: queryProp('Official event query parameters as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getEventAction = readAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get a Mercury event by ID.',
  path: (props) => `/events/${encodeSegment(props.eventId, 'event ID')}`,
  props: { eventId: idProp('Event ID') },
})

const requestSendMoneyAction = writeAction({
  name: 'request_send_money',
  displayName: 'Request Send Money',
  description: 'Create a Mercury request to send money that routes through Mercury approval policies.',
  method: 'POST',
  path: (props) => `/account/${encodeSegment(props.accountId, 'account ID')}/request-send-money`,
  props: {
    accountId: idProp('Account ID'),
    idempotencyKey: Property.ShortText({
      displayName: 'Idempotency Key',
      description: 'Unique key for this money movement request.',
      required: true,
    }),
    body: bodyProp('Request-send-money body from Mercury docs. The idempotencyKey field is merged from the dedicated property.'),
    confirmFinancialChange: confirmProp('Confirm Money Movement Request'),
  },
  body: (props) => cleanObject({
    ...parseJsonObject(props.body, 'Body'),
    idempotencyKey: props.idempotencyKey,
  }),
  confirmationLabel: 'Request Send Money',
})

const createInternalTransferAction = writeAction({
  name: 'create_internal_transfer',
  displayName: 'Create Internal Transfer',
  description: 'Create an internal transfer between Mercury accounts.',
  method: 'POST',
  path: () => '/transfer',
  props: {
    idempotencyKey: Property.ShortText({
      displayName: 'Idempotency Key',
      description: 'Unique key for this internal transfer.',
      required: true,
    }),
    body: bodyProp('Internal transfer body from Mercury docs. The idempotencyKey field is merged from the dedicated property.'),
    confirmFinancialChange: confirmProp('Confirm Internal Transfer'),
  },
  body: (props) => cleanObject({
    ...parseJsonObject(props.body, 'Body'),
    idempotencyKey: props.idempotencyKey,
  }),
  confirmationLabel: 'Create Internal Transfer',
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call an official Mercury finance API path exposed by this integration.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Relative path, for example /accounts or /ar/invoices/{invoiceId}. Query strings are not allowed; use Query Parameters.',
      required: true,
    }),
    query: queryProp(),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmFinancialChange: confirmProp(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = String(props.method ?? 'GET').toUpperCase()
    if (method !== 'GET') requireConfirmation(props.confirmFinancialChange, 'Custom Mercury mutation')
    return mercuryRequest(getAuth(context.auth), String(props.path), {
      method,
      query: parseJsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

function eventName(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const body = payload as Record<string, unknown>
  const value = body.event ?? body.event_type ?? body.type ?? body.name
  return typeof value === 'string' ? value : ''
}

function manualWebhookTrigger(name: string, displayName: string, expectedEvents: string[], sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: 'Receive a Mercury webhook event. Configure this trigger URL in Mercury webhook settings; this piece does not create Mercury webhooks automatically.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const body = context.payload.body
      const actual = eventName(body)
      if (expectedEvents.length && actual && !expectedEvents.includes(actual)) return []
      return [body]
    },
  })
}

const webhookEventReceivedTrigger = manualWebhookTrigger(
  'webhook_event_received',
  'Webhook Event Received',
  [],
  { event: 'transaction.created', data: { id: 'txn_123', amount: 1250 } },
)

const transactionCreatedTrigger = manualWebhookTrigger(
  'transaction_created',
  'Transaction Created',
  ['transaction.created'],
  { event: 'transaction.created', data: { id: 'txn_123', status: 'posted' } },
)

const transactionUpdatedTrigger = manualWebhookTrigger(
  'transaction_updated',
  'Transaction Updated',
  ['transaction.updated'],
  { event: 'transaction.updated', data: { id: 'txn_123', status: 'posted' } },
)

const balanceUpdatedTrigger = manualWebhookTrigger(
  'balance_updated',
  'Balance Updated',
  ['balance.updated', 'account.balance.updated'],
  { event: 'balance.updated', data: { accountId: 'acc_123', availableBalance: 50000 } },
)

export const mercury = createPiece({
  displayName: 'Mercury',
  description: 'Banking, payments, cards, invoices, recipients, and event streams for Mercury accounts.',
  logoUrl: 'https://weavz.io/integrations/mercury.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PAYMENT_PROCESSING],
  auth: mercuryAuth,
  actions: [
    validateConnectionAction,
    listAccountsAction,
    getAccountAction,
    listAccountTransactionsAction,
    listTransactionsAction,
    getTransactionAction,
    listRecipientsAction,
    getRecipientAction,
    createRecipientAction,
    updateRecipientAction,
    listCategoriesAction,
    createCategoryAction,
    updateCategoryAction,
    deleteCategoryAction,
    listInvoicesAction,
    getInvoiceAction,
    createInvoiceAction,
    updateInvoiceAction,
    cancelInvoiceAction,
    listEventsAction,
    getEventAction,
    requestSendMoneyAction,
    createInternalTransferAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    transactionCreatedTrigger,
    transactionUpdatedTrigger,
    balanceUpdatedTrigger,
  ],
})
