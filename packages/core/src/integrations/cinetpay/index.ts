import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type CinetPayAuth = {
  apiKey: string
  siteId: string
  transferPassword?: string
}

const CHECKOUT_BASE = 'https://api-checkout.cinetpay.com/v2'
const TRANSFER_BASE = 'https://client.cinetpay.com/v1'

function getAuth(auth: unknown): CinetPayAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: CinetPayAuth }).props : auth as CinetPayAuth | undefined
  if (!value?.apiKey || !value.siteId) throw new Error('CinetPay API key and site ID are required.')
  return value
}

function clean(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = value
  }
  return result
}

async function cinetpayJson(url: string, body: Record<string, unknown>) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Weavz-CinetPay/1.0' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`CinetPay API error (${response.status}): ${text}`)
  return data
}

async function transferToken(auth: CinetPayAuth): Promise<string> {
  if (!auth.transferPassword) throw new Error('CinetPay transfer API password is required for transfer actions.')
  const body = new URLSearchParams({ apikey: auth.apiKey, password: auth.transferPassword })
  const response = await fetch(`${TRANSFER_BASE}/auth/login?lang=en`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Weavz-CinetPay/1.0' },
    body,
  })
  const data = await response.json() as { data?: { token?: string }; message?: string }
  if (!response.ok || !data.data?.token) throw new Error(`CinetPay transfer auth failed (${response.status}): ${JSON.stringify(data)}`)
  return data.data.token
}

async function cinetpayTransfer(auth: CinetPayAuth, path: string, method: 'GET' | 'POST', data?: unknown, query?: Record<string, string>) {
  const token = await transferToken(auth)
  const url = new URL(`${TRANSFER_BASE}${path}`)
  url.searchParams.set('token', token)
  url.searchParams.set('lang', 'en')
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value)
  }
  const init: RequestInit = { method, headers: { 'User-Agent': 'Weavz-CinetPay/1.0' } }
  if (method === 'POST') {
    init.headers = { ...init.headers as Record<string, string>, 'Content-Type': 'application/x-www-form-urlencoded' }
    init.body = new URLSearchParams({ data: JSON.stringify(data ?? []) })
  }
  const response = await fetch(url.toString(), init)
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`CinetPay transfer API error (${response.status}): ${text}`)
  return parsed
}

const paymentFields = {
  transaction_id: Property.ShortText({ displayName: 'Transaction ID', description: 'Unique merchant transaction reference.', required: true }),
  amount: Property.Number({ displayName: 'Amount', description: 'Payment amount. CinetPay requires multiples of 5 except USD.', required: true }),
  currency: Property.ShortText({ displayName: 'Currency', description: 'XOF, XAF, CDF, GNF, or USD depending on merchant account.', required: true }),
  description: Property.ShortText({ displayName: 'Description', required: true }),
  notify_url: Property.ShortText({ displayName: 'Notify URL', required: true }),
  return_url: Property.ShortText({ displayName: 'Return URL', required: true }),
  channels: Property.StaticDropdown({
    displayName: 'Channels',
    required: false,
    defaultValue: 'ALL',
    options: { options: [
      { label: 'All', value: 'ALL' },
      { label: 'Mobile Money', value: 'MOBILE_MONEY' },
      { label: 'Credit Card', value: 'CREDIT_CARD' },
      { label: 'Wallet', value: 'WALLET' },
    ] },
  }),
  lang: Property.StaticDropdown({
    displayName: 'Language',
    required: false,
    defaultValue: 'en',
    options: { options: [{ label: 'English', value: 'en' }, { label: 'French', value: 'fr' }] },
  }),
  metadata: Property.ShortText({ displayName: 'Metadata', required: false }),
  customer_name: Property.ShortText({ displayName: 'Customer Name', required: false }),
  customer_surname: Property.ShortText({ displayName: 'Customer Surname', required: false }),
  customer_email: Property.ShortText({ displayName: 'Customer Email', required: false }),
  customer_phone_number: Property.ShortText({ displayName: 'Customer Phone Number', required: false }),
  customer_country: Property.ShortText({ displayName: 'Customer Country', description: 'Two-letter country code.', required: false }),
  invoice_data: Property.Json({ displayName: 'Invoice Data', required: false }),
}

const createPaymentLink = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Initialize a CinetPay checkout transaction and return the hosted payment URL.',
  requireAuth: true,
  props: paymentFields,
  async run(context) {
    const auth = getAuth(context.auth)
    return cinetpayJson(`${CHECKOUT_BASE}/payment`, clean({
      ...context.propsValue as Record<string, unknown>,
      apikey: auth.apiKey,
      site_id: auth.siteId,
    }))
  },
})

const verifyTransaction = createAction({
  name: 'verify_transaction',
  displayName: 'Verify Transaction',
  description: 'Check the authoritative CinetPay status for a transaction ID.',
  requireAuth: true,
  props: {
    transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { transaction_id } = context.propsValue as { transaction_id: string }
    return cinetpayJson(`${CHECKOUT_BASE}/payment/check`, { apikey: auth.apiKey, site_id: auth.siteId, transaction_id })
  },
})

const getTransferBalance = createAction({
  name: 'get_transfer_balance',
  displayName: 'Get Transfer Balance',
  description: 'Read the available balance for CinetPay transfer payouts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cinetpayTransfer(getAuth(context.auth), '/transfer/check/balance', 'GET')
  },
})

const addTransferContacts = createAction({
  name: 'add_transfer_contacts',
  displayName: 'Add Transfer Contacts',
  description: 'Add one or more mobile-money transfer contacts before payouts.',
  requireAuth: true,
  props: {
    contacts: Property.Json({ displayName: 'Contacts', description: 'Array of contacts with prefix, phone, name, surname, and optional email.', required: true }),
  },
  async run(context) {
    const { contacts } = context.propsValue as { contacts: unknown }
    return cinetpayTransfer(getAuth(context.auth), '/transfer/contact', 'POST', contacts)
  },
})

const sendMoneyToContacts = createAction({
  name: 'send_money_to_contacts',
  displayName: 'Send Money To Contacts',
  description: 'Create one or more transfer orders to registered mobile-money contacts.',
  requireAuth: true,
  props: {
    transfers: Property.Json({ displayName: 'Transfers', description: 'Array with prefix, phone, amount, notify_url, optional client_transaction_id and payment_method.', required: true }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { transfers, confirm_funds_movement } = context.propsValue as { transfers: unknown; confirm_funds_movement: boolean }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to send CinetPay transfers.')
    return cinetpayTransfer(getAuth(context.auth), '/transfer/money/send/contact', 'POST', transfers)
  },
})

const getTransferStatus = createAction({
  name: 'get_transfer_status',
  displayName: 'Get Transfer Status',
  description: 'Retrieve CinetPay transfer details by transaction identifier.',
  requireAuth: true,
  props: {
    transaction_id: Property.ShortText({ displayName: 'Transfer Transaction ID', required: true }),
  },
  async run(context) {
    const { transaction_id } = context.propsValue as { transaction_id: string }
    return cinetpayTransfer(getAuth(context.auth), '/transfer/check/money', 'GET', undefined, { transaction_id })
  },
})

const paymentNotificationReceived = createTrigger({
  name: 'payment_notification_received',
  displayName: 'Payment Notification Received',
  description: 'Receive a CinetPay payment notification. Use Verify Transaction before fulfilling orders.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { cpm_trans_id: 'REFID12354', cpm_site_id: '12345', cpm_amount: '2500', cpm_currency: 'XOF' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) {
    return [{ ...(context.payload.body as Record<string, unknown> ?? {}), _headers: context.payload.headers }]
  },
})

export const cinetpay = createPiece({
  displayName: 'CinetPay',
  description: 'Create CinetPay checkout links, verify payments, and manage mobile-money transfer payouts.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/cinetpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Use your CinetPay checkout API key and site ID. Add the transfer API password only when using transfer payout actions.',
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      siteId: PieceAuth.SecretText({ displayName: 'Site ID', required: true }),
      transferPassword: PieceAuth.SecretText({ displayName: 'Transfer API Password', required: false }),
    },
  }),
  actions: [createPaymentLink, verifyTransaction, getTransferBalance, addTransferContacts, sendMoneyToContacts, getTransferStatus],
  triggers: [paymentNotificationReceived],
})
