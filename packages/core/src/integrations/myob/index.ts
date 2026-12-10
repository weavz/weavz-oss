import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.myob.com/accountright'
const MAX_TOP = 1000

const ENDPOINTS = {
  customer: 'Contact/Customer',
  supplier: 'Contact/Supplier',
  employee: 'Contact/Employee',
  account: 'GeneralLedger/Account',
  invoice: 'Sale/Invoice',
  bill: 'Purchase/Bill',
  customer_payment: 'Sale/CustomerPayment',
} as const

type EndpointKey = keyof typeof ENDPOINTS

// Official MYOB Business API docs checked 2026-06-21:
// https://developer.myob.com/api/myob-business-api/api-overview/authentication/
// https://apisupport.myob.com/hc/en-us/articles/13065472856719-MYOB-OAuth2-0-Authentication-Guide-Post-March-2025

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    result[key] = value
  }
  return result
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`MYOB ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function endpointPath(endpoint: unknown): string {
  const key = String(endpoint ?? '').trim() as EndpointKey
  const path = ENDPOINTS[key]
  if (!path) throw new Error('Unsupported MYOB endpoint.')
  return path
}

function boundedTop(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_TOP, Math.trunc(number)))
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
  const message = record.Message ?? record.message ?? record.error_description ?? record.error
  if (typeof message === 'string' && message) return message
  if (Array.isArray(record.Errors) && record.Errors.length > 0) return JSON.stringify(record.Errors[0])
  return fallback
}

async function myobRequest(auth: unknown, companyFileId: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}/${encodeSegment(companyFileId, 'business ID')}/${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'MYOB OAuth access token')}`,
      'x-myobapi-version': 'v2',
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`MYOB API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmChange(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires accounting-data confirmation.`)
}

function companyFileProp() {
  return {
    businessId: Property.ShortText({
      displayName: 'Business ID',
      description: 'MYOB businessId returned during the OAuth redirect.',
      required: true,
    }),
  }
}

function pagingProps() {
  return {
    top: Property.Number({ displayName: 'Top', description: 'Maximum 1000.', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData $filter expression.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
  }
}

function endpointDropdown() {
  return Property.StaticDropdown({
    displayName: 'Endpoint',
    required: true,
    options: {
      options: [
        { label: 'Customers', value: 'customer' },
        { label: 'Suppliers', value: 'supplier' },
        { label: 'Employees', value: 'employee' },
        { label: 'Accounts', value: 'account' },
        { label: 'Invoices', value: 'invoice' },
        { label: 'Bills', value: 'bill' },
        { label: 'Customer Payments', value: 'customer_payment' },
      ],
    },
  })
}

function listEndpointAction(name: string, displayName: string, description: string, endpoint: EndpointKey) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...companyFileProp(), ...pagingProps() },
    async run(context) {
      const props = context.propsValue as JsonObject
      return myobRequest(context.auth, props.businessId, endpointPath(endpoint), {
        query: cleanObject({
          '$top': boundedTop(props.top),
          '$skip': Math.max(0, Math.trunc(Number(props.skip ?? 0))),
          '$filter': props.filter,
          '$orderby': props.orderBy,
        }),
      })
    },
  })
}

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a MYOB customer, supplier, employee, account, invoice, bill, or payment by exact UID.',
  requireAuth: true,
  props: {
    ...companyFileProp(),
    endpoint: endpointDropdown(),
    uid: Property.ShortText({ displayName: 'UID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return myobRequest(context.auth, props.businessId, `${endpointPath(props.endpoint)}/${encodeSegment(props.uid, 'record UID')}`)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a MYOB customer, supplier, invoice, bill, payment, account, or employee record.',
  requireAuth: true,
  props: {
    ...companyFileProp(),
    endpoint: endpointDropdown(),
    record: Property.Json({ displayName: 'Record', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmChange(props.confirmCreate, 'Creating a MYOB record')
    return myobRequest(context.auth, props.businessId, endpointPath(props.endpoint), {
      method: 'POST',
      body: parseJsonObject(props.record, 'Record'),
    })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update a MYOB record by endpoint and exact UID.',
  requireAuth: true,
  props: {
    ...companyFileProp(),
    endpoint: endpointDropdown(),
    uid: Property.ShortText({ displayName: 'UID', required: true }),
    record: Property.Json({ displayName: 'Record Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmUpdate: boolean }
    confirmChange(props.confirmUpdate, 'Updating a MYOB record')
    return myobRequest(context.auth, props.businessId, `${endpointPath(props.endpoint)}/${encodeSegment(props.uid, 'record UID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.record, 'Record Fields'),
    })
  },
})

const changedRecordsTrigger = createTrigger({
  name: 'changed_records',
  displayName: 'Changed Records',
  description: 'Poll a MYOB endpoint for records changed since the previous run using an OData timestamp field.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...companyFileProp(),
    endpoint: endpointDropdown(),
    timestampField: Property.ShortText({ displayName: 'Timestamp Field', required: true, defaultValue: 'LastModified' }),
  },
  sampleData: {
    UID: '00000000-0000-0000-0000-000000000000',
    LastModified: '2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { timestampField: string }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const since = lastPoll || new Date(0).toISOString()
    await context.store.put('lastPoll', new Date().toISOString())
    const result = await myobRequest(context.auth, props.businessId, endpointPath(props.endpoint), {
      query: {
        '$top': 100,
        '$filter': `${props.timestampField} ge datetime'${since}'`,
      },
    })
    if (result && typeof result === 'object' && Array.isArray((result as JsonObject).Items)) return (result as JsonObject).Items as unknown[]
    if (Array.isArray(result)) return result
    return result ? [result] : []
  },
})

export const myob = createPiece({
  displayName: 'MYOB',
  description: 'MYOB Business API customers, suppliers, employees, accounts, invoices, bills, and customer payments.',
  logoUrl: 'https://weavz.io/integrations/myob.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect MYOB Business with OAuth2. Use the businessId returned from authorization in action inputs.',
    required: true,
    authUrl: 'https://secure.myob.com/oauth2/account/authorize?prompt=consent',
    tokenUrl: 'https://secure.myob.com/oauth2/v1/authorize',
    scope: [
      'sme-company-file',
      'sme-company-settings',
      'sme-contacts-customer',
      'sme-contacts-supplier',
      'sme-contacts-employee',
      'sme-sales',
      'sme-purchases',
      'sme-general-ledger',
    ],
  }),
  actions: [
    listEndpointAction('list_customers', 'List Customers', 'List MYOB customer contacts.', 'customer'),
    listEndpointAction('list_suppliers', 'List Suppliers', 'List MYOB supplier contacts.', 'supplier'),
    listEndpointAction('list_employees', 'List Employees', 'List MYOB employee contacts.', 'employee'),
    listEndpointAction('list_accounts', 'List Accounts', 'List MYOB general ledger accounts.', 'account'),
    listEndpointAction('list_invoices', 'List Invoices', 'List MYOB sales invoices.', 'invoice'),
    listEndpointAction('list_bills', 'List Bills', 'List MYOB purchase bills.', 'bill'),
    listEndpointAction('list_customer_payments', 'List Customer Payments', 'List MYOB customer payment records.', 'customer_payment'),
    getRecordAction,
    createRecordAction,
    updateRecordAction,
  ],
  triggers: [changedRecordsTrigger],
})
