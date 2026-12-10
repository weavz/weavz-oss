import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.accounting.sage.com/v3.1'
const MAX_ITEMS_PER_PAGE = 200

// Official Sage Accounting docs checked 2026-06-21:
// https://developer.sage.com/accounting
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/authenticating/authentication
// API version: Sage Business Cloud Accounting API v3.1.

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Sage Accounting ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPageSize(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 50
  return Math.max(1, Math.min(MAX_ITEMS_PER_PAGE, Math.trunc(number)))
}

function pageQuery(props: JsonObject): JsonObject {
  return {
    page: hasValue(props.page) ? Math.max(1, Math.trunc(Number(props.page))) : 1,
    items_per_page: boundedPageSize(props.itemsPerPage),
  }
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
  const record = payload as JsonObject
  const message = record.message ?? record.error ?? record.description
  if (typeof message === 'string' && message) return message
  if (Array.isArray(record.errors) && record.errors.length > 0) return JSON.stringify(record.errors[0])
  return fallback
}

function businessId(auth: unknown, props: JsonObject): string | undefined {
  const authRecord = auth && typeof auth === 'object' && !Array.isArray(auth) ? auth as JsonObject : {}
  const nested = authRecord.props && typeof authRecord.props === 'object' && !Array.isArray(authRecord.props) ? authRecord.props as JsonObject : {}
  const value = props.businessId ?? nested.business_id ?? nested.businessId ?? authRecord.business_id ?? authRecord.businessId ?? authRecord.resource_owner_id
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

async function sageAccountingRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown; businessId?: string } = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${oauthAccessToken(auth, 'Sage Accounting OAuth access token')}`,
  }
  if (options.businessId) headers['X-Business'] = options.businessId
  if (options.body !== undefined && method !== 'GET') headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Sage Accounting API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmFinancial(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires financial-change confirmation.`)
}

function businessPageProps() {
  return {
    businessId: Property.ShortText({
      displayName: 'Business ID',
      description: 'Optional Sage X-Business ID. If omitted, Sage uses the lead business for the OAuth user.',
      required: false,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', description: 'Maximum 200.', required: false, defaultValue: 50 }),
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
    props: { ...businessPageProps(), ...(config.extraProps ?? {}) },
    async run(context) {
      const props = context.propsValue as JsonObject
      return sageAccountingRequest(context.auth, config.path, {
        businessId: businessId(context.auth, props),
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
      businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return sageAccountingRequest(context.auth, config.path(encodeSegment(props[config.idName], config.idDisplay)), {
        businessId: businessId(context.auth, props),
      })
    },
  })
}

const listBusinessesAction = createAction({
  name: 'list_businesses',
  displayName: 'List Businesses',
  description: 'List Sage Accounting businesses available to the connected user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sageAccountingRequest(context.auth, '/businesses')
  },
})

const listContactsAction = listAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Sage Accounting contacts with bounded pagination.',
  path: '/contacts',
  extraProps: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    contactTypeId: Property.ShortText({ displayName: 'Contact Type ID', description: 'Optional Sage contact type ID such as CUSTOMER or VENDOR when enabled for the business.', required: false }),
    updatedOrCreatedSince: Property.ShortText({ displayName: 'Updated Or Created Since', description: 'ISO timestamp filter when supported by Sage.', required: false }),
  },
  query: props => ({ search: props.search, contact_type_id: props.contactTypeId, updated_or_created_since: props.updatedOrCreatedSince }),
})

const getContactAction = getAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a Sage Accounting contact by exact ID.',
  idName: 'contactId',
  idDisplay: 'Contact ID',
  path: id => `/contacts/${id}`,
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Sage Accounting customer, supplier, or general contact from explicit fields.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    contactTypeIds: Property.Array({ displayName: 'Contact Type IDs', description: 'Sage contact type IDs to apply, for example CUSTOMER or VENDOR.', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    telephone: Property.ShortText({ displayName: 'Telephone', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Contact Fields', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Contact', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Sage Accounting contact')
    return sageAccountingRequest(context.auth, '/contacts', {
      method: 'POST',
      businessId: businessId(context.auth, props),
      body: cleanObject({
        ...parseJsonObject(props.additionalFields, 'Additional Contact Fields'),
        name: props.name,
        contact_type_ids: props.contactTypeIds,
        email: props.email,
        telephone: props.telephone,
      }),
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a Sage Accounting contact by exact ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    contactFields: Property.Json({ displayName: 'Contact Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Contact', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { contactId: string; confirmUpdate: boolean }
    confirmFinancial(props.confirmUpdate, 'Updating a Sage Accounting contact')
    return sageAccountingRequest(context.auth, `/contacts/${encodeSegment(props.contactId, 'contact ID')}`, {
      method: 'PUT',
      businessId: businessId(context.auth, props),
      body: parseJsonObject(props.contactFields, 'Contact Fields'),
    })
  },
})

const listSalesInvoicesAction = listAction({
  name: 'list_sales_invoices',
  displayName: 'List Sales Invoices',
  description: 'List Sage Accounting sales invoices.',
  path: '/sales_invoices',
  extraProps: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    statusId: Property.ShortText({ displayName: 'Status ID', required: false }),
    updatedOrCreatedSince: Property.ShortText({ displayName: 'Updated Or Created Since', required: false }),
  },
  query: props => ({ contact_id: props.contactId, status_id: props.statusId, updated_or_created_since: props.updatedOrCreatedSince }),
})

const getSalesInvoiceAction = getAction({
  name: 'get_sales_invoice',
  displayName: 'Get Sales Invoice',
  description: 'Get a Sage Accounting sales invoice by exact ID.',
  idName: 'invoiceId',
  idDisplay: 'Invoice ID',
  path: id => `/sales_invoices/${id}`,
})

const createSalesInvoiceAction = createAction({
  name: 'create_sales_invoice',
  displayName: 'Create Sales Invoice',
  description: 'Create a Sage Accounting sales invoice. Requires confirmation because it changes accounting data.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    invoiceFields: Property.Json({ displayName: 'Sales Invoice Fields', description: 'JSON body for the Sage sales_invoices endpoint.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Sales Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Sage Accounting sales invoice')
    return sageAccountingRequest(context.auth, '/sales_invoices', {
      method: 'POST',
      businessId: businessId(context.auth, props),
      body: parseJsonObject(props.invoiceFields, 'Sales Invoice Fields'),
    })
  },
})

const updateSalesInvoiceAction = createAction({
  name: 'update_sales_invoice',
  displayName: 'Update Sales Invoice',
  description: 'Update a Sage Accounting sales invoice by exact ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    invoiceFields: Property.Json({ displayName: 'Sales Invoice Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Sales Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { invoiceId: string; confirmUpdate: boolean }
    confirmFinancial(props.confirmUpdate, 'Updating a Sage Accounting sales invoice')
    return sageAccountingRequest(context.auth, `/sales_invoices/${encodeSegment(props.invoiceId, 'invoice ID')}`, {
      method: 'PUT',
      businessId: businessId(context.auth, props),
      body: parseJsonObject(props.invoiceFields, 'Sales Invoice Fields'),
    })
  },
})

const listPurchaseInvoicesAction = listAction({
  name: 'list_purchase_invoices',
  displayName: 'List Purchase Invoices',
  description: 'List Sage Accounting purchase invoices, commonly used for supplier bills.',
  path: '/purchase_invoices',
  extraProps: {
    contactId: Property.ShortText({ displayName: 'Supplier Contact ID', required: false }),
    statusId: Property.ShortText({ displayName: 'Status ID', required: false }),
    updatedOrCreatedSince: Property.ShortText({ displayName: 'Updated Or Created Since', required: false }),
  },
  query: props => ({ contact_id: props.contactId, status_id: props.statusId, updated_or_created_since: props.updatedOrCreatedSince }),
})

const getPurchaseInvoiceAction = getAction({
  name: 'get_purchase_invoice',
  displayName: 'Get Purchase Invoice',
  description: 'Get a Sage Accounting supplier bill or purchase invoice by exact ID.',
  idName: 'purchaseInvoiceId',
  idDisplay: 'Purchase Invoice ID',
  path: id => `/purchase_invoices/${id}`,
})

const createPurchaseInvoiceAction = createAction({
  name: 'create_purchase_invoice',
  displayName: 'Create Purchase Invoice',
  description: 'Create a Sage Accounting supplier bill or purchase invoice.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    purchaseInvoiceFields: Property.Json({ displayName: 'Purchase Invoice Fields', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Purchase Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmFinancial(props.confirmCreate, 'Creating a Sage Accounting purchase invoice')
    return sageAccountingRequest(context.auth, '/purchase_invoices', {
      method: 'POST',
      businessId: businessId(context.auth, props),
      body: parseJsonObject(props.purchaseInvoiceFields, 'Purchase Invoice Fields'),
    })
  },
})

const updatePurchaseInvoiceAction = createAction({
  name: 'update_purchase_invoice',
  displayName: 'Update Purchase Invoice',
  description: 'Update a Sage Accounting supplier bill or purchase invoice by exact ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    purchaseInvoiceId: Property.ShortText({ displayName: 'Purchase Invoice ID', required: true }),
    purchaseInvoiceFields: Property.Json({ displayName: 'Purchase Invoice Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Purchase Invoice', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { purchaseInvoiceId: string; confirmUpdate: boolean }
    confirmFinancial(props.confirmUpdate, 'Updating a Sage Accounting purchase invoice')
    return sageAccountingRequest(context.auth, `/purchase_invoices/${encodeSegment(props.purchaseInvoiceId, 'purchase invoice ID')}`, {
      method: 'PUT',
      businessId: businessId(context.auth, props),
      body: parseJsonObject(props.purchaseInvoiceFields, 'Purchase Invoice Fields'),
    })
  },
})

const listContactPaymentsAction = listAction({
  name: 'list_contact_payments',
  displayName: 'List Contact Payments',
  description: 'List customer or supplier contact payments in Sage Accounting.',
  path: '/contact_payments',
  extraProps: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    transactionTypeId: Property.ShortText({ displayName: 'Transaction Type ID', required: false }),
    updatedOrCreatedSince: Property.ShortText({ displayName: 'Updated Or Created Since', required: false }),
  },
  query: props => ({ contact_id: props.contactId, transaction_type_id: props.transactionTypeId, updated_or_created_since: props.updatedOrCreatedSince }),
})

const listLedgerAccountsAction = listAction({
  name: 'list_ledger_accounts',
  displayName: 'List Ledger Accounts',
  description: 'List Sage Accounting ledger accounts.',
  path: '/ledger_accounts',
  extraProps: {
    visibleIn: Property.ShortText({ displayName: 'Visible In', description: 'Optional Sage visible_in filter.', required: false }),
  },
  query: props => ({ visible_in: props.visibleIn }),
})

const changedRecordsTrigger = createTrigger({
  name: 'changed_records',
  displayName: 'Changed Records',
  description: 'Poll Sage Accounting for records changed since the previous run. Defaults to sales invoices.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    resource: Property.StaticDropdown({
      displayName: 'Resource',
      required: true,
      defaultValue: 'sales_invoices',
      options: {
        options: [
          { label: 'Contacts', value: 'contacts' },
          { label: 'Sales Invoices', value: 'sales_invoices' },
          { label: 'Purchase Invoices', value: 'purchase_invoices' },
          { label: 'Contact Payments', value: 'contact_payments' },
        ],
      },
    }),
  },
  sampleData: {
    id: '123',
    updated_at: '2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { resource: string }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const since = lastPoll || new Date(0).toISOString()
    await context.store.put('lastPoll', new Date().toISOString())
    const result = await sageAccountingRequest(context.auth, `/${encodeSegment(props.resource, 'resource')}`, {
      businessId: businessId(context.auth, props),
      query: cleanObject({ updated_or_created_since: since, page: 1, items_per_page: 100 }),
    })
    if (Array.isArray(result)) return result
    if (result && typeof result === 'object') {
      const values = Object.values(result as JsonObject).find(Array.isArray)
      return Array.isArray(values) ? values : [result]
    }
    return []
  },
})

export const sageAccounting = createPiece({
  displayName: 'Sage Accounting',
  description: 'Sage Business Cloud Accounting customers, invoices, supplier bills, payments, and ledger accounts.',
  logoUrl: 'https://weavz.io/integrations/sage-accounting.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect Sage Business Cloud Accounting with OAuth2.',
    required: true,
    authUrl: 'https://www.sageone.com/oauth2/auth/central?filter=apiv3.1',
    tokenUrl: 'https://oauth.accounting.sage.com/token',
    scope: ['full_access'],
  }),
  actions: [
    listBusinessesAction,
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    listSalesInvoicesAction,
    getSalesInvoiceAction,
    createSalesInvoiceAction,
    updateSalesInvoiceAction,
    listPurchaseInvoicesAction,
    getPurchaseInvoiceAction,
    createPurchaseInvoiceAction,
    updatePurchaseInvoiceAction,
    listContactPaymentsAction,
    listLedgerAccountsAction,
  ],
  triggers: [changedRecordsTrigger],
})
