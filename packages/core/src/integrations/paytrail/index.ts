import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type PaytrailAuth = {
  merchantId: string
  secretKey: string
}

const BASE_URL = 'https://services.paytrail.com'

function getAuth(auth: unknown): PaytrailAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: PaytrailAuth }).props : auth as PaytrailAuth | undefined
  if (!value?.merchantId || !value.secretKey) throw new Error('Paytrail merchant ID and secret key are required.')
  return value
}

function uuidLike(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16)
    return (char === 'x' ? value : (value & 0x3) | 0x8).toString(16)
  })
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

function signaturePayload(headers: Record<string, string>, body: string): string {
  const headerLines = Object.entries(headers)
    .filter(([key]) => key.toLowerCase().startsWith('checkout-'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
  return body ? `${headerLines.join('\n')}\n${body}` : headerLines.join('\n')
}

async function signedHeaders(auth: PaytrailAuth, method: string, body: string, transactionId?: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'checkout-account': auth.merchantId,
    'checkout-algorithm': 'sha256',
    'checkout-method': method,
    'checkout-nonce': uuidLike(),
    'checkout-timestamp': new Date().toISOString(),
  }
  if (transactionId) headers['checkout-transaction-id'] = transactionId
  headers.signature = await hmacSha256Hex(auth.secretKey, signaturePayload(headers, body))
  return headers
}

async function paytrailRequest(auth: PaytrailAuth, path: string, method = 'GET', body?: unknown, transactionId?: string) {
  const bodyText = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const headers = await signedHeaders(auth, method, bodyText, transactionId)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Paytrail API error (${response.status}): ${text}`)
  return data
}

const createPayment = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a Paytrail hosted payment transaction.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Payment Body', description: 'Paytrail POST /payments body with stamp, reference, amount, currency, items, customer, redirectUrls, and callbackUrls.', required: true }),
  },
  async run(context) {
    return paytrailRequest(getAuth(context.auth), '/payments', 'POST', context.propsValue.body)
  },
})

const getPayment = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Retrieve a Paytrail payment by transaction ID.',
  requireAuth: true,
  props: { transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
  async run(context) {
    const id = String(context.propsValue.transaction_id)
    return paytrailRequest(getAuth(context.auth), `/payments/${encodeURIComponent(id)}`, 'GET', undefined, id)
  },
})

const refundPayment = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Create a Paytrail refund for a payment transaction.',
  requireAuth: true,
  props: {
    transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Refund Body', description: 'Paytrail refund body with amount, email, refundStamp, refundReference, and items where applicable.', required: true }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { transaction_id, body, confirm_funds_movement } = context.propsValue as { transaction_id: string; body: unknown; confirm_funds_movement: boolean }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to refund a Paytrail payment.')
    return paytrailRequest(getAuth(context.auth), `/payments/${encodeURIComponent(transaction_id)}/refund`, 'POST', body, transaction_id)
  },
})

const emailRefundPayment = createAction({
  name: 'email_refund_payment',
  displayName: 'Email Refund Payment',
  description: 'Create a Paytrail email refund when account details must be collected from the payer.',
  requireAuth: true,
  props: {
    transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Email Refund Body', required: true }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { transaction_id, body, confirm_funds_movement } = context.propsValue as { transaction_id: string; body: unknown; confirm_funds_movement: boolean }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to create a Paytrail email refund.')
    return paytrailRequest(getAuth(context.auth), `/payments/${encodeURIComponent(transaction_id)}/refund/email`, 'POST', body, transaction_id)
  },
})

const listProviders = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'List available Paytrail payment providers for a payment amount and currency.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    groups: Property.ShortText({ displayName: 'Provider Groups', description: 'Comma-separated provider groups if filtering.', required: false }),
  },
  async run(context) {
    const { amount, currency, groups } = context.propsValue as { amount: number; currency: string; groups?: string }
    const query = new URLSearchParams({ amount: String(amount), currency })
    if (groups) query.set('groups', groups)
    return paytrailRequest(getAuth(context.auth), `/merchants/payment-providers?${query.toString()}`)
  },
})

async function verifyPaytrailCallback(auth: PaytrailAuth, headers: Record<string, unknown> | undefined, rawBody?: string): Promise<boolean | null> {
  const signature = String(headers?.signature ?? headers?.Signature ?? '')
  if (!signature) return null
  const checkoutHeaders: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase().startsWith('checkout-')) checkoutHeaders[key.toLowerCase()] = String(value)
  }
  const expected = await hmacSha256Hex(auth.secretKey, signaturePayload(checkoutHeaders, rawBody ?? ''))
  return expected === signature
}

const paymentCallbackReceived = createTrigger({
  name: 'payment_callback_received',
  displayName: 'Payment Callback Received',
  description: 'Receive Paytrail redirect/callback payloads and verify the HMAC signature when headers are available.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: { require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }) },
  sampleData: { 'checkout-status': 'ok', 'checkout-transaction-id': '93f2a9d0-...' },
  async onEnable(context) { await context.store.put('paytrailCallbackUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('paytrailCallbackUrl') },
  async run(context) {
    const verified = await verifyPaytrailCallback(getAuth(context.auth), context.payload.headers as Record<string, unknown> | undefined, typeof context.payload.rawBody === 'string' ? context.payload.rawBody : undefined)
    if ((context.propsValue as { require_valid_signature?: boolean }).require_valid_signature && verified !== true) {
      throw new Error('Paytrail callback signature verification failed or headers/raw body were unavailable.')
    }
    return [{ ...(context.payload.body as Record<string, unknown> ?? {}), ...(context.payload.queryParams as Record<string, unknown> ?? {}), _signature_verified: verified }]
  },
})

export const paytrail = createPiece({
  displayName: 'Paytrail',
  description: 'Create Paytrail payments, retrieve payments, list providers, issue direct or email refunds, and receive signed callbacks.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/paytrail.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Paytrail merchant ID and API secret. Requests are signed with checkout HMAC headers.',
    props: {
      merchantId: PieceAuth.SecretText({ displayName: 'Merchant ID', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [createPayment, getPayment, listProviders, refundPayment, emailRefundPayment],
  triggers: [paymentCallbackReceived],
})
