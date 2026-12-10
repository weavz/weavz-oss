import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://secure.qgiv.com/admin/api'

function appendPackage(body: URLSearchParams, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') body.set('package', typeof value === 'string' ? value : JSON.stringify(value))
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function qgivRequest(auth: unknown, path: string, requestPackage?: unknown) {
  const body = new URLSearchParams()
  body.set('token', secretTextValue(auth, 'Qgiv API token'))
  appendPackage(body, requestPackage)
  const response = await fetch(`${BASE_URL}${path}.json`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Qgiv API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function packageProp(required = false) {
  return Property.Json({ displayName: 'Package', description: 'Optional Qgiv JSON package payload for filters or updates.', required })
}

function readAction(name: string, displayName: string, path: (props: JsonObject) => string, description: string, props: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...props,
      requestPackage: packageProp(false),
    },
    async run(context) {
      const values = context.propsValue as JsonObject
      return qgivRequest(context.auth, path(values), values.requestPackage)
    },
  })
}

const listRecentTransactionsAction = readAction('list_recent_transactions', 'List Recent Transactions', (props) => `/reporting/transactions/last/${Number(props.limit ?? 25)}`, 'List the last Qgiv/Bloomerang Fundraising transactions.', {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
})
const listRecurringAction = readAction('list_recurring_transactions', 'List Recurring Transactions', () => '/reporting/recurring/list', 'List recurring transactions.')
const listStatementsAction = readAction('list_statements', 'List Statements', () => '/reporting/statements/list', 'List statements.')
const getStatementAction = readAction('get_statement', 'Get Statement', (props) => `/reporting/statements/${encodeURIComponent(String(props.statementId))}`, 'Get one statement.', {
  statementId: Property.ShortText({ displayName: 'Statement ID', required: true }),
})
const latestStatementsAction = readAction('list_latest_statements', 'List Latest Statements', () => '/reporting/statements/latest', 'List latest statements.')
const listRefundsAction = readAction('list_refunds', 'List Refunds', () => '/reporting/refunds/list', 'List Qgiv refunds where the account token permits reporting access.')
const listP2pRegistrationsAction = readAction('list_peer_to_peer_registrations', 'List Peer-to-Peer Registrations', () => '/reporting/peer-to-peer-registrations/list', 'List peer-to-peer registrations.')
const getAccountSettingsAction = readAction('get_account_settings', 'Get Account Settings', () => '/account/settings', 'Read Qgiv account settings.')

const updateAccountSettingsAction = createAction({
  name: 'update_account_settings',
  displayName: 'Update Account Settings',
  description: 'Update Qgiv account settings using the official JSON package shape.',
  requireAuth: true,
  props: {
    requestPackage: packageProp(true),
  },
  async run(context) {
    const props = context.propsValue as { requestPackage: JsonObject }
    return qgivRequest(context.auth, '/account/settings', props.requestPackage)
  },
})

const newTransactionTrigger = createTrigger({
  name: 'new_transaction',
  displayName: 'New Transaction',
  description: 'Poll recent Qgiv/Bloomerang Fundraising transactions and emit newly seen transaction IDs.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Recent Transaction Limit', required: false, defaultValue: 25 }),
  },
  sampleData: {},
  async onEnable(context) {
    const props = context.propsValue as { limit?: number }
    const result = await qgivRequest(context.auth, `/reporting/transactions/last/${props.limit ?? 25}`)
    const ids = transactionItems(result).map(transactionId).filter(Boolean)
    await context.store.put('qgivSeenTransactionIds', ids)
  },
  async onDisable(context) {
    await context.store.delete('qgivSeenTransactionIds')
  },
  async run(context) {
    const props = context.propsValue as { limit?: number }
    const result = await qgivRequest(context.auth, `/reporting/transactions/last/${props.limit ?? 25}`)
    const items = transactionItems(result)
    const previous = (await context.store.get<string[]>('qgivSeenTransactionIds')) ?? []
    const previousSet = new Set(previous)
    const nextIds = items.map(transactionId).filter(Boolean)
    await context.store.put('qgivSeenTransactionIds', nextIds)
    return items.filter((item) => {
      const id = transactionId(item)
      return id && !previousSet.has(id)
    })
  },
})

function transactionItems(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const transactions = (value as JsonObject).transactions
  if (Array.isArray(transactions)) return transactions.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  if (transactions && typeof transactions === 'object' && !Array.isArray(transactions)) {
    const transaction = (transactions as JsonObject).transaction
    if (Array.isArray(transaction)) return transaction.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
    if (transaction && typeof transaction === 'object' && !Array.isArray(transaction)) return [transaction as JsonObject]
  }
  return []
}

function transactionId(item: JsonObject): string {
  return String(item.id ?? item.transactionId ?? item.transId ?? '')
}

export const qgiv = createPiece({
  displayName: 'Bloomerang Fundraising (Qgiv)',
  description: 'Qgiv/Bloomerang Fundraising forms and reporting API for nonprofit transactions, recurring gifts, refunds, and statements.',
  logoUrl: 'https://weavz.io/integrations/qgiv.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Qgiv/Bloomerang Fundraising API token associated with one or more forms.',
    required: true,
  }),
  actions: [
    listRecentTransactionsAction,
    listRecurringAction,
    listStatementsAction,
    getStatementAction,
    latestStatementsAction,
    listRefundsAction,
    listP2pRegistrationsAction,
    getAccountSettingsAction,
    updateAccountSettingsAction,
  ],
  triggers: [newTransactionTrigger],
})
