import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://www.zohoapis.com/invoice/v3'

async function zohoInvoiceRequest(
  accessToken: string,
  organizationId: string,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}organization_id=${encodeURIComponent(organizationId)}`
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Zoho-oauthtoken ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Zoho Invoice API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listInvoicesAction = createAction({
  name: 'list_invoices',
  displayName: 'List Invoices',
  description: 'List all invoices in Zoho Invoice',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({
      displayName: 'Organization ID',
      description: 'Your Zoho Invoice organization ID',
      required: true,
    }),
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
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    sortColumn: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: {
        options: [
          { label: 'Created Time', value: 'created_time' },
          { label: 'Last Modified Time', value: 'last_modified_time' },
          { label: 'Invoice Number', value: 'invoice_number' },
          { label: 'Due Date', value: 'due_date' },
        ],
      },
    }),
  },
  async run(context) {
    const { organizationId, status, page, sortColumn } = context.propsValue as unknown as {
      organizationId: string; status?: string; page?: number; sortColumn?: string
    }
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    params.set('page', String(page ?? 1))
    if (sortColumn) {
      params.set('sort_column', sortColumn)
      params.set('sort_order', 'D')
    }
    const query = params.toString() ? `?${params}` : ''
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      `/invoices${query}`,
    )
  },
})

const getInvoiceAction = createAction({
  name: 'get_invoice',
  displayName: 'Get Invoice',
  description: 'Get details of a specific invoice',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const { organizationId, invoiceId } = context.propsValue as unknown as { organizationId: string; invoiceId: string }
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      `/invoices/${invoiceId}`,
    )
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a new invoice in Zoho Invoice',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    invoiceDate: Property.ShortText({
      displayName: 'Invoice Date',
      description: 'Invoice date in YYYY-MM-DD format',
      required: false,
    }),
    dueDate: Property.ShortText({
      displayName: 'Due Date',
      description: 'Payment due date in YYYY-MM-DD format',
      required: false,
    }),
    lineItems: Property.Json({
      displayName: 'Line Items',
      description: 'Array of line items: [{"item_id": "...", "quantity": 1, "rate": 100}]',
      required: true,
    }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    termsAndConditions: Property.LongText({ displayName: 'Terms & Conditions', required: false }),
  },
  async run(context) {
    const { organizationId, customerId, invoiceDate, dueDate, lineItems, notes, termsAndConditions } = context.propsValue as unknown as {
      organizationId: string; customerId: string; invoiceDate?: string; dueDate?: string; lineItems: unknown; notes?: string; termsAndConditions?: string
    }
    const body: Record<string, unknown> = {
      customer_id: customerId,
      line_items: lineItems,
    }
    if (invoiceDate) body.date = invoiceDate
    if (dueDate) body.due_date = dueDate
    if (notes) body.notes = notes
    if (termsAndConditions) body.terms = termsAndConditions
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      '/invoices',
      'POST',
      body,
    )
  },
})

const sendInvoiceAction = createAction({
  name: 'send_invoice',
  displayName: 'Send Invoice',
  description: 'Send an invoice to the customer by email',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    toMailIds: Property.ShortText({
      displayName: 'To Email Addresses',
      description: 'Comma-separated email addresses to send to (leave blank to use contact email)',
      required: false,
    }),
    subject: Property.ShortText({ displayName: 'Email Subject', required: false }),
    body: Property.LongText({ displayName: 'Email Body', required: false }),
  },
  async run(context) {
    const { organizationId, invoiceId, toMailIds, subject, body } = context.propsValue as unknown as {
      organizationId: string; invoiceId: string; toMailIds?: string; subject?: string; body?: string
    }
    const payload: Record<string, unknown> = {}
    if (toMailIds) {
      payload.to_mail_ids = toMailIds.split(',').map((e) => e.trim()).filter(Boolean)
    }
    if (subject) payload.subject = subject
    if (body) payload.body = body
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      `/invoices/${invoiceId}/email`,
      'POST',
      payload,
    )
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List all customers (contacts) in Zoho Invoice',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    searchText: Property.ShortText({ displayName: 'Search', description: 'Search by contact name or email', required: false }),
  },
  async run(context) {
    const { organizationId, page, searchText } = context.propsValue as unknown as { organizationId: string; page?: number; searchText?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('contact_type', 'customer')
    if (searchText) params.set('search_text', searchText)
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      `/contacts?${params}`,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Zoho Invoice API',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /invoices)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { organizationId, method, path, body } = context.propsValue as unknown as {
      organizationId: string; method: string; path: string; body?: Record<string, unknown>
    }
    return zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      path,
      method,
      body ?? undefined,
    )
  },
})

const invoiceStatusChangedTrigger = createTrigger({
  name: 'invoice_status_changed',
  displayName: 'Invoice Status Changed',
  description: 'Triggers when an invoice is created or its status changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({
      displayName: 'Organization ID',
      description: 'Your Zoho Invoice organization ID',
      required: true,
    }),
    status: Property.StaticDropdown({
      displayName: 'Status Filter',
      description: 'Only trigger for invoices with this status (leave blank for all)',
      required: false,
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Draft', value: 'draft' },
          { label: 'Sent', value: 'sent' },
          { label: 'Overdue', value: 'overdue' },
          { label: 'Paid', value: 'paid' },
          { label: 'Void', value: 'void' },
        ],
      },
    }),
  },
  sampleData: {
    invoice_id: 'INV-000001',
    invoice_number: 'INV-000001',
    status: 'sent',
    customer_name: 'Acme Corp',
    total: 1000.00,
    last_modified_time: '2024-01-15T10:00:00-0700',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {},
  async run(context) {
    const { organizationId, status } = context.propsValue as unknown as { organizationId: string; status?: string }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const cutoff = lastPoll ? new Date(lastPoll) : new Date(0)

    const params = new URLSearchParams()
    params.set('sort_column', 'last_modified_time')
    params.set('sort_order', 'D')
    params.set('page', '1')
    if (status) params.set('status', status)

    const result = await zohoInvoiceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      organizationId,
      `/invoices?${params}`,
    ) as { invoices?: Array<{ last_modified_time: string }> }

    await context.store.put('lastPoll', new Date().toISOString())

    const invoices = result.invoices ?? []
    return invoices.filter((inv) => new Date(inv.last_modified_time) > cutoff)
  },
})

export const zohoInvoice = createPiece({
  displayName: 'Zoho Invoice',
  description: 'Online invoicing software for small businesses',
  logoUrl: 'https://weavz.io/integrations/zoho-invoice.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Zoho Invoice account',
    required: true,
    authUrl: 'https://accounts.zoho.com/oauth/v2/auth',
    tokenUrl: 'https://accounts.zoho.com/oauth/v2/token',
    scope: ['ZohoInvoice.fullaccess.ALL'],
  }),
  actions: [listInvoicesAction, getInvoiceAction, createInvoiceAction, sendInvoiceAction, listCustomersAction, customApiCallAction],
  triggers: [invoiceStatusChangedTrigger],
})
