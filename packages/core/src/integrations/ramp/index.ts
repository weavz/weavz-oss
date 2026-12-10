import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type RequestOptions = {
  method?: string
  query?: Record<string, unknown>
  body?: unknown
}

type RampAuthValue = {
  access_token?: string
}

const RAMP_API_BASE_URL = 'https://api.ramp.com'
const RAMP_SCOPES = [
  'offline_access',
  'business:read',
  'users:read',
  'users:write',
  'departments:read',
  'departments:write',
  'locations:read',
  'locations:write',
  'cards:read',
  'cards:write',
  'transactions:read',
  'transactions:write',
  'receipts:read',
  'receipts:write',
  'reimbursements:read',
  'vendors:read',
  'vendors:write',
  'bills:read',
  'bills:write',
  'statements:read',
  'transfers:read',
  'accounting:read',
  'accounting:write',
]

export const rampAuth = PieceAuth.OAuth2({
  displayName: 'Ramp OAuth2',
  description: 'Connect Ramp with an OAuth2 app configured in Weavz platform settings. Do not enter OAuth client credentials in action props.',
  required: true,
  authUrl: 'https://api.ramp.com/v1/authorize',
  tokenUrl: 'https://api.ramp.com/developer/v1/token',
  scope: RAMP_SCOPES,
})
;(rampAuth as any).authorizationMethod = 'HEADER'

function getAccessToken(auth: unknown): string {
  const token = (auth as RampAuthValue | undefined)?.access_token
  if (!token) throw new Error('Ramp OAuth access token is required.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Ramp ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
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

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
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

function normalizeRampPath(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    throw new Error('Ramp API path must be relative, for example /developer/v1/business.')
  }
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized.includes('\\') || normalized.includes('?') || normalized.includes('#') || normalized.split('/').includes('..')) {
    throw new Error('Ramp API path must not contain query strings, fragments, backslashes, or dot segments.')
  }
  const allowedPrefixes = [
    '/developer/v1/business',
    '/developer/v1/users',
    '/developer/v1/departments',
    '/developer/v1/locations',
    '/developer/v1/cards',
    '/developer/v1/transactions',
    '/developer/v1/receipts',
    '/developer/v1/reimbursements',
    '/developer/v1/vendors',
    '/developer/v1/bills',
    '/developer/v1/statements',
    '/developer/v1/transfers',
    '/developer/v1/accounting/',
  ]
  if (!allowedPrefixes.some((prefix) => normalized === prefix || normalized.startsWith(prefix))) {
    throw new Error('Ramp API path is outside the finance resources exposed by this integration.')
  }
  return normalized
}

async function parseRampResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Ramp API error (${response.status}): ${text || response.statusText}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function rampRequest(token: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${RAMP_API_BASE_URL}${normalizeRampPath(path)}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  return parseRampResponse(response)
}

function idProp(displayName: string) {
  return Property.ShortText({ displayName, required: true })
}

function queryProp(description = 'Official Ramp query parameters as a JSON object.'): any {
  return Property.Json({ displayName: 'Query Parameters', description, required: false })
}

function bodyProp(description = 'Official Ramp request body as a JSON object.'): any {
  return Property.Json({ displayName: 'Body', description, required: true })
}

function confirmProp(label = 'Confirm Financial Change', required = true): any {
  return Property.Checkbox({
    displayName: label,
    description: 'Required because this action changes spend, accounting, vendor, card, bill, or transaction data.',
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
      return rampRequest(getAccessToken(context.auth), config.path(props), { query: config.query?.(props) })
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
      return rampRequest(getAccessToken(context.auth), config.path(props), {
        method: config.method,
        body: config.body?.(props),
      })
    },
  })
}

const validateConnectionAction = readAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Ramp OAuth by reading the business profile.',
  path: () => '/developer/v1/business',
})

const getBusinessAction = readAction({
  name: 'get_business',
  displayName: 'Get Business',
  description: 'Get Ramp business profile details.',
  path: () => '/developer/v1/business',
})

const getBusinessBalanceAction = readAction({
  name: 'get_business_balance',
  displayName: 'Get Business Balance',
  description: 'Get Ramp business balance information.',
  path: () => '/developer/v1/business/balance',
})

const listUsersAction = readAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Ramp users.',
  path: () => '/developer/v1/users',
  props: { query: queryProp('Supports Ramp pagination and user filters as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getUserAction = readAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Ramp user by ID.',
  path: (props) => `/developer/v1/users/${encodeSegment(props.userId, 'user ID')}`,
  props: { userId: idProp('User ID') },
})

const updateUserAction = writeAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a Ramp user.',
  method: 'PATCH',
  path: (props) => `/developer/v1/users/${encodeSegment(props.userId, 'user ID')}`,
  props: {
    userId: idProp('User ID'),
    body: bodyProp('User update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp('Confirm Custom Mutation', false),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listDepartmentsAction = readAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List Ramp departments.',
  path: () => '/developer/v1/departments',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const createDepartmentAction = writeAction({
  name: 'create_department',
  displayName: 'Create Department',
  description: 'Create a Ramp department.',
  method: 'POST',
  path: () => '/developer/v1/departments',
  props: {
    body: bodyProp('Department creation body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listLocationsAction = readAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Ramp locations.',
  path: () => '/developer/v1/locations',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const createLocationAction = writeAction({
  name: 'create_location',
  displayName: 'Create Location',
  description: 'Create a Ramp location.',
  method: 'POST',
  path: () => '/developer/v1/locations',
  props: {
    body: bodyProp('Location creation body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listCardsAction = readAction({
  name: 'list_cards',
  displayName: 'List Cards',
  description: 'List Ramp cards.',
  path: () => '/developer/v1/cards',
  props: { query: queryProp('Supports Ramp card filters and pagination as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getCardAction = readAction({
  name: 'get_card',
  displayName: 'Get Card',
  description: 'Get a Ramp card by ID.',
  path: (props) => `/developer/v1/cards/${encodeSegment(props.cardId, 'card ID')}`,
  props: { cardId: idProp('Card ID') },
})

const updateCardAction = writeAction({
  name: 'update_card',
  displayName: 'Update Card',
  description: 'Update Ramp card controls or metadata using the official update body.',
  method: 'PATCH',
  path: (props) => `/developer/v1/cards/${encodeSegment(props.cardId, 'card ID')}`,
  props: {
    cardId: idProp('Card ID'),
    body: bodyProp('Card update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp('Confirm Card Update'),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listTransactionsAction = readAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Ramp transactions. Use synced_after for incremental syncs.',
  path: () => '/developer/v1/transactions',
  props: { query: queryProp('Supports synced_after, pagination, and transaction filters as JSON.') },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getTransactionAction = readAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get a Ramp transaction by ID.',
  path: (props) => `/developer/v1/transactions/${encodeSegment(props.transactionId, 'transaction ID')}`,
  props: { transactionId: idProp('Transaction ID') },
})

const updateTransactionAction = writeAction({
  name: 'update_transaction',
  displayName: 'Update Transaction',
  description: 'Update Ramp transaction metadata, accounting fields, or sync fields using the official update body.',
  method: 'PATCH',
  path: (props) => `/developer/v1/transactions/${encodeSegment(props.transactionId, 'transaction ID')}`,
  props: {
    transactionId: idProp('Transaction ID'),
    body: bodyProp('Transaction update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp('Confirm Transaction Update'),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listReceiptsAction = readAction({
  name: 'list_receipts',
  displayName: 'List Receipts',
  description: 'List Ramp receipts.',
  path: () => '/developer/v1/receipts',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getReceiptAction = readAction({
  name: 'get_receipt',
  displayName: 'Get Receipt',
  description: 'Get a Ramp receipt by ID.',
  path: (props) => `/developer/v1/receipts/${encodeSegment(props.receiptId, 'receipt ID')}`,
  props: { receiptId: idProp('Receipt ID') },
})

const uploadReceiptAction = writeAction({
  name: 'upload_receipt',
  displayName: 'Upload Receipt',
  description: 'Upload receipt data to Ramp using the official JSON receipt upload body.',
  method: 'POST',
  path: () => '/developer/v1/receipts',
  props: {
    body: bodyProp('Receipt upload body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp('Confirm Receipt Upload'),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const listReimbursementsAction = readAction({
  name: 'list_reimbursements',
  displayName: 'List Reimbursements',
  description: 'List Ramp reimbursements.',
  path: () => '/developer/v1/reimbursements',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getReimbursementAction = readAction({
  name: 'get_reimbursement',
  displayName: 'Get Reimbursement',
  description: 'Get a Ramp reimbursement by ID.',
  path: (props) => `/developer/v1/reimbursements/${encodeSegment(props.reimbursementId, 'reimbursement ID')}`,
  props: { reimbursementId: idProp('Reimbursement ID') },
})

const listVendorsAction = readAction({
  name: 'list_vendors',
  displayName: 'List Vendors',
  description: 'List Ramp vendors.',
  path: () => '/developer/v1/vendors',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getVendorAction = readAction({
  name: 'get_vendor',
  displayName: 'Get Vendor',
  description: 'Get a Ramp vendor by ID.',
  path: (props) => `/developer/v1/vendors/${encodeSegment(props.vendorId, 'vendor ID')}`,
  props: { vendorId: idProp('Vendor ID') },
})

const createVendorAction = writeAction({
  name: 'create_vendor',
  displayName: 'Create Vendor',
  description: 'Create a Ramp vendor.',
  method: 'POST',
  path: () => '/developer/v1/vendors',
  props: {
    body: bodyProp('Vendor creation body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateVendorAction = writeAction({
  name: 'update_vendor',
  displayName: 'Update Vendor',
  description: 'Update a Ramp vendor.',
  method: 'PATCH',
  path: (props) => `/developer/v1/vendors/${encodeSegment(props.vendorId, 'vendor ID')}`,
  props: {
    vendorId: idProp('Vendor ID'),
    body: bodyProp('Vendor update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const deleteVendorAction = writeAction({
  name: 'delete_vendor',
  displayName: 'Delete Vendor',
  description: 'Delete a Ramp vendor.',
  method: 'DELETE',
  path: (props) => `/developer/v1/vendors/${encodeSegment(props.vendorId, 'vendor ID')}`,
  props: {
    vendorId: idProp('Vendor ID'),
    confirmFinancialChange: confirmProp('Confirm Vendor Deletion'),
  },
  confirmationLabel: 'Delete Vendor',
})

const listBillsAction = readAction({
  name: 'list_bills',
  displayName: 'List Bills',
  description: 'List Ramp bills.',
  path: () => '/developer/v1/bills',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getBillAction = readAction({
  name: 'get_bill',
  displayName: 'Get Bill',
  description: 'Get a Ramp bill by ID.',
  path: (props) => `/developer/v1/bills/${encodeSegment(props.billId, 'bill ID')}`,
  props: { billId: idProp('Bill ID') },
})

const createBillAction = writeAction({
  name: 'create_bill',
  displayName: 'Create Bill',
  description: 'Create a Ramp bill.',
  method: 'POST',
  path: () => '/developer/v1/bills',
  props: {
    body: bodyProp('Bill creation body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateBillAction = writeAction({
  name: 'update_bill',
  displayName: 'Update Bill',
  description: 'Update a Ramp bill.',
  method: 'PATCH',
  path: (props) => `/developer/v1/bills/${encodeSegment(props.billId, 'bill ID')}`,
  props: {
    billId: idProp('Bill ID'),
    body: bodyProp('Bill update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const deleteBillAction = writeAction({
  name: 'delete_bill',
  displayName: 'Delete Bill',
  description: 'Delete a Ramp bill using the official DELETE bill endpoint.',
  method: 'DELETE',
  path: (props) => `/developer/v1/bills/${encodeSegment(props.billId, 'bill ID')}`,
  props: {
    billId: idProp('Bill ID'),
    confirmFinancialChange: confirmProp('Confirm Bill Deletion'),
  },
  confirmationLabel: 'Delete Bill',
})

const listStatementsAction = readAction({
  name: 'list_statements',
  displayName: 'List Statements',
  description: 'List Ramp statements.',
  path: () => '/developer/v1/statements',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getStatementAction = readAction({
  name: 'get_statement',
  displayName: 'Get Statement',
  description: 'Get a Ramp statement by ID.',
  path: (props) => `/developer/v1/statements/${encodeSegment(props.statementId, 'statement ID')}`,
  props: { statementId: idProp('Statement ID') },
})

const listTransfersAction = readAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List Ramp transfer payments.',
  path: () => '/developer/v1/transfers',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getTransferAction = readAction({
  name: 'get_transfer',
  displayName: 'Get Transfer',
  description: 'Get a Ramp transfer payment by ID.',
  path: (props) => `/developer/v1/transfers/${encodeSegment(props.transferId, 'transfer ID')}`,
  props: { transferId: idProp('Transfer ID') },
})

const listAccountingConnectionsAction = readAction({
  name: 'list_accounting_connections',
  displayName: 'List Accounting Connections',
  description: 'List Ramp accounting connections.',
  path: () => '/developer/v1/accounting/all-connections',
})

const listGlAccountsAction = readAction({
  name: 'list_gl_accounts',
  displayName: 'List GL Accounts',
  description: 'List Ramp general ledger accounts.',
  path: () => '/developer/v1/accounting/accounts',
  props: { query: queryProp() },
  query: (props) => parseJsonObject(props.query, 'Query Parameters'),
})

const getGlAccountAction = readAction({
  name: 'get_gl_account',
  displayName: 'Get GL Account',
  description: 'Get a Ramp general ledger account by ID.',
  path: (props) => `/developer/v1/accounting/accounts/${encodeSegment(props.glAccountId, 'GL account ID')}`,
  props: { glAccountId: idProp('GL Account ID') },
})

const uploadGlAccountsAction = writeAction({
  name: 'upload_gl_accounts',
  displayName: 'Upload GL Accounts',
  description: 'Upload Ramp general ledger account data using the official accounting upload body.',
  method: 'POST',
  path: () => '/developer/v1/accounting/accounts',
  props: {
    body: bodyProp('GL account upload body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp('Confirm GL Account Upload'),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const updateGlAccountAction = writeAction({
  name: 'update_gl_account',
  displayName: 'Update GL Account',
  description: 'Update a Ramp general ledger account.',
  method: 'PATCH',
  path: (props) => `/developer/v1/accounting/accounts/${encodeSegment(props.glAccountId, 'GL account ID')}`,
  props: {
    glAccountId: idProp('GL Account ID'),
    body: bodyProp('GL account update body from Ramp OpenAPI.'),
    confirmFinancialChange: confirmProp(),
  },
  body: (props) => parseJsonObject(props.body, 'Body'),
})

const deleteGlAccountAction = writeAction({
  name: 'delete_gl_account',
  displayName: 'Delete GL Account',
  description: 'Delete a Ramp general ledger account.',
  method: 'DELETE',
  path: (props) => `/developer/v1/accounting/accounts/${encodeSegment(props.glAccountId, 'GL account ID')}`,
  props: {
    glAccountId: idProp('GL Account ID'),
    confirmFinancialChange: confirmProp('Confirm GL Account Deletion'),
  },
  confirmationLabel: 'Delete GL Account',
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call an official Ramp Developer API path exposed by this integration.',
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
      description: 'Relative /developer/v1 path. Query strings are not allowed; use Query Parameters.',
      required: true,
    }),
    query: queryProp(),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmFinancialChange: confirmProp(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = String(props.method ?? 'GET').toUpperCase()
    if (method !== 'GET') requireConfirmation(props.confirmFinancialChange, 'Custom Ramp mutation')
    return rampRequest(getAccessToken(context.auth), String(props.path), {
      method,
      query: parseJsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

function eventName(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const body = payload as Record<string, unknown>
  const value = body.event_type ?? body.eventType ?? body.event ?? body.type
  return typeof value === 'string' ? value : ''
}

function manualWebhookTrigger(name: string, displayName: string, expectedEvents: string[], sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: 'Receive a Ramp webhook event. Configure this trigger URL in Ramp webhook settings; this piece does not create Ramp webhooks automatically.',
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
  { event_type: 'transaction.ready_for_sync', data: { id: 'txn_123' } },
)

const transactionReadyToSyncTrigger = manualWebhookTrigger(
  'transaction_ready_to_sync',
  'Transaction Ready To Sync',
  ['transaction.ready_for_sync', 'transactions.ready_for_sync', 'TRANSACTION_READY_FOR_SYNC'],
  { event_type: 'transaction.ready_for_sync', data: { id: 'txn_123', synced_after: '2026-06-20T00:00:00Z' } },
)

const billApprovedTrigger = manualWebhookTrigger(
  'bill_approved',
  'Bill Approved',
  ['bill.approved', 'bills.approved', 'BILL_APPROVED'],
  { event_type: 'bill.approved', data: { id: 'bill_123', status: 'approved' } },
)

const reimbursementReadyForReviewTrigger = manualWebhookTrigger(
  'reimbursement_ready_for_review',
  'Reimbursement Ready For Review',
  ['reimbursement.ready_for_review', 'reimbursements.ready_for_review', 'REIMBURSEMENT_READY_FOR_REVIEW'],
  { event_type: 'reimbursement.ready_for_review', data: { id: 'reim_123' } },
)

export const ramp = createPiece({
  displayName: 'Ramp',
  description: 'Spend management, cards, bills, transactions, vendors, reimbursements, transfers, and accounting data from Ramp.',
  logoUrl: 'https://weavz.io/integrations/ramp.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: rampAuth,
  actions: [
    validateConnectionAction,
    getBusinessAction,
    getBusinessBalanceAction,
    listUsersAction,
    getUserAction,
    updateUserAction,
    listDepartmentsAction,
    createDepartmentAction,
    listLocationsAction,
    createLocationAction,
    listCardsAction,
    getCardAction,
    updateCardAction,
    listTransactionsAction,
    getTransactionAction,
    updateTransactionAction,
    listReceiptsAction,
    getReceiptAction,
    uploadReceiptAction,
    listReimbursementsAction,
    getReimbursementAction,
    listVendorsAction,
    getVendorAction,
    createVendorAction,
    updateVendorAction,
    deleteVendorAction,
    listBillsAction,
    getBillAction,
    createBillAction,
    updateBillAction,
    deleteBillAction,
    listStatementsAction,
    getStatementAction,
    listTransfersAction,
    getTransferAction,
    listAccountingConnectionsAction,
    listGlAccountsAction,
    getGlAccountAction,
    uploadGlAccountsAction,
    updateGlAccountAction,
    deleteGlAccountAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    transactionReadyToSyncTrigger,
    billApprovedTrigger,
    reimbursementReadyForReviewTrigger,
  ],
})
