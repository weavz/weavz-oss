import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.freshbooks.com'
const MAX_PER_PAGE = 100

// Official FreshBooks docs checked 2026-06-21:
// https://www.freshbooks.com/api/start
// https://www.freshbooks.com/api/authentication
// https://www.freshbooks.com/api/scopes
// https://www.freshbooks.com/api/webhooks
// API version: FreshBooks JSON Accounting API.

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('FreshBooks OAuth access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`FreshBooks ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPerPage(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 25
  return Math.max(1, Math.min(MAX_PER_PAGE, Math.trunc(number)))
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const response = (payload as JsonObject).response
  if (response && typeof response === 'object') {
    const errors = (response as JsonObject).errors
    if (Array.isArray(errors) && errors.length > 0) return JSON.stringify(errors[0])
  }
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error
  return typeof value === 'string' && value ? value : fallback
}

async function freshbooksRequest(
  auth: unknown,
  accountId: string,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}/accounting/account/${encodeSegment(accountId, 'account ID')}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken(auth)}`,
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`FreshBooks API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps() {
  return {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'FreshBooks accounting account ID.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 25 }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return {
    page: hasValue(props.page) ? Math.max(1, Math.trunc(Number(props.page))) : 1,
    per_page: boundedPerPage(props.perPage),
  }
}

function readListAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  extraProps?: Record<string, any>
  query?: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: { ...pageProps(), ...(config.extraProps ?? {}) },
    async run(context) {
      const props = context.propsValue as JsonObject & { accountId: string }
      return freshbooksRequest(context.auth, props.accountId, config.path, {
        query: cleanObject({ ...pageQuery(props), ...(config.query?.(props) ?? {}) }),
      })
    },
  })
}

function getAction(config: { name: string; displayName: string; description: string; idName: string; idDisplay: string; path: (id: string) => string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { accountId: string }
      const id = props[config.idName]
      return freshbooksRequest(context.auth, props.accountId, config.path(encodeSegment(id, config.idDisplay)))
    },
  })
}

function confirmFinancial(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires financial-change confirmation.`)
}

const listClientsAction = readListAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List clients in a FreshBooks account.',
  path: '/users/clients',
  extraProps: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    updatedMin: Property.ShortText({ displayName: 'Updated Min', description: 'YYYY-MM-DD or ISO timestamp filter when supported by FreshBooks.', required: false }),
  },
  query: props => ({ email: props.email, updated_min: props.updatedMin }),
})

const getClientAction = getAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a FreshBooks client by ID.',
  idName: 'clientId',
  idDisplay: 'Client ID',
  path: id => `/users/clients/${id}`,
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a FreshBooks client. Requires confirmation because it changes accounting data.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    additionalClientFields: Property.Json({ displayName: 'Additional Client Fields', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Client', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a FreshBooks client')
    return freshbooksRequest(context.auth, props.accountId, '/users/clients', {
      method: 'POST',
      body: {
        client: cleanObject({
          ...parseJsonObject(props.additionalClientFields, 'Additional Client Fields'),
          organization: props.organization,
          fname: props.firstName,
          lname: props.lastName,
          email: props.email,
          phone: props.phone,
        }),
      },
    })
  },
})

const listInvoicesAction = readListAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List FreshBooks invoices.',
  path: '/invoices/invoices',
  extraProps: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    updatedMin: Property.ShortText({ displayName: 'Updated Min', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  query: props => ({ customerid: props.clientId, updated_min: props.updatedMin, status: props.status }),
})

const getInvoiceAction = getAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get a FreshBooks invoice by ID.',
  idName: 'invoiceId',
  idDisplay: 'Invoice ID',
  path: id => `/invoices/invoices/${id}`,
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a FreshBooks invoice with explicit customer ID and line items.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    lines: Property.Json({
      displayName: 'Line Items',
      description: 'Invoice line items as a JSON array, for example [{"name":"Service","amount":{"amount":"100.00","code":"USD"},"quantity":1}].',
      required: true,
    }),
    createDate: Property.ShortText({ displayName: 'Create Date', description: 'YYYY-MM-DD.', required: false }),
    dueOffsetDays: Property.Number({ displayName: 'Due Offset Days', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; customerId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a FreshBooks invoice')
    return freshbooksRequest(context.auth, props.accountId, '/invoices/invoices', {
      method: 'POST',
      body: {
        invoice: cleanObject({
          customerid: Number(props.customerId),
          lines: props.lines,
          create_date: props.createDate,
          due_offset_days: props.dueOffsetDays,
          notes: props.notes,
        }),
      },
    })
  },
})

const updateInvoiceAction = createAction({
  name: 'update_invoice',
  displayName: 'Update Invoice',
  description: 'Update explicit fields on a FreshBooks invoice by exact invoice ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    invoiceFields: Property.Json({ displayName: 'Invoice Fields', description: 'JSON object placed under FreshBooks invoice.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; invoiceId: string; confirmUpdate: boolean }
    confirmFinancial(props.confirmUpdate, 'Updating a FreshBooks invoice')
    return freshbooksRequest(context.auth, props.accountId, `/invoices/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`, {
      method: 'PUT',
      body: { invoice: parseJsonObject(props.invoiceFields, 'Invoice Fields') },
    })
  },
})

const listExpensesAction = readListAction({
  name: 'list_expenses',
  displayName: 'List Expenses',
  description: 'List FreshBooks expenses.',
  path: '/expenses/expenses',
  extraProps: {
    updatedMin: Property.ShortText({ displayName: 'Updated Min', required: false }),
    vendor: Property.ShortText({ displayName: 'Vendor', required: false }),
  },
  query: props => ({ updated_min: props.updatedMin, vendor: props.vendor }),
})

const createExpenseAction = createAction({
  name: 'create_expense',
  displayName: 'Create Expense',
  description: 'Create a FreshBooks expense. Requires confirmation because it changes accounting data.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    expenseFields: Property.Json({ displayName: 'Expense Fields', description: 'JSON object placed under FreshBooks expense.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Expense', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a FreshBooks expense')
    return freshbooksRequest(context.auth, props.accountId, '/expenses/expenses', {
      method: 'POST',
      body: { expense: parseJsonObject(props.expenseFields, 'Expense Fields') },
    })
  },
})

const listPaymentsAction = readListAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List FreshBooks invoice payments.',
  path: '/payments/payments',
  extraProps: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: false }),
    updatedMin: Property.ShortText({ displayName: 'Updated Min', required: false }),
  },
  query: props => ({ invoiceid: props.invoiceId, updated_min: props.updatedMin }),
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a FreshBooks payment against an exact invoice ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Payment amount, for example 100.00.', required: true }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: true, defaultValue: 'USD' }),
    paymentDate: Property.ShortText({ displayName: 'Payment Date', description: 'YYYY-MM-DD.', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Payment', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; invoiceId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a FreshBooks payment')
    return freshbooksRequest(context.auth, props.accountId, '/payments/payments', {
      method: 'POST',
      body: {
        payment: cleanObject({
          invoiceid: Number(props.invoiceId),
          amount: { amount: props.amount, code: props.currencyCode },
          date: props.paymentDate,
          note: props.note,
        }),
      },
    })
  },
})

const listItemsAction = readListAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List FreshBooks billable items.',
  path: '/items/items',
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item',
  description: 'Create a FreshBooks billable item. Requires confirmation because it changes accounting data.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    itemFields: Property.Json({ displayName: 'Item Fields', description: 'JSON object placed under FreshBooks item.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Item', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { accountId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a FreshBooks item')
    return freshbooksRequest(context.auth, props.accountId, '/items/items', {
      method: 'POST',
      body: { item: parseJsonObject(props.itemFields, 'Item Fields') },
    })
  },
})

const freshbooksWebhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive FreshBooks webhook callbacks. Configure FreshBooks to post selected events to this trigger URL; raw body signature verification is not available in this trigger runtime.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Optional FreshBooks event filter, for example invoice.create or payment.create.', required: false }),
    setupNote: Property.MarkDown({
      value: 'Create or verify a FreshBooks webhook callback in FreshBooks developer settings/API and use this trigger URL as the callback URL. FreshBooks supports callback verification/signatures, but this trigger does not receive raw body bytes for signature verification.',
    }),
  },
  sampleData: {
    name: 'invoice.create',
    object_id: 123,
    account_id: 'abc123',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const payload = context.payload
    const body = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? ((payload as JsonObject).body && typeof (payload as JsonObject).body === 'object' ? (payload as JsonObject).body as JsonObject : payload as JsonObject)
      : {}
    const eventType = String(body.name ?? body.event ?? body.event_type ?? '')
    const props = context.propsValue as unknown as { eventType?: string }
    if (props.eventType && eventType && props.eventType !== eventType) return []
    return [{ ...body, _event_type: eventType }]
  },
})

export const freshbooks = createPiece({
  displayName: 'FreshBooks',
  description: 'Cloud accounting software for clients, invoices, expenses, payments, and items.',
  logoUrl: 'https://weavz.io/integrations/freshbooks.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your FreshBooks account',
    required: true,
    authUrl: 'https://auth.freshbooks.com/oauth/authorize',
    tokenUrl: 'https://api.freshbooks.com/auth/oauth/token',
    scope: [
      'user:profile:read',
      'user:clients:read',
      'user:clients:write',
      'user:invoices:read',
      'user:invoices:write',
      'user:expenses:read',
      'user:expenses:write',
      'user:payments:read',
      'user:payments:write',
      'user:billable_items:read',
      'user:billable_items:write',
    ],
  }),
  actions: [
    listClientsAction,
    getClientAction,
    createClientAction,
    listInvoicesAction,
    getInvoiceAction,
    createInvoiceAction,
    updateInvoiceAction,
    listExpensesAction,
    createExpenseAction,
    listPaymentsAction,
    createPaymentAction,
    listItemsAction,
    createItemAction,
  ],
  triggers: [freshbooksWebhookTrigger],
})
