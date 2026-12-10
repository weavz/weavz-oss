import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type GrasshopperBankAuth = {
  apiKeyId: string
  apiKeyValue: string
  apiBaseUrl?: string
  validationAccountId?: string
  extraHeaders?: string | Record<string, unknown>
}

type GrasshopperBankContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const API_BASE_URL = 'https://api.grasshopper.bank'

const authMarkdown = `
## Grasshopper Bank setup

Grasshopper Bank API Banking uses HTTP Basic auth with an API key ID and API key value.

The public Grasshopper pages expose examples for ACH, account transfers, account balances, account transactions, bill pay, and BaaS check deposit. Weavz only implements those source-visible endpoints and does not use unrelated Grasshopper Labs APIs.
`

export const grasshopperBankAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKeyId: PieceAuth.SecretText({
      displayName: 'API Key ID',
      required: true,
    }),
    apiKeyValue: PieceAuth.SecretText({
      displayName: 'API Key Value',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Defaults to https://api.grasshopper.bank.',
      required: false,
    }),
    validationAccountId: Property.ShortText({
      displayName: 'Validation Account ID',
      description: 'Optional account ID used to validate credentials with GET /account/{account_id}.',
      required: false,
    }),
    extraHeaders: Property.LongText({
      displayName: 'Extra Headers',
      description: 'Optional JSON object string of additional headers required by a Grasshopper partner proxy.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      if (connection.validationAccountId) {
        await grasshopperRequest(connection, 'GET', `/account/${encodeSegment(connection.validationAccountId)}`)
      }
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Grasshopper Bank credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): GrasshopperBankAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: GrasshopperBankAuth }).props
    : auth as GrasshopperBankAuth | undefined
  if (!value?.apiKeyId || !value.apiKeyValue) throw new Error('Grasshopper Bank API key ID and API key value are required.')
  return value
}

function apiBaseUrl(auth: GrasshopperBankAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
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

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const joined = value.filter(hasValue).map(String).join(',')
      if (joined) query.set(key, joined)
      continue
    }
    query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function parseExtraHeaders(value: unknown): Record<string, string> {
  const parsed = typeof value === 'string' && value.trim()
    ? objectValue(JSON.parse(value))
    : objectValue(value)
  const headers: Record<string, string> = {}
  for (const [key, headerValue] of Object.entries(parsed ?? {})) {
    if (!hasValue(headerValue)) continue
    headers[key] = String(headerValue)
  }
  return headers
}

function basicToken(auth: GrasshopperBankAuth): string {
  return btoa(`${auth.apiKeyId}:${auth.apiKeyValue}`)
}

function requestHeaders(auth: GrasshopperBankAuth, method: string): Record<string, string> {
  return {
    Accept: 'application/json',
    Authorization: `Basic ${basicToken(auth)}`,
    ...parseExtraHeaders(auth.extraHeaders),
    ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
  }
}

async function grasshopperRequest(
  auth: GrasshopperBankAuth,
  method: string,
  path: string,
  options: {
    queryParams?: Record<string, unknown>
    body?: unknown
  } = {},
) {
  if (!path.startsWith('/')) throw new Error('Grasshopper Bank API path must start with /')
  let requestBody: BodyInit | undefined
  if (method !== 'GET' && method !== 'DELETE') requestBody = JSON.stringify(options.body ?? {})

  const response = await fetch(`${apiBaseUrl(auth)}${appendQuery(path, options.queryParams)}`, {
    method,
    headers: requestHeaders(auth, method),
    ...(requestBody === undefined ? {} : { body: requestBody }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Grasshopper Bank API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function extractTransactions(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(value)
  for (const key of ['transactions', 'transaction', 'accountTransactions', 'items', 'data']) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return object ? [object] : []
}

function transactionId(transaction: Record<string, unknown>): string {
  return String(
    transaction.transaction_id
      ?? transaction.transactionId
      ?? transaction.id
      ?? transaction.trace_id
      ?? transaction.traceId
      ?? transaction.reference
      ?? JSON.stringify(transaction),
  )
}

function transactionMarker(transaction: Record<string, unknown>): string {
  return JSON.stringify({
    postedAt: transaction.posted_at ?? transaction.postedAt ?? transaction.created_at ?? transaction.date,
    amount: transaction.amount,
    status: transaction.status,
    description: transaction.description ?? transaction.memo,
  })
}

function accountMarker(account: Record<string, unknown>): string {
  const balances = objectValue(account.balances) ?? objectValue(account.balance)
  return JSON.stringify({
    balances,
    available: account.available_balance ?? account.availableBalance,
    current: account.current_balance ?? account.currentBalance,
    ledger: account.ledger_balance ?? account.ledgerBalance,
    status: account.status,
  })
}

async function pollNewTransactions(
  context: GrasshopperBankContext,
  currentItems: Record<string, unknown>[],
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get('transactionState')) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = transactionId(item)
    const marker = transactionMarker(item)
    next[id] = marker
    if (!previous[id]) events.push({ ...item, _dedupe_key: `grasshopper-bank-transaction:${id}:${marker}` })
  }

  await context.store.put('transactionState', { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

async function pollAccountChange(
  context: GrasshopperBankContext,
  account: Record<string, unknown>,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get('accountBalanceState')) ?? {}
  const id = String(account.account_id ?? account.accountId ?? context.propsValue.accountId)
  const marker = accountMarker(account)
  await context.store.put('accountBalanceState', { ...previous, [id]: marker })
  if (!previous[id] || previous[id] === marker) return []
  return [{ ...account, _dedupe_key: `grasshopper-bank-account:${id}:${marker}` }]
}

function requireFundsMovementConfirmation(value: unknown) {
  if (value !== true) throw new Error('Grasshopper Bank funds movement requires confirmFundsMovement=true.')
}

function httpMethodOptions() {
  return {
    options: [
      { label: 'GET', value: 'GET' },
      { label: 'POST', value: 'POST' },
      { label: 'PUT', value: 'PUT' },
      { label: 'PATCH', value: 'PATCH' },
      { label: 'DELETE', value: 'DELETE' },
    ],
  }
}

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Retrieve source-visible Grasshopper account balance/details by account ID',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string }
    return grasshopperRequest(getAuth(context.auth), 'GET', `/account/${encodeSegment(props.accountId)}`)
  },
})

const listAccountTransactionsAction = createAction({
  name: 'list_account_transactions',
  displayName: 'List Account Transactions',
  description: 'Retrieve account transactions from the source-visible Grasshopper transaction endpoint',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', description: 'Optional query parameters supported by your Grasshopper API agreement.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return grasshopperRequest(getAuth(context.auth), 'GET', `/account/${encodeSegment(String(props.accountId))}/transaction`, {
      queryParams: objectValue(props.queryParams),
    })
  },
})

const createAchAction = createAction({
  name: 'create_ach',
  displayName: 'Create ACH',
  description: 'Create an ACH request with the official /ach endpoint. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'ACH Body', description: 'Official Grasshopper ACH payload.', required: true }),
    confirmFundsMovement: Property.Checkbox({
      displayName: 'Confirm Funds Movement',
      description: 'Must be checked to submit ACH requests.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return grasshopperRequest(getAuth(context.auth), 'POST', '/ach', { body: objectValue(props.body) ?? props.body })
  },
})

const createAccountTransferAction = createAction({
  name: 'create_account_transfer',
  displayName: 'Create Account Transfer',
  description: 'Create a transfer between Grasshopper accounts using the source-visible /ach endpoint. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transfer Body', description: 'Official transfer payload supplied by Grasshopper.', required: true }),
    confirmFundsMovement: Property.Checkbox({
      displayName: 'Confirm Funds Movement',
      description: 'Must be checked to submit transfer requests.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return grasshopperRequest(getAuth(context.auth), 'POST', '/ach', { body: objectValue(props.body) ?? props.body })
  },
})

const createBillPaymentAction = createAction({
  name: 'create_bill_payment',
  displayName: 'Create Bill Payment',
  description: 'Create a Grasshopper bill payment. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Bill Payment Body', description: 'Official Grasshopper billpay payment payload.', required: true }),
    confirmFundsMovement: Property.Checkbox({
      displayName: 'Confirm Funds Movement',
      description: 'Must be checked to submit bill payments.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return grasshopperRequest(getAuth(context.auth), 'POST', '/billpay/payment', { body: objectValue(props.body) ?? props.body })
  },
})

const createCheckDepositAction = createAction({
  name: 'create_check_deposit',
  displayName: 'Create Check Deposit',
  description: 'Submit a Grasshopper BaaS check-deposit request. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Check Deposit Body', description: 'Official Grasshopper check_deposit payload.', required: true }),
    confirmFundsMovement: Property.Checkbox({
      displayName: 'Confirm Funds Movement',
      description: 'Must be checked to submit check deposits.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireFundsMovementConfirmation(props.confirmFundsMovement)
    return grasshopperRequest(getAuth(context.auth), 'POST', '/check_deposit', { body: objectValue(props.body) ?? props.body })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Send a custom request to the Grasshopper Bank API base URL',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: httpMethodOptions() }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the API base URL, for example /account/{account_id}.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmFundsMovement: Property.Checkbox({
      displayName: 'Confirm Funds Movement',
      description: 'Required for any custom non-GET request.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = String(props.method || 'GET').toUpperCase()
    if (method !== 'GET') requireFundsMovementConfirmation(props.confirmFundsMovement)
    return grasshopperRequest(getAuth(context.auth), method, String(props.path), {
      queryParams: objectValue(props.queryParams),
      body: objectValue(props.body) ?? props.body,
    })
  },
})

const newAccountTransactionTrigger = createTrigger({
  name: 'new_account_transaction',
  displayName: 'New Account Transaction',
  description: 'Poll for new Grasshopper account transactions',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  sampleData: { transaction_id: 'txn_123', amount: '100.00', status: 'posted' },
  async onEnable(context) {
    await context.store.put('transactionState', {})
  },
  async onDisable(context) {
    await context.store.delete('transactionState')
  },
  async run(context) {
    const ctx = context as unknown as GrasshopperBankContext
    const response = await grasshopperRequest(getAuth(ctx.auth), 'GET', `/account/${encodeSegment(String(ctx.propsValue.accountId))}/transaction`, {
      queryParams: objectValue(ctx.propsValue.queryParams),
    })
    return pollNewTransactions(ctx, extractTransactions(response))
  },
})

const accountBalanceChangedTrigger = createTrigger({
  name: 'account_balance_changed',
  displayName: 'Account Balance Changed',
  description: 'Poll for account balance/detail changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  sampleData: { account_id: 'acct_123', current_balance: '5000.00', available_balance: '4500.00' },
  async onEnable(context) {
    await context.store.put('accountBalanceState', {})
  },
  async onDisable(context) {
    await context.store.delete('accountBalanceState')
  },
  async run(context) {
    const ctx = context as unknown as GrasshopperBankContext
    const response = await grasshopperRequest(getAuth(ctx.auth), 'GET', `/account/${encodeSegment(String(ctx.propsValue.accountId))}`)
    const account = objectValue(response) ?? {}
    return pollAccountChange(ctx, account)
  },
})

export const grasshopperBank = createPiece({
  displayName: 'Grasshopper Bank',
  description: 'Access source-visible Grasshopper Bank account, transaction, ACH, bill pay, and BaaS check-deposit APIs',
  logoUrl: 'https://www.grasshopper.bank/favicon.ico',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PAYMENT_PROCESSING],
  auth: grasshopperBankAuth,
  actions: [
    getAccountAction,
    listAccountTransactionsAction,
    createAchAction,
    createAccountTransferAction,
    createBillPaymentAction,
    createCheckDepositAction,
    customApiCallAction,
  ],
  triggers: [
    newAccountTransactionTrigger,
    accountBalanceChangedTrigger,
  ],
})
