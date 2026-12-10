import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CoinPaymentsAuth = {
  publicKey: string
  privateKey: string
  ipnSecret?: string
}

const BASE_URL = 'https://www.coinpayments.net/api.php'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() !== target) continue
    if (Array.isArray(value)) return value.map(String).join(', ')
    if (value !== undefined && value !== null) return String(value)
  }
  return undefined
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function authFrom(authInput: unknown): CoinPaymentsAuth {
  return customAuthProps<CoinPaymentsAuth>(authInput, 'CoinPayments authentication')
}

async function coinpaymentsRequest(authInput: unknown, cmd: string, values: JsonObject = {}): Promise<unknown> {
  const auth = authFrom(authInput)
  const form = new URLSearchParams()
  const body = cleanObject({
    version: 1,
    format: 'json',
    key: auth.publicKey,
    cmd,
    ...values,
  })
  for (const [key, value] of Object.entries(body)) {
    form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  const bodyString = form.toString()
  const response = await fetch(BASE_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      HMAC: await hmacSha512Hex(auth.privateKey, bodyString),
    },
    body: bodyString,
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`CoinPayments API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const getBasicInfoAction = createAction({
  name: 'get_basic_info',
  displayName: 'Get Basic Info',
  description: 'Retrieve CoinPayments account identity and merchant information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return coinpaymentsRequest(context.auth, 'get_basic_info')
  },
})

const getRatesAction = createAction({
  name: 'get_rates',
  displayName: 'Get Rates',
  description: 'Retrieve CoinPayments exchange rates for supported coins.',
  requireAuth: true,
  props: {
    accepted: Property.Checkbox({ displayName: 'Only Accepted Coins', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { accepted?: boolean }
    return coinpaymentsRequest(context.auth, 'rates', { accepted: props.accepted ? 1 : 0 })
  },
})

const getBalancesAction = createAction({
  name: 'get_balances',
  displayName: 'Get Balances',
  description: 'Retrieve CoinPayments wallet balances.',
  requireAuth: true,
  props: {
    includeZeroBalances: Property.Checkbox({ displayName: 'Include Zero Balances', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { includeZeroBalances?: boolean }
    return coinpaymentsRequest(context.auth, 'balances', { all: props.includeZeroBalances ? 1 : 0 })
  },
})

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create a CoinPayments payment transaction for a buyer.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currency1: Property.ShortText({ displayName: 'Source Currency', description: 'Currency of the amount, for example USD or BTC.', required: true }),
    currency2: Property.ShortText({ displayName: 'Payment Currency', description: 'Coin the buyer will pay with.', required: true }),
    buyerEmail: Property.ShortText({ displayName: 'Buyer Email', required: false }),
    invoice: Property.ShortText({ displayName: 'Invoice', required: false }),
    custom: Property.ShortText({ displayName: 'Custom Reference', required: false }),
    ipnUrl: Property.ShortText({ displayName: 'IPN URL', required: false }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    buyerName: Property.ShortText({ displayName: 'Buyer Name', required: false }),
    itemName: Property.ShortText({ displayName: 'Item Name', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      amount: string
      currency1: string
      currency2: string
      buyerEmail?: string
      invoice?: string
      custom?: string
      ipnUrl?: string
      successUrl?: string
      cancelUrl?: string
      buyerName?: string
      itemName?: string
      additionalFields?: unknown
    }
    return coinpaymentsRequest(context.auth, 'create_transaction', cleanObject({
      ...(jsonObject(props.additionalFields, 'Additional Fields') ?? {}),
      amount: props.amount,
      currency1: props.currency1,
      currency2: props.currency2,
      buyer_email: props.buyerEmail,
      invoice: props.invoice,
      custom: props.custom,
      ipn_url: props.ipnUrl,
      success_url: props.successUrl,
      cancel_url: props.cancelUrl,
      buyer_name: props.buyerName,
      item_name: props.itemName,
    }))
  },
})

const getTransactionInfoAction = createAction({
  name: 'get_transaction_info',
  displayName: 'Get Transaction Info',
  description: 'Retrieve CoinPayments transaction status by transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    full: Property.Checkbox({ displayName: 'Full Details', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { transactionId: string; full?: boolean }
    return coinpaymentsRequest(context.auth, 'get_tx_info', {
      txid: props.transactionId,
      full: props.full ? 1 : 0,
    })
  },
})

const createWithdrawalAction = createAction({
  name: 'create_withdrawal',
  displayName: 'Create Withdrawal',
  description: 'Withdraw coins to an address or PayByName tag through CoinPayments.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    address: Property.ShortText({ displayName: 'Address Or PayByName', required: true }),
    tag: Property.ShortText({ displayName: 'Destination Tag Or Memo', required: false }),
    ipnUrl: Property.ShortText({ displayName: 'IPN URL', required: false }),
    autoConfirm: Property.Checkbox({ displayName: 'Auto Confirm', required: false, defaultValue: false }),
    note: Property.ShortText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { amount: string; currency: string; address: string; tag?: string; ipnUrl?: string; autoConfirm?: boolean; note?: string }
    return coinpaymentsRequest(context.auth, 'create_withdrawal', cleanObject({
      amount: props.amount,
      currency: props.currency,
      address: props.address,
      dest_tag: props.tag,
      ipn_url: props.ipnUrl,
      auto_confirm: props.autoConfirm ? 1 : 0,
      note: props.note,
    }))
  },
})

const getWithdrawalInfoAction = createAction({
  name: 'get_withdrawal_info',
  displayName: 'Get Withdrawal Info',
  description: 'Retrieve CoinPayments withdrawal status by withdrawal ID.',
  requireAuth: true,
  props: {
    withdrawalId: Property.ShortText({ displayName: 'Withdrawal ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { withdrawalId: string }
    return coinpaymentsRequest(context.auth, 'get_withdrawal_info', { id: props.withdrawalId })
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Internal Transfer',
  description: 'Transfer coins to another CoinPayments merchant or PayByName tag when supported.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    merchant: Property.ShortText({ displayName: 'Merchant ID', required: false }),
    payByName: Property.ShortText({ displayName: 'PayByName', required: false }),
    autoConfirm: Property.Checkbox({ displayName: 'Auto Confirm', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { amount: string; currency: string; merchant?: string; payByName?: string; autoConfirm?: boolean }
    if (!props.merchant && !props.payByName) throw new Error('Provide merchant or PayByName.')
    return coinpaymentsRequest(context.auth, 'create_transfer', cleanObject({
      amount: props.amount,
      currency: props.currency,
      merchant: props.merchant,
      pbntag: props.payByName,
      auto_confirm: props.autoConfirm ? 1 : 0,
    }))
  },
})

const ipnReceivedTrigger = createTrigger({
  name: 'ipn_received',
  displayName: 'IPN Received',
  description: 'Receive CoinPayments IPN callbacks and verify the HMAC header when an IPN secret is configured.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status Filter', required: false }),
  },
  sampleData: {
    ipn_type: 'api',
    status: '100',
    txn_id: 'CP123',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as { status?: string }
    const body = (context.payload.body ?? {}) as JsonObject
    if (props.status?.trim() && String(body.status ?? '') !== props.status.trim()) return []
    let signatureVerified: boolean | undefined
    if (auth.ipnSecret?.trim()) {
      const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(body)
      const expected = await hmacSha512Hex(auth.ipnSecret.trim(), rawBody)
      const actual = headerValue(context.payload.headers as Record<string, unknown> | undefined, 'hmac') ?? ''
      signatureVerified = secureEqual(actual.toLowerCase(), expected.toLowerCase())
      if (!signatureVerified) throw new Error('Invalid CoinPayments IPN signature.')
    }
    return [{ ...body, signatureVerified }]
  },
})

export const coinpayments = createPiece({
  displayName: 'CoinPayments',
  description: 'CoinPayments merchant payments, wallet balances, withdrawals, internal transfers, rates, and signed IPNs.',
  logoUrl: 'https://weavz.io/integrations/coinpayments.svg',
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'CoinPayments Merchant API public/private keys. Add the IPN secret to verify callbacks.',
    props: {
      publicKey: PieceAuth.SecretText({ displayName: 'Public API Key', required: true }),
      privateKey: PieceAuth.SecretText({ displayName: 'Private API Key', required: true }),
      ipnSecret: PieceAuth.SecretText({ displayName: 'IPN Secret', required: false }),
    },
  }),
  minimumSupportedRelease: '0.36.1',
  authors: ['weavz'],
  actions: [
    getBasicInfoAction,
    getRatesAction,
    getBalancesAction,
    createTransactionAction,
    getTransactionInfoAction,
    createWithdrawalAction,
    getWithdrawalInfoAction,
    createTransferAction,
  ],
  triggers: [ipnReceivedTrigger],
})
