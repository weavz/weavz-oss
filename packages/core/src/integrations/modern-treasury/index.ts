import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type ModernTreasuryAuth = {
  organizationId: string
  apiKey: string
}

function mtAuth(auth: unknown): ModernTreasuryAuth {
  const value = customAuthProps<ModernTreasuryAuth>(auth, 'Modern Treasury authentication')
  if (!value.organizationId || !value.apiKey) throw new Error('Modern Treasury organization ID and API key are required.')
  return value
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function mtRequest(authValue: ModernTreasuryAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`https://app.moderntreasury.com/api${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${authValue.organizationId}:${authValue.apiKey}`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Modern Treasury API error (${response.status}): ${text}`)
  return data
}

const listPaymentOrders = createAction({
  name: 'list_payment_orders',
  displayName: 'List Payment Orders',
  description: 'List Modern Treasury payment orders with narrow filters for reconciliation.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      options: { options: [{ label: 'Credit', value: 'credit' }, { label: 'Debit', value: 'debit' }] },
    }),
    originatingAccountId: Property.ShortText({ displayName: 'Originating Account ID', required: false }),
    counterpartyId: Property.ShortText({ displayName: 'Counterparty ID', required: false }),
    afterCursor: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'status', props.status)
    add(params, 'direction', props.direction)
    add(params, 'originating_account_id', props.originatingAccountId)
    add(params, 'counterparty_id', props.counterpartyId)
    add(params, 'after_cursor', props.afterCursor)
    add(params, 'per_page', Math.min(Math.max(Math.floor(Number(props.perPage ?? 25)), 1), 100))
    return mtRequest(mtAuth(context.auth), `/payment_orders${query(params)}`)
  },
})

const getPaymentOrder = createAction({
  name: 'get_payment_order',
  displayName: 'Get Payment Order',
  description: 'Get one Modern Treasury payment order by ID.',
  requireAuth: true,
  props: { paymentOrderId: Property.ShortText({ displayName: 'Payment Order ID', required: true }) },
  async run(context) {
    const { paymentOrderId } = context.propsValue as { paymentOrderId: string }
    return mtRequest(mtAuth(context.auth), `/payment_orders/${encodeURIComponent(paymentOrderId)}`)
  },
})

const createPaymentOrder = createAction({
  name: 'create_payment_order',
  displayName: 'Create Payment Order',
  description: 'Create a Modern Treasury payment order. Requires explicit direction, type, amount, account IDs, and currency.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Payment Type',
      required: true,
      options: { options: ['ach', 'wire', 'book', 'rtp', 'check', 'eft', 'sepa', 'bacs'].map((value) => ({ label: value.toUpperCase(), value })) },
    }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: true,
      options: { options: [{ label: 'Credit - send funds', value: 'credit' }, { label: 'Debit - pull funds', value: 'debit' }] },
    }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the smallest currency unit.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    originatingAccountId: Property.ShortText({ displayName: 'Originating Account ID', required: true }),
    receivingAccountId: Property.ShortText({ displayName: 'Receiving Account ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    statementDescriptor: Property.ShortText({ displayName: 'Statement Descriptor', required: false }),
    effectiveDate: Property.ShortText({ displayName: 'Effective Date', description: 'Optional YYYY-MM-DD.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return mtRequest(mtAuth(context.auth), '/payment_orders', 'POST', {
      type: props.type,
      direction: props.direction,
      amount: props.amount,
      currency: props.currency,
      originating_account_id: props.originatingAccountId,
      receiving_account_id: props.receivingAccountId,
      description: props.description,
      statement_descriptor: props.statementDescriptor,
      effective_date: props.effectiveDate,
      metadata: props.metadata,
    })
  },
})

const updatePaymentOrder = createAction({
  name: 'update_payment_order',
  displayName: 'Update Payment Order',
  description: 'Update mutable fields on a Modern Treasury payment order before processing constraints prevent changes.',
  requireAuth: true,
  props: {
    paymentOrderId: Property.ShortText({ displayName: 'Payment Order ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    statementDescriptor: Property.ShortText({ displayName: 'Statement Descriptor', required: false }),
  },
  async run(context) {
    const { paymentOrderId, description, metadata, statementDescriptor } = context.propsValue as {
      paymentOrderId: string
      description?: string
      metadata?: unknown
      statementDescriptor?: string
    }
    return mtRequest(mtAuth(context.auth), `/payment_orders/${encodeURIComponent(paymentOrderId)}`, 'PATCH', {
      description,
      metadata,
      statement_descriptor: statementDescriptor,
    })
  },
})

const listCounterparties = createAction({
  name: 'list_counterparties',
  displayName: 'List Counterparties',
  description: 'List Modern Treasury counterparties with cursor pagination.',
  requireAuth: true,
  props: {
    afterCursor: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as { afterCursor?: string; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'after_cursor', props.afterCursor)
    add(params, 'per_page', Math.min(Math.max(Math.floor(props.perPage ?? 25), 1), 100))
    return mtRequest(mtAuth(context.auth), `/counterparties${query(params)}`)
  },
})

const createCounterparty = createAction({
  name: 'create_counterparty',
  displayName: 'Create Counterparty',
  description: 'Create a Modern Treasury counterparty record.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const { name, email, metadata } = context.propsValue as { name: string; email?: string; metadata?: unknown }
    return mtRequest(mtAuth(context.auth), '/counterparties', 'POST', { name, email, metadata })
  },
})

const listInternalAccounts = createAction({
  name: 'list_internal_accounts',
  displayName: 'List Internal Accounts',
  description: 'List Modern Treasury internal accounts available for payment origination and reconciliation.',
  requireAuth: true,
  props: {
    afterCursor: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as { afterCursor?: string; perPage?: number }
    const params = new URLSearchParams()
    add(params, 'after_cursor', props.afterCursor)
    add(params, 'per_page', Math.min(Math.max(Math.floor(props.perPage ?? 25), 1), 100))
    return mtRequest(mtAuth(context.auth), `/internal_accounts${query(params)}`)
  },
})

const listLedgerTransactions = createAction({
  name: 'list_ledger_transactions',
  displayName: 'List Ledger Transactions',
  description: 'List Modern Treasury ledger transactions with optional ledger account and ledgerable filters.',
  requireAuth: true,
  props: {
    ledgerAccountId: Property.ShortText({ displayName: 'Ledger Account ID', required: false }),
    ledgerableId: Property.ShortText({ displayName: 'Ledgerable ID', required: false }),
    ledgerableType: Property.ShortText({ displayName: 'Ledgerable Type', required: false }),
    afterCursor: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'ledger_account_id', props.ledgerAccountId)
    add(params, 'ledgerable_id', props.ledgerableId)
    add(params, 'ledgerable_type', props.ledgerableType)
    add(params, 'after_cursor', props.afterCursor)
    add(params, 'per_page', Math.min(Math.max(Math.floor(Number(props.perPage ?? 25)), 1), 100))
    return mtRequest(mtAuth(context.auth), `/ledger_transactions${query(params)}`)
  },
})

const paymentOrderUpdated = createTrigger({
  name: 'payment_order_updated',
  displayName: 'Payment Order Updated',
  description: 'Poll recent Modern Treasury payment orders after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { status: Property.ShortText({ displayName: 'Status', required: false }) },
  sampleData: { id: 'payment-order-id', status: 'approved' },
  async onEnable(context) {
    await context.store.put('lastSeenAt', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastSeenAt')
  },
  async run(context) {
    const lastSeenAt = (await context.store.get('lastSeenAt')) as string | null
    const now = new Date().toISOString()
    const { status } = context.propsValue as { status?: string }
    const params = new URLSearchParams({ per_page: '50' })
    add(params, 'status', status)
    const data = await mtRequest(mtAuth(context.auth), `/payment_orders${query(params)}`) as Array<Record<string, unknown>>
    await context.store.put('lastSeenAt', now)
    return Array.isArray(data) ? data.filter((row) => typeof row.updated_at !== 'string' || row.updated_at > (lastSeenAt ?? '')) : []
  },
})

export const modernTreasury = createPiece({
  displayName: 'Modern Treasury',
  description: 'Payment operations, counterparties, internal accounts, ledgers, and reconciliation.',
  logoUrl: 'https://weavz.io/integrations/modern-treasury.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Modern Treasury API Key',
    description: 'HTTP Basic credentials using organization ID as username and API key as password.',
    required: true,
    props: {
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listPaymentOrders, getPaymentOrder, createPaymentOrder, updatePaymentOrder, listCounterparties, createCounterparty, listInternalAccounts, listLedgerTransactions],
  triggers: [paymentOrderUpdated],
})
