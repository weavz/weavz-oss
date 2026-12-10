import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type FinixAuth = {
  username: string
  password: string
  environment?: string
}

function getAuth(auth: unknown): FinixAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: FinixAuth }).props : auth as FinixAuth | undefined
  if (!value?.username || !value.password) throw new Error('Finix username and password are required.')
  return value
}

function baseUrl(auth: FinixAuth): string {
  return auth.environment === 'live' ? 'https://finix.live-payments-api.com' : 'https://finix.sandbox-payments-api.com'
}

function basic(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function finixRequest(auth: FinixAuth, path: string, method = 'GET', body?: unknown, query?: Record<string, unknown>) {
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      'Authorization': basic(auth.username, auth.password),
      'Content-Type': 'application/json',
      'Finix-Version': '2022-02-01',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Finix API error (${response.status}): ${text}`)
  return data
}

function idProps(label: string) {
  return { id: Property.ShortText({ displayName: label, required: true }) }
}

const listTransfers = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List Finix transfers with optional filters such as type, merchant_id, and pagination cursors.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Type', description: 'For example DEBIT or CREDIT.', required: false }),
    merchant_id: Property.ShortText({ displayName: 'Merchant ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    after_cursor: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before_cursor: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  async run(context) {
    return finixRequest(getAuth(context.auth), '/transfers', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

const getTransfer = createAction({
  name: 'get_transfer',
  displayName: 'Get Transfer',
  description: 'Retrieve a Finix transfer by ID.',
  requireAuth: true,
  props: idProps('Transfer ID'),
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return finixRequest(getAuth(context.auth), `/transfers/${encodeURIComponent(id)}`)
  },
})

const createTransfer = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Create a Finix payment transfer. Include idempotency_id to make retries safe.',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source Payment Instrument ID', required: true }),
    merchant: Property.ShortText({ displayName: 'Merchant ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'USD' }),
    idempotency_id: Property.ShortText({ displayName: 'Idempotency ID', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
    additional_body: Property.Json({ displayName: 'Additional Body', description: 'Additional Finix transfer fields such as fraud_session_id or fee.', required: false }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { additional_body, confirm_funds_movement, ...props } = context.propsValue as Record<string, unknown>
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to create a Finix transfer.')
    return finixRequest(getAuth(context.auth), '/transfers', 'POST', { ...(additional_body as object ?? {}), ...props })
  },
})

const reverseTransfer = createAction({
  name: 'reverse_transfer',
  displayName: 'Reverse Transfer',
  description: 'Create a Finix reversal/refund against an existing transfer.',
  requireAuth: true,
  props: {
    transfer_id: Property.ShortText({ displayName: 'Transfer ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units.', required: true }),
    idempotency_id: Property.ShortText({ displayName: 'Idempotency ID', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { transfer_id, confirm_funds_movement, ...body } = context.propsValue as Record<string, unknown>
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to reverse a Finix transfer.')
    return finixRequest(getAuth(context.auth), `/transfers/${encodeURIComponent(String(transfer_id))}/reversals`, 'POST', body)
  },
})

const listPaymentInstruments = createAction({
  name: 'list_payment_instruments',
  displayName: 'List Payment Instruments',
  description: 'List tokenized Finix payment instruments.',
  requireAuth: true,
  props: {
    owner_identity_id: Property.ShortText({ displayName: 'Owner Identity ID', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    return finixRequest(getAuth(context.auth), '/payment_instruments', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

const listSettlements = createAction({
  name: 'list_settlements',
  displayName: 'List Settlements',
  description: 'List Finix settlements for payout and reconciliation review.',
  requireAuth: true,
  props: {
    merchant_id: Property.ShortText({ displayName: 'Merchant ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    return finixRequest(getAuth(context.auth), '/settlements', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

const listDisputes = createAction({
  name: 'list_disputes',
  displayName: 'List Disputes',
  description: 'List customer disputes and chargebacks.',
  requireAuth: true,
  props: {
    merchant_id: Property.ShortText({ displayName: 'Merchant ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    return finixRequest(getAuth(context.auth), '/disputes', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

export const finix = createPiece({
  displayName: 'Finix',
  description: 'Create and reverse Finix transfers, inspect payment instruments, settlements, and disputes.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/finix.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Finix API credentials use HTTP Basic authentication with the Finix-Version 2022-02-01 header.',
    props: {
      username: PieceAuth.SecretText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Live', value: 'live' }] },
      }),
    },
  }),
  actions: [listTransfers, getTransfer, createTransfer, reverseTransfer, listPaymentInstruments, listSettlements, listDisputes],
  triggers: [],
})
