import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.intacct.com/ia/api/v1'
const MAX_PAGE_SIZE = 1000

const RESOURCE_PATHS = {
  customer: 'objects/accounts-receivable/customer',
  vendor: 'objects/accounts-payable/vendor',
  invoice: 'objects/accounts-receivable/invoice',
  bill: 'objects/accounts-payable/bill',
  account: 'objects/general-ledger/account',
  ar_payment: 'objects/accounts-receivable/payment',
  ap_payment: 'objects/accounts-payable/payment',
  employee: 'objects/employee-expenses/employee',
} as const

type ResourceKey = keyof typeof RESOURCE_PATHS

// Official Sage Intacct REST API docs checked 2026-06-21:
// https://developer.sage.com/intacct/docs/1/sage-intacct-rest-api/get-started
// https://developer.sage.com/intacct/docs/1/sage-intacct-rest-api/api-essentials/query-service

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

function parseJsonArray(value: unknown, label: string, fallback: unknown[] = []): unknown[] {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
    return parsed
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Sage Intacct ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPageSize(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(number)))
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
  const message = record.message ?? record.error ?? record.detail
  if (typeof message === 'string' && message) return message
  if (Array.isArray(record.errors) && record.errors.length > 0) return JSON.stringify(record.errors[0])
  return fallback
}

function resourcePath(resource: unknown): string {
  const key = String(resource ?? '').trim() as ResourceKey
  const path = RESOURCE_PATHS[key]
  if (!path) throw new Error('Unsupported Sage Intacct resource.')
  return path
}

async function sageIntacctRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${oauthAccessToken(auth, 'Sage Intacct OAuth access token')}`,
  }
  if (options.body !== undefined && method !== 'GET') headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Sage Intacct API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmChange(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires financial-change confirmation.`)
}

function pagingProps() {
  return {
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 1000.', required: false, defaultValue: 100 }),
  }
}

function resourceDropdown(required = true) {
  return Property.StaticDropdown({
    displayName: 'Resource',
    required,
    options: {
      options: [
        { label: 'Customers', value: 'customer' },
        { label: 'Vendors', value: 'vendor' },
        { label: 'Invoices', value: 'invoice' },
        { label: 'Bills', value: 'bill' },
        { label: 'Accounts', value: 'account' },
        { label: 'AR Payments', value: 'ar_payment' },
        { label: 'AP Payments', value: 'ap_payment' },
        { label: 'Employees', value: 'employee' },
      ],
    },
  })
}

function listResourceAction(name: string, displayName: string, description: string, resource: ResourceKey) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...pagingProps(),
      filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Sage Intacct REST filter expression.', required: false }),
      fields: Property.Array({ displayName: 'Fields', description: 'Optional field names to return.', required: false }),
      orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return sageIntacctRequest(context.auth, `/${resourcePath(resource)}`, {
        query: cleanObject({
          offset: Math.max(0, Math.trunc(Number(props.offset ?? 0))),
          limit: boundedPageSize(props.limit),
          filter: props.filter,
          fields: Array.isArray(props.fields) ? props.fields.join(',') : props.fields,
          orderBy: props.orderBy,
        }),
      })
    },
  })
}

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a Sage Intacct record by resource and exact ID.',
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sageIntacctRequest(context.auth, `/${resourcePath(props.resource)}/${encodeSegment(props.recordId, 'record ID')}`)
  },
})

const queryRecordsAction = createAction({
  name: 'query_records',
  displayName: 'Query Records',
  description: 'Query Sage Intacct REST objects through the core query service.',
  requireAuth: true,
  props: {
    object: Property.ShortText({ displayName: 'Object', description: 'Sage Intacct object name for the query service.', required: true }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Optional query-service filter object.', required: false }),
    orderBy: Property.Json({ displayName: 'Order By', description: 'Optional query-service orderBy array.', required: false }),
    offset: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Size', description: 'Maximum 1000.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sageIntacctRequest(context.auth, '/services/core/query', {
      method: 'POST',
      body: cleanObject({
        object: props.object,
        fields: parseJsonArray(props.fields, 'Fields', []),
        filter: parseJsonObject(props.filter, 'Filter', {}),
        orderBy: parseJsonArray(props.orderBy, 'Order By', []),
        start: Math.max(0, Math.trunc(Number(props.offset ?? 0))),
        size: boundedPageSize(props.limit),
      }),
    })
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List Sage Intacct accounts receivable or accounts payable payments.',
  requireAuth: true,
  props: {
    paymentType: Property.StaticDropdown({
      displayName: 'Payment Type',
      required: true,
      defaultValue: 'ar_payment',
      options: {
        options: [
          { label: 'Accounts Receivable Payments', value: 'ar_payment' },
          { label: 'Accounts Payable Payments', value: 'ap_payment' },
        ],
      },
    }),
    ...pagingProps(),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Sage Intacct REST filter expression.', required: false }),
    fields: Property.Array({ displayName: 'Fields', description: 'Optional field names to return.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sageIntacctRequest(context.auth, `/${resourcePath(props.paymentType)}`, {
      query: cleanObject({
        offset: Math.max(0, Math.trunc(Number(props.offset ?? 0))),
        limit: boundedPageSize(props.limit),
        filter: props.filter,
        fields: Array.isArray(props.fields) ? props.fields.join(',') : props.fields,
        orderBy: props.orderBy,
      }),
    })
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a Sage Intacct customer, vendor, invoice, bill, account, payment, or employee record.',
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    record: Property.Json({ displayName: 'Record', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmChange(props.confirmCreate, 'Creating a Sage Intacct record')
    return sageIntacctRequest(context.auth, `/${resourcePath(props.resource)}`, {
      method: 'POST',
      body: parseJsonObject(props.record, 'Record'),
    })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update a Sage Intacct record by resource and exact ID.',
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    record: Property.Json({ displayName: 'Record Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmUpdate: boolean }
    confirmChange(props.confirmUpdate, 'Updating a Sage Intacct record')
    return sageIntacctRequest(context.auth, `/${resourcePath(props.resource)}/${encodeSegment(props.recordId, 'record ID')}`, {
      method: 'PATCH',
      body: parseJsonObject(props.record, 'Record Fields'),
    })
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Sage Intacct Platform REST API trigger payloads at the generated webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    eventType: 'record.created',
    object: 'accounts-receivable/customer',
    recordId: '123',
  },
  async onEnable() {
    return undefined
  },
  async onDisable() {
    return undefined
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const sageIntacct = createPiece({
  displayName: 'Sage Intacct',
  description: 'Sage Intacct customers, vendors, invoices, bills, accounts, payments, employees, and query-service records.',
  logoUrl: 'https://weavz.io/integrations/sage-intacct.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect Sage Intacct with OAuth2.',
    required: true,
    authUrl: 'https://api.intacct.com/ia/api/v1/oauth2/authorize',
    tokenUrl: 'https://api.intacct.com/ia/api/v1/oauth2/token',
    scope: ['offline_access'],
  }),
  actions: [
    listResourceAction('list_customers', 'List Customers', 'List Sage Intacct accounts receivable customers.', 'customer'),
    listResourceAction('list_vendors', 'List Vendors', 'List Sage Intacct accounts payable vendors.', 'vendor'),
    listResourceAction('list_invoices', 'List Invoices', 'List Sage Intacct accounts receivable invoices.', 'invoice'),
    listResourceAction('list_bills', 'List Bills', 'List Sage Intacct accounts payable bills.', 'bill'),
    listResourceAction('list_accounts', 'List Accounts', 'List Sage Intacct general ledger accounts.', 'account'),
    listPaymentsAction,
    listResourceAction('list_employees', 'List Employees', 'List Sage Intacct employee records.', 'employee'),
    getRecordAction,
    queryRecordsAction,
    createRecordAction,
    updateRecordAction,
  ],
  triggers: [webhookEventTrigger],
})
