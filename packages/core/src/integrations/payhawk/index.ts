import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type PayhawkAuth = {
  apiKey: string
  accountId: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://api.payhawk.io'
const MAX_TAKE = 1000

// Official Payhawk docs checked 2026-06-21:
// https://payhawk.com/help/overview-of-the-payhawk-developer-api
// https://payhawk.document360.io/llms.txt
// https://developers.payhawk.com/
// API version: Developer API v3 account resources under /api/v3/accounts/{accountId}.

export const payhawkAuth = PieceAuth.CustomAuth({
  required: true,
  description: `
## Payhawk Developer API

Create an account-scoped Payhawk API key in Settings > Integrations and copy the account ID from the Payhawk portal URL. This integration sends the key in \`X-Payhawk-ApiKey\`.

Payhawk documents a 15 requests/second API limit. Use narrow filters and pagination for exports.
`,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Account-scoped Payhawk Developer API key.',
      required: true,
    }),
    accountId: Property.ShortText({
      displayName: 'Account ID',
      description: 'Payhawk account ID from the portal URL account parameter.',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Defaults to https://api.payhawk.io.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await payhawkRequest(auth, accountPath(auth, '/expenses'), { query: { '$take': 1 } })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Payhawk API key: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): Required<PayhawkAuth> {
  const props = customAuthPropsWithLegacySecret<PayhawkAuth>(
    auth,
    secret => ({ apiKey: secret, accountId: '' }),
    'Payhawk authentication',
  )
  if (!props.apiKey?.trim()) throw new Error('Payhawk API key is required.')
  if (!props.accountId?.trim()) throw new Error('Payhawk account ID is required.')
  return {
    apiKey: props.apiKey.trim(),
    accountId: props.accountId.trim(),
    baseUrl: normalizeBaseUrl(props.baseUrl),
  }
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_BASE_URL
  const url = new URL(raw)
  if (!/^https?:$/.test(url.protocol)) throw new Error('Payhawk Base URL must use http or https.')
  return url.toString().replace(/\/$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Payhawk ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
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
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function limitTake(value: unknown): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.max(1, Math.min(MAX_TAKE, Math.trunc(number)))
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
}

function accountPath(authInput: unknown, suffix: string): string {
  const auth = getAuth(authInput)
  const normalizedSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`
  return `/api/v3/accounts/${encodeSegment(auth.accountId, 'account ID')}${normalizedSuffix}`
}

function normalizePath(path: string): string {
  if (/^https?:\/\//i.test(path)) throw new Error('Payhawk API path must be relative.')
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized.includes('\\') || normalized.includes('?') || normalized.includes('#') || normalized.split('/').includes('..') || /%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('Payhawk API path must not contain query strings, fragments, traversal, or backslashes.')
  }
  if (!/^\/api\/v3\/accounts\/[^/]+\/(?:expenses|fund-accounts|suppliers|custom-fields|group-custom-fields|webhook-subscriptions|purchase-orders|expense-reports)(?:\/|$)/.test(normalized)) {
    throw new Error('Payhawk API path is outside the exposed account spend resources.')
  }
  return normalized
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error ?? (payload as JsonObject).detail
  return typeof value === 'string' && value ? value : fallback
}

async function payhawkRequest(
  authInput: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = options.method ?? 'GET'
  const url = new URL(`${auth.baseUrl}${normalizePath(path)}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Payhawk-ApiKey': auth.apiKey,
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Payhawk API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function queryProps(description = 'Optional Payhawk query filters as a JSON object.') {
  return {
    skip: Property.Number({ displayName: 'Skip', description: 'Maps to $skip.', required: false }),
    take: Property.Number({ displayName: 'Take', description: 'Maps to $take. Maximum 1000.', required: false, defaultValue: 100 }),
    filter: Property.Json({ displayName: 'Filter', description: 'Maps to $filter.', required: false }),
    orderBy: Property.Json({ displayName: 'Order By', description: 'Maps to orderBy.', required: false }),
    extraQuery: Property.Json({ displayName: 'Extra Query', description, required: false }),
  }
}

function queryFromProps(props: JsonObject): JsonObject {
  return cleanObject({
    ...parseJsonObject(props.extraQuery, 'Extra Query'),
    '$skip': props.skip,
    '$take': limitTake(props.take),
    '$filter': hasValue(props.filter) ? parseJsonObject(props.filter, 'Filter') : undefined,
    orderBy: hasValue(props.orderBy) ? parseJsonObject(props.orderBy, 'Order By') : undefined,
  })
}

function idProp(displayName: string) {
  return Property.ShortText({ displayName, required: true })
}

function bodyProp(description: string) {
  return Property.Json({ displayName: 'Body', description, required: true })
}

function confirmProp(label = 'Confirm Financial Change') {
  return Property.Checkbox({
    displayName: label,
    description: 'Required because this action creates, updates, deletes, or changes financial spend data.',
    required: true,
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
  suffix: (props: JsonObject) => string
  props?: Record<string, any>
  query?: (props: JsonObject) => JsonObject | undefined
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      return payhawkRequest(context.auth, accountPath(context.auth, config.suffix(props)), { query: config.query?.(props) })
    },
  })
}

function writeAction(config: {
  name: string
  displayName: string
  description: string
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  suffix: (props: JsonObject) => string
  props: Record<string, any>
  body?: (props: JsonObject) => unknown
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props,
    async run(context) {
      const props = context.propsValue as JsonObject
      requireConfirmation(props.confirmFinancialChange, config.displayName)
      return payhawkRequest(context.auth, accountPath(context.auth, config.suffix(props)), {
        method: config.method,
        body: config.body?.(props),
      })
    },
  })
}

const listExpensesAction = readAction({
  name: 'list_expenses',
  displayName: 'List Expenses',
  description: 'List Payhawk expenses with paging, filters, and ordering.',
  suffix: () => '/expenses',
  props: queryProps('Use for Payhawk-supported expense query options.'),
  query: queryFromProps,
})

const getExpenseAction = readAction({
  name: 'get_expense',
  displayName: 'Get Expense',
  description: 'Get a Payhawk expense by ID.',
  suffix: props => `/expenses/${encodeSegment(props.expenseId, 'expense ID')}`,
  props: { expenseId: idProp('Expense ID') },
})

const getExpenseWorkflowAction = readAction({
  name: 'get_expense_workflow',
  displayName: 'Get Expense Workflow',
  description: 'Get approval workflow details for a Payhawk expense.',
  suffix: props => `/expenses/${encodeSegment(props.expenseId, 'expense ID')}/workflow`,
  props: { expenseId: idProp('Expense ID') },
})

const createExpenseAction = writeAction({
  name: 'create_expense',
  displayName: 'Create Expense',
  description: 'Create a Payhawk bill, reimbursable, or cash expense. Per diem and mileage expenses are not supported by Payhawk API docs.',
  method: 'POST',
  suffix: () => '/expenses',
  props: {
    body: bodyProp('Official Payhawk create expense body.'),
    confirmFinancialChange: confirmProp('Confirm Expense Creation'),
  },
  body: props => parseJsonObject(props.body, 'Body'),
})

const updateExpenseAction = writeAction({
  name: 'update_expense',
  displayName: 'Update Expense',
  description: 'Update a Payhawk expense using the official API body.',
  method: 'PATCH',
  suffix: props => `/expenses/${encodeSegment(props.expenseId, 'expense ID')}`,
  props: {
    expenseId: idProp('Expense ID'),
    body: bodyProp('Official Payhawk expense update body.'),
    confirmFinancialChange: confirmProp('Confirm Expense Update'),
  },
  body: props => parseJsonObject(props.body, 'Body'),
})

const deleteExpenseAction = writeAction({
  name: 'delete_expense',
  displayName: 'Delete Expense',
  description: 'Delete a Payhawk expense. Payhawk notes paid expenses cannot be deleted.',
  method: 'DELETE',
  suffix: props => `/expenses/${encodeSegment(props.expenseId, 'expense ID')}`,
  props: {
    expenseId: idProp('Expense ID'),
    confirmFinancialChange: confirmProp('Confirm Expense Delete'),
  },
})

const listSuppliersAction = readAction({
  name: 'list_suppliers',
  displayName: 'List Suppliers',
  description: 'List Payhawk suppliers.',
  suffix: () => '/suppliers',
  props: queryProps('Use for Payhawk-supported supplier query options.'),
  query: queryFromProps,
})

const getSupplierAction = readAction({
  name: 'get_supplier',
  displayName: 'Get Supplier',
  description: 'Get a Payhawk supplier by ID.',
  suffix: props => `/suppliers/${encodeSegment(props.supplierId, 'supplier ID')}`,
  props: { supplierId: idProp('Supplier ID') },
})

const createSupplierAction = writeAction({
  name: 'create_supplier',
  displayName: 'Create Supplier',
  description: 'Create a Payhawk supplier.',
  method: 'POST',
  suffix: () => '/suppliers',
  props: {
    body: bodyProp('Official Payhawk supplier create body.'),
    confirmFinancialChange: confirmProp('Confirm Supplier Creation'),
  },
  body: props => parseJsonObject(props.body, 'Body'),
})

const updateSupplierAction = writeAction({
  name: 'update_supplier',
  displayName: 'Update Supplier',
  description: 'Update a Payhawk supplier.',
  method: 'PATCH',
  suffix: props => `/suppliers/${encodeSegment(props.supplierId, 'supplier ID')}`,
  props: {
    supplierId: idProp('Supplier ID'),
    body: bodyProp('Official Payhawk supplier update body.'),
    confirmFinancialChange: confirmProp('Confirm Supplier Update'),
  },
  body: props => parseJsonObject(props.body, 'Body'),
})

const listFundAccountsAction = readAction({
  name: 'list_fund_accounts',
  displayName: 'List Fund Accounts',
  description: 'List Payhawk fund accounts.',
  suffix: () => '/fund-accounts',
  props: queryProps('Use for Payhawk-supported fund account query options.'),
  query: queryFromProps,
})

const getBankStatementAction = readAction({
  name: 'get_bank_statement',
  displayName: 'Get Bank Statement',
  description: 'Get bank statement lines for a Payhawk fund account.',
  suffix: props => `/fund-accounts/${encodeSegment(props.fundAccountId, 'fund account ID')}/bank-statement`,
  props: {
    fundAccountId: idProp('Fund Account ID'),
    ...queryProps('Use date filters and Payhawk-supported bank statement options.'),
  },
  query: queryFromProps,
})

const listCustomFieldsAction = readAction({
  name: 'list_custom_fields',
  displayName: 'List Custom Fields',
  description: 'List Payhawk custom fields.',
  suffix: () => '/custom-fields',
  props: queryProps('Use for Payhawk-supported custom field query options.'),
  query: queryFromProps,
})

const createCustomFieldAction = writeAction({
  name: 'create_custom_field',
  displayName: 'Create Custom Field',
  description: 'Create a Payhawk custom field.',
  method: 'POST',
  suffix: () => '/custom-fields',
  props: {
    body: bodyProp('Official Payhawk custom field create body.'),
    confirmFinancialChange: confirmProp('Confirm Custom Field Creation'),
  },
  body: props => parseJsonObject(props.body, 'Body'),
})

const deleteCustomFieldAction = writeAction({
  name: 'delete_custom_field',
  displayName: 'Delete Custom Field',
  description: 'Delete a Payhawk custom field. Existing expenses are not updated automatically by Payhawk.',
  method: 'DELETE',
  suffix: props => `/custom-fields/${encodeSegment(props.customFieldId, 'custom field ID')}`,
  props: {
    customFieldId: idProp('Custom Field ID'),
    confirmFinancialChange: confirmProp('Confirm Custom Field Delete'),
  },
})

const listWebhookSubscriptionsAction = readAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Payhawk webhook subscriptions for the account.',
  suffix: () => '/webhook-subscriptions',
  props: queryProps('Use for Payhawk-supported webhook subscription query options.'),
  query: queryFromProps,
})

const createWebhookSubscriptionAction = writeAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a Payhawk webhook subscription for a callback URL and event type.',
  method: 'POST',
  suffix: () => '/webhook-subscriptions',
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'For example expense.created or supplier.updated.', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
    confirmFinancialChange: confirmProp('Confirm Webhook Subscription Creation'),
  },
  body: props => cleanObject({
    ...parseJsonObject(props.body, 'Additional Body Fields'),
    eventType: props.eventType,
    callbackUrl: props.callbackUrl,
  }),
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a constrained Payhawk account spend API path.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Relative path under /api/v3/accounts/{accountId}/..., for example /api/v3/accounts/acct/expenses.',
      required: true,
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET').toUpperCase()
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && props.confirmMutation !== true) {
      throw new Error('Custom Payhawk mutations require confirmation.')
    }
    return payhawkRequest(context.auth, normalizePath(String(props.path)), {
      method,
      query: parseJsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

function payhawkWebhookTrigger(name: string, displayName: string, eventType?: string) {
  return createTrigger({
    name,
    displayName,
    description: eventType
      ? `Receive Payhawk ${eventType} webhook events. Configure the callback URL in Payhawk.`
      : 'Receive any Payhawk webhook event. Configure the callback URL in Payhawk.',
    type: TriggerStrategy.WEBHOOK,
    props: {},
    sampleData: {
      eventType: eventType ?? 'expense.created',
      id: 'evt_123',
      data: { id: 'expense_123' },
    },
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const payload = context.payload.body as JsonObject
      if (eventType && payload?.eventType && payload.eventType !== eventType) return []
      return [payload]
    },
  })
}

export const payhawk = createPiece({
  displayName: 'Payhawk',
  description: 'Manage Payhawk expenses, suppliers, fund accounts, custom fields, and webhook subscriptions.',
  auth: payhawkAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/payhawk.png',
  categories: [PieceCategory.ACCOUNTING],
  authors: ['weavz'],
  actions: [
    listExpensesAction,
    getExpenseAction,
    getExpenseWorkflowAction,
    createExpenseAction,
    updateExpenseAction,
    deleteExpenseAction,
    listSuppliersAction,
    getSupplierAction,
    createSupplierAction,
    updateSupplierAction,
    listFundAccountsAction,
    getBankStatementAction,
    listCustomFieldsAction,
    createCustomFieldAction,
    deleteCustomFieldAction,
    listWebhookSubscriptionsAction,
    createWebhookSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [
    payhawkWebhookTrigger('webhook_event', 'Webhook Event'),
    payhawkWebhookTrigger('expense_created', 'Expense Created', 'expense.created'),
    payhawkWebhookTrigger('expense_approved', 'Expense Approved', 'expense.approved'),
    payhawkWebhookTrigger('supplier_updated', 'Supplier Updated', 'supplier.updated'),
    payhawkWebhookTrigger('payment_settled', 'Payment Settled', 'payment.settled'),
  ],
})
