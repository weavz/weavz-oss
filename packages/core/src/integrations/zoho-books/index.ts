import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://www.zohoapis.com/books/v3'
const MAX_PER_PAGE = 200

// Official Zoho Books docs checked 2026-06-21:
// https://www.zoho.com/books/api/v3/introduction/
// https://www.zoho.com/books/api/v3/oauth/
// https://www.zoho.com/books/api/v3/invoices/
// https://www.zoho.com/books/api/v3/items/
// API version: Zoho Books API v3.

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('Zoho Books OAuth access token is missing.')
  return token
}

function apiBase(auth: unknown): string {
  const domain = (auth as { api_domain?: string })?.api_domain
  if (typeof domain === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(domain)) return `${domain.replace(/\/$/, '')}/books/v3`
  return DEFAULT_BASE_URL
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Zoho Books ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPerPage(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 50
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
  const code = (payload as JsonObject).code
  const message = (payload as JsonObject).message
  if (typeof message === 'string') return code ? `${message} (code: ${code})` : message
  return fallback
}

async function zohoBooksRequest(
  auth: unknown,
  organizationId: string,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${apiBase(auth)}${path}`)
  url.searchParams.set('organization_id', organizationId)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Zoho-oauthtoken ${accessToken(auth)}`,
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Zoho Books API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps() {
  return {
    organizationId: Property.ShortText({ displayName: 'Organization ID', description: 'Zoho Books organization_id.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 200.', required: false, defaultValue: 50 }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return {
    page: hasValue(props.page) ? Math.max(1, Math.trunc(Number(props.page))) : 1,
    per_page: boundedPerPage(props.perPage),
  }
}

function listAction(config: {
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
      const props = context.propsValue as JsonObject & { organizationId: string }
      return zohoBooksRequest(context.auth, props.organizationId, config.path, {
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
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { organizationId: string }
      return zohoBooksRequest(context.auth, props.organizationId, config.path(encodeSegment(props[config.idName], config.idDisplay)))
    },
  })
}

function confirmFinancial(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires financial-change confirmation.`)
}

const listInvoicesAction = listAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List invoices in Zoho Books with bounded pagination.',
  path: '/invoices',
  extraProps: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Draft', value: 'draft' },
          { label: 'Sent', value: 'sent' },
          { label: 'Overdue', value: 'overdue' },
          { label: 'Paid', value: 'paid' },
          { label: 'Void', value: 'void' },
        ],
      },
    }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    lastModifiedTime: Property.ShortText({ displayName: 'Last Modified Time', description: 'Zoho timestamp filter when supported.', required: false }),
  },
  query: props => ({ status: props.status, customer_id: props.customerId, last_modified_time: props.lastModifiedTime }),
})

const getInvoiceAction = getAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get a Zoho Books invoice by exact invoice ID.',
  idName: 'invoiceId',
  idDisplay: 'Invoice ID',
  path: id => `/invoices/${id}`,
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a Zoho Books invoice with explicit customer ID and line items.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    invoiceDate: Property.ShortText({ displayName: 'Invoice Date', description: 'YYYY-MM-DD.', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD.', required: false }),
    lineItems: Property.Json({ displayName: 'Line Items', description: 'Array of line items, for example [{"item_id":"...","quantity":1,"rate":100}].', required: true }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Zoho Books invoice')
    return zohoBooksRequest(context.auth, props.organizationId, '/invoices', {
      method: 'POST',
      body: cleanObject({
        customer_id: props.customerId,
        date: props.invoiceDate,
        due_date: props.dueDate,
        line_items: props.lineItems,
        notes: props.notes,
      }),
    })
  },
})

const updateInvoiceAction = createAction({
  name: 'update_invoice',
  displayName: 'Update Invoice',
  description: 'Update explicit fields on a Zoho Books invoice by exact invoice ID.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    invoiceFields: Property.Json({ displayName: 'Invoice Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; invoiceId: string; confirmUpdate: boolean }
    confirmFinancial(props.confirmUpdate, 'Updating a Zoho Books invoice')
    return zohoBooksRequest(context.auth, props.organizationId, `/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.invoiceFields, 'Invoice Fields'),
    })
  },
})

const deleteInvoiceAction = createAction({
  name: 'delete_invoice',
  displayName: 'Delete Invoice',
  description: 'Delete a Zoho Books invoice by exact invoice ID. Requires confirmation.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; invoiceId: string; confirmDelete: boolean }
    confirmFinancial(props.confirmDelete, 'Deleting a Zoho Books invoice')
    return zohoBooksRequest(context.auth, props.organizationId, `/invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`, { method: 'DELETE' })
  },
})

const listContactsAction = listAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List customer or vendor contacts in Zoho Books.',
  path: '/contacts',
  extraProps: {
    contactType: Property.StaticDropdown({
      displayName: 'Contact Type',
      required: false,
      options: { options: [{ label: 'All', value: '' }, { label: 'Customer', value: 'customer' }, { label: 'Vendor', value: 'vendor' }] },
    }),
    searchText: Property.ShortText({ displayName: 'Search Text', required: false }),
  },
  query: props => ({ contact_type: props.contactType, search_text: props.searchText }),
})

const getContactAction = getAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a Zoho Books contact by exact contact ID.',
  idName: 'contactId',
  idDisplay: 'Contact ID',
  path: id => `/contacts/${id}`,
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a customer or vendor contact in Zoho Books.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    contactName: Property.ShortText({ displayName: 'Contact Name', required: true }),
    contactType: Property.StaticDropdown({
      displayName: 'Contact Type',
      required: false,
      defaultValue: 'customer',
      options: { options: [{ label: 'Customer', value: 'customer' }, { label: 'Vendor', value: 'vendor' }] },
    }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Contact', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Zoho Books contact')
    return zohoBooksRequest(context.auth, props.organizationId, '/contacts', {
      method: 'POST',
      body: cleanObject({
        contact_name: props.contactName,
        contact_type: props.contactType ?? 'customer',
        company_name: props.companyName,
        email: props.email,
        phone: props.phone,
        currency_code: props.currencyCode,
      }),
    })
  },
})

const listExpensesAction = listAction({
  name: 'list_expenses',
  displayName: 'List Expenses',
  description: 'List Zoho Books expenses.',
  path: '/expenses',
  extraProps: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    accountId: Property.ShortText({ displayName: 'Expense Account ID', required: false }),
  },
  query: props => ({ customer_id: props.customerId, account_id: props.accountId }),
})

const createExpenseAction = createAction({
  name: 'create_expense',
  displayName: 'Create Expense',
  description: 'Create a Zoho Books expense from explicit official fields.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    expenseFields: Property.Json({ displayName: 'Expense Fields', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Expense', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Zoho Books expense')
    return zohoBooksRequest(context.auth, props.organizationId, '/expenses', {
      method: 'POST',
      body: parseJsonObject(props.expenseFields, 'Expense Fields'),
    })
  },
})

const listCustomerPaymentsAction = listAction({
  name: 'list_customer_payments',
  displayName: 'List Customer Payments',
  description: 'List customer payments in Zoho Books.',
  path: '/customerpayments',
  extraProps: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
  },
  query: props => ({ customer_id: props.customerId }),
})

const createCustomerPaymentAction = createAction({
  name: 'create_customer_payment',
  displayName: 'Create Customer Payment',
  description: 'Create a Zoho Books customer payment for exact invoice/payment fields.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    paymentFields: Property.Json({ displayName: 'Payment Fields', description: 'JSON body for the Zoho Books customer payment endpoint.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Payment', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Zoho Books customer payment')
    return zohoBooksRequest(context.auth, props.organizationId, '/customerpayments', {
      method: 'POST',
      body: parseJsonObject(props.paymentFields, 'Payment Fields'),
    })
  },
})

const listItemsAction = listAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List Zoho Books items.',
  path: '/items',
  extraProps: {
    searchText: Property.ShortText({ displayName: 'Search Text', required: false }),
  },
  query: props => ({ search_text: props.searchText }),
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item',
  description: 'Create a Zoho Books item. Requires confirmation because it changes accounting data.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    itemFields: Property.Json({ displayName: 'Item Fields', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Item', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { organizationId: string; confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Zoho Books item')
    return zohoBooksRequest(context.auth, props.organizationId, '/items', {
      method: 'POST',
      body: parseJsonObject(props.itemFields, 'Item Fields'),
    })
  },
})

const zohoBooksWebhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Zoho Books workflow webhook payloads. Configure the workflow/webhook in Zoho Books to post to this trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    module: Property.ShortText({ displayName: 'Module', description: 'Optional payload module filter, for example invoice or customerpayment.', required: false }),
    setupNote: Property.MarkDown({
      value: 'Create a Zoho Books workflow action webhook and set this trigger URL as the destination. Zoho Books workflow webhooks do not provide a stable public raw-body signature model for this trigger.',
    }),
  },
  sampleData: {
    module: 'invoice',
    invoice_id: '460000000000001',
    status: 'paid',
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
    const props = context.propsValue as unknown as { module?: string }
    const module = String(body.module ?? body.module_name ?? body.entity ?? '')
    if (props.module && module && props.module.toLowerCase() !== module.toLowerCase()) return []
    return [{ ...body, _module: module }]
  },
})

export const zohoBooks = createPiece({
  displayName: 'Zoho Books',
  description: 'Online accounting software for invoices, contacts, expenses, payments, items, and workflow webhooks.',
  logoUrl: 'https://weavz.io/integrations/zoho-books.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Zoho Books account',
    required: true,
    authUrl: 'https://accounts.zoho.com/oauth/v2/auth',
    tokenUrl: 'https://accounts.zoho.com/oauth/v2/token',
    scope: ['ZohoBooks.fullaccess.all'],
  }),
  actions: [
    listInvoicesAction,
    getInvoiceAction,
    createInvoiceAction,
    updateInvoiceAction,
    deleteInvoiceAction,
    listContactsAction,
    getContactAction,
    createContactAction,
    listExpensesAction,
    createExpenseAction,
    listCustomerPaymentsAction,
    createCustomerPaymentAction,
    listItemsAction,
    createItemAction,
  ],
  triggers: [zohoBooksWebhookTrigger],
})
