import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type TreasuryPrimeAuth = {
  apiKeyId: string
  apiKeyValue: string
  environment?: 'production' | 'sandbox'
}

function tpAuth(auth: unknown): TreasuryPrimeAuth {
  const value = customAuthProps<TreasuryPrimeAuth>(auth, 'Treasury Prime authentication')
  if (!value.apiKeyId || !value.apiKeyValue) throw new Error('Treasury Prime API key ID and value are required.')
  return value
}

function base(auth: TreasuryPrimeAuth): string {
  return auth.environment === 'sandbox' ? 'https://api.sandbox.treasuryprime.com' : 'https://api.treasuryprime.com'
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function tpRequest(authValue: TreasuryPrimeAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${base(authValue)}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${authValue.apiKeyId}:${authValue.apiKeyValue}`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Treasury Prime API error (${response.status}): ${text}`)
  return data
}

const pageProps = {
  pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  fromDate: Property.ShortText({ displayName: 'From Date', description: 'Optional YYYY-MM-DD.', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', description: 'Optional YYYY-MM-DD.', required: false }),
}

function pageQuery(props: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  add(params, 'page_cursor', props.pageCursor)
  add(params, 'page_size', Math.min(Math.max(Math.floor(Number(props.pageSize ?? 25)), 1), 100))
  add(params, 'from_date', props.fromDate)
  add(params, 'to_date', props.toDate)
  return params
}

const listAccounts = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Treasury Prime accounts with bounded pagination and date filters.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return tpRequest(tpAuth(context.auth), `/account${query(pageQuery(context.propsValue as Record<string, unknown>))}`)
  },
})

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a Treasury Prime account by ID.',
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', required: true }) },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: string }
    return tpRequest(tpAuth(context.auth), `/account/${encodeURIComponent(accountId)}`)
  },
})

const lockOrUnlockAccount = createAction({
  name: 'update_account_lock',
  displayName: 'Update Account Lock',
  description: 'Lock or unlock a Treasury Prime account with an explicit reason payload.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    locked: Property.Checkbox({ displayName: 'Locked', required: true }),
    reason: Property.ShortText({ displayName: 'Lock Reason', required: false }),
    additionalContext: Property.LongText({ displayName: 'Additional Context', required: false }),
  },
  async run(context) {
    const { accountId, locked, reason, additionalContext } = context.propsValue as {
      accountId: string
      locked: boolean
      reason?: string
      additionalContext?: string
    }
    return tpRequest(tpAuth(context.auth), `/account/${encodeURIComponent(accountId)}`, 'PATCH', {
      locked,
      lock: reason || additionalContext ? { reason, additional_context: additionalContext } : undefined,
    })
  },
})

const listCounterparties = createAction({
  name: 'list_counterparties',
  displayName: 'List Counterparties',
  description: 'List Treasury Prime counterparties with pagination.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return tpRequest(tpAuth(context.auth), `/counterparty${query(pageQuery(context.propsValue as Record<string, unknown>))}`)
  },
})

const getCounterparty = createAction({
  name: 'get_counterparty',
  displayName: 'Get Counterparty',
  description: 'Get a Treasury Prime counterparty by ID.',
  requireAuth: true,
  props: { counterpartyId: Property.ShortText({ displayName: 'Counterparty ID', required: true }) },
  async run(context) {
    const { counterpartyId } = context.propsValue as { counterpartyId: string }
    return tpRequest(tpAuth(context.auth), `/counterparty/${encodeURIComponent(counterpartyId)}`)
  },
})

const listAchTransfers = createAction({
  name: 'list_ach_transfers',
  displayName: 'List ACH Transfers',
  description: 'List Treasury Prime ACH transfers with optional account and status filters.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = pageQuery(props)
    add(params, 'account_id', props.accountId)
    add(params, 'status', props.status)
    return tpRequest(tpAuth(context.auth), `/ach${query(params)}`)
  },
})

const createAchTransfer = createAction({
  name: 'create_ach_transfer',
  displayName: 'Create ACH Transfer',
  description: 'Create a Treasury Prime ACH transfer with explicit account, counterparty, amount, direction, and SEC code.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    counterpartyId: Property.ShortText({ displayName: 'Counterparty ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Decimal amount, for example 125.00.', required: true }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: true,
      options: { options: [{ label: 'Credit - send funds', value: 'credit' }, { label: 'Debit - pull funds', value: 'debit' }] },
    }),
    secCode: Property.ShortText({ displayName: 'SEC Code', required: true, defaultValue: 'ccd' }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return tpRequest(tpAuth(context.auth), '/ach', 'POST', {
      account_id: props.accountId,
      counterparty_id: props.counterpartyId,
      amount: props.amount,
      direction: props.direction,
      sec_code: props.secCode,
      description: props.description,
    })
  },
})

const createWireTransfer = createAction({
  name: 'create_wire_transfer',
  displayName: 'Create Wire Transfer',
  description: 'Create a Treasury Prime wire transfer with explicit account, counterparty, and amount.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    counterpartyId: Property.ShortText({ displayName: 'Counterparty ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    messageToBeneficiary: Property.ShortText({ displayName: 'Message To Beneficiary', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return tpRequest(tpAuth(context.auth), '/wire', 'POST', {
      account_id: props.accountId,
      counterparty_id: props.counterpartyId,
      amount: props.amount,
      message_to_beneficiary: props.messageToBeneficiary,
    })
  },
})

const createBookTransfer = createAction({
  name: 'create_book_transfer',
  displayName: 'Create Book Transfer',
  description: 'Create a Treasury Prime internal book transfer between two accounts.',
  requireAuth: true,
  props: {
    fromAccountId: Property.ShortText({ displayName: 'From Account ID', required: true }),
    toAccountId: Property.ShortText({ displayName: 'To Account ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return tpRequest(tpAuth(context.auth), '/book', 'POST', {
      from_account_id: props.fromAccountId,
      to_account_id: props.toAccountId,
      amount: props.amount,
      description: props.description,
    })
  },
})

const newAchTransfer = createTrigger({
  name: 'new_ach_transfer',
  displayName: 'New ACH Transfer',
  description: 'Poll Treasury Prime ACH transfers after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { accountId: Property.ShortText({ displayName: 'Account ID', required: false }) },
  sampleData: { id: 'ach_123', status: 'pending' },
  async onEnable(context) {
    await context.store.put('lastSeenAt', new Date().toISOString().slice(0, 10))
  },
  async onDisable(context) {
    await context.store.delete('lastSeenAt')
  },
  async run(context) {
    const lastSeenAt = (await context.store.get('lastSeenAt')) as string | null
    const { accountId } = context.propsValue as { accountId?: string }
    const params = new URLSearchParams({ page_size: '50' })
    add(params, 'from_date', lastSeenAt)
    add(params, 'account_id', accountId)
    const data = await tpRequest(tpAuth(context.auth), `/ach${query(params)}`) as { data?: unknown[] }
    await context.store.put('lastSeenAt', new Date().toISOString().slice(0, 10))
    return Array.isArray(data.data) ? data.data : []
  },
})

export const treasuryPrime = createPiece({
  displayName: 'Treasury Prime',
  description: 'Embedded banking accounts, counterparties, ACH, wires, and internal transfers.',
  logoUrl: 'https://weavz.io/integrations/treasury-prime.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Treasury Prime API Key',
    description: 'HTTP Basic credentials using API key ID as username and API key value as password.',
    required: true,
    props: {
      apiKeyId: PieceAuth.SecretText({ displayName: 'API Key ID', required: true }),
      apiKeyValue: PieceAuth.SecretText({ displayName: 'API Key Value', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [listAccounts, getAccount, lockOrUnlockAccount, listCounterparties, getCounterparty, listAchTransfers, createAchTransfer, createWireTransfer, createBookTransfer],
  triggers: [newAchTransfer],
})
