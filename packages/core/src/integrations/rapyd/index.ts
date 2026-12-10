import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type RapydAuth = {
  accessKey: string
  secretKey: string
  environment?: string
}

function getAuth(auth: unknown): RapydAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: RapydAuth }).props : auth as RapydAuth | undefined
  if (!value?.accessKey || !value.secretKey) throw new Error('Rapyd access key and secret key are required.')
  return value
}

function baseUrl(auth: RapydAuth): string {
  return auth.environment === 'sandbox' ? 'https://sandboxapi.rapyd.net' : 'https://api.rapyd.net'
}

function randomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2))
  crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, length)
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toBase64(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function rapydRequest(auth: RapydAuth, path: string, method = 'GET', body?: unknown, query?: Record<string, unknown>) {
  const requestPath = appendQuery(path, query)
  const bodyText = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const salt = randomHex(12)
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const signature = await hmacSha256Base64(auth.secretKey, `${method.toLowerCase()}${requestPath}${salt}${timestamp}${auth.accessKey}${auth.secretKey}${bodyText}`)
  const response = await fetch(`${baseUrl(auth)}${requestPath}`, {
    method,
    headers: {
      'access_key': auth.accessKey,
      'salt': salt,
      'timestamp': timestamp,
      'signature': signature,
      'Content-Type': 'application/json',
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Rapyd API error (${response.status}): ${text}`)
  return data
}

function jsonAction(name: string, displayName: string, description: string, path: string, confirmMessage?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Request Body', description: `Rapyd ${path} request body.`, required: true }),
      ...(confirmMessage ? { confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }) } : {}),
    },
    async run(context) {
      const props = context.propsValue as { body: unknown; confirm_funds_movement?: boolean }
      if (confirmMessage && props.confirm_funds_movement !== true) throw new Error(confirmMessage)
      return rapydRequest(getAuth(context.auth), path, 'POST', props.body)
    },
  })
}

const createPayment = jsonAction('create_payment', 'Create Payment', 'Create a Rapyd payment to collect funds.', '/v1/payments')
const createCheckoutPage = jsonAction('create_checkout_page', 'Create Checkout Page', 'Create a Rapyd hosted checkout page.', '/v1/checkout')
const createCustomer = jsonAction('create_customer', 'Create Customer', 'Create a Rapyd customer.', '/v1/customers')
const createWallet = jsonAction('create_wallet', 'Create Wallet', 'Create a Rapyd wallet.', '/v1/user')
const createPayout = jsonAction('create_payout', 'Create Payout', 'Create a Rapyd payout.', '/v1/payouts', 'Set confirm_funds_movement to true to create a Rapyd payout.')
const createTransfer = jsonAction('create_transfer', 'Create Wallet Transfer', 'Create a Rapyd wallet-to-wallet transfer.', '/v1/account/transfer', 'Set confirm_funds_movement to true to create a Rapyd wallet transfer.')

const getPayment = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Retrieve a Rapyd payment by ID.',
  requireAuth: true,
  props: { payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    return rapydRequest(getAuth(context.auth), `/v1/payments/${encodeURIComponent(String(context.propsValue.payment_id))}`)
  },
})

const listPayments = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List Rapyd payments with optional filters.',
  requireAuth: true,
  props: {
    starting_after: Property.ShortText({ displayName: 'Starting After', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    return rapydRequest(getAuth(context.auth), '/v1/payments', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

const refundPayment = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Create a Rapyd refund for a payment.',
  requireAuth: true,
  props: {
    payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }),
    body: Property.Json({ displayName: 'Refund Body', description: 'Rapyd refund body, for example amount and currency.', required: true }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { payment_id, body, confirm_funds_movement } = context.propsValue as { payment_id: string; body: Record<string, unknown>; confirm_funds_movement: boolean }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to refund a Rapyd payment.')
    return rapydRequest(getAuth(context.auth), `/v1/payments/${encodeURIComponent(payment_id)}/refunds`, 'POST', body)
  },
})

const cancelPayment = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel a Rapyd payment when supported by the payment method and status.',
  requireAuth: true,
  props: {
    payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }),
    confirm_cancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { payment_id, confirm_cancel } = context.propsValue as { payment_id: string; confirm_cancel: boolean }
    if (confirm_cancel !== true) throw new Error('Set confirm_cancel to true to cancel a Rapyd payment.')
    return rapydRequest(getAuth(context.auth), `/v1/payments/${encodeURIComponent(payment_id)}`, 'DELETE')
  },
})

const webhookEventReceived = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Rapyd webhook events. Use Rapyd dashboard event settings for the trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { type: 'PAYMENT_SUCCEEDED', data: { id: 'payment_123' } },
  async onEnable(context) { await context.store.put('rapydWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('rapydWebhookUrl') },
  async run(context) { return [context.payload.body as Record<string, unknown>] },
})

export const rapyd = createPiece({
  displayName: 'Rapyd',
  description: 'Create Rapyd payments, checkout pages, customers, wallets, payouts, transfers, refunds, cancellations, and receive webhook events.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/rapyd.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Rapyd access key and secret key. Requests are signed with Rapyd HMAC request signatures.',
    props: {
      accessKey: PieceAuth.SecretText({ displayName: 'Access Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [createPayment, createCheckoutPage, getPayment, listPayments, refundPayment, cancelPayment, createCustomer, createWallet, createPayout, createTransfer],
  triggers: [webhookEventReceived],
})
