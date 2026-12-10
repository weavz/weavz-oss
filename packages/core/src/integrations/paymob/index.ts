import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type PaymobAuth = {
  secretKey: string
  hmacSecret?: string
}

const BASE_URL = 'https://accept.paymob.com'

function getAuth(auth: unknown): PaymobAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: PaymobAuth }).props : auth as PaymobAuth | undefined
  if (!value?.secretKey) throw new Error('Paymob secret key is required.')
  return value
}

function clean(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') result[key] = value
  }
  return result
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function paymobRequest(auth: PaymobAuth, path: string, method = 'GET', body?: unknown, query?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      'Authorization': `Token ${auth.secretKey}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Paymob API error (${response.status}): ${text}`)
  return data
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

async function verifyPaymobCallback(auth: PaymobAuth, body: Record<string, unknown>, query: Record<string, unknown>): Promise<boolean | null> {
  if (!auth.hmacSecret) return null
  const received = String(query.hmac ?? body.hmac ?? '')
  if (!received) return null
  const obj = (body.obj && typeof body.obj === 'object' ? body.obj : body) as Record<string, unknown>
  const order = obj.order && typeof obj.order === 'object' ? obj.order as Record<string, unknown> : {}
  const sourceData = obj.source_data && typeof obj.source_data === 'object' ? obj.source_data as Record<string, unknown> : {}
  const message = [
    obj.amount_cents ?? '',
    obj.created_at ?? '',
    obj.currency ?? '',
    obj.error_occured ?? '',
    obj.has_parent_transaction ?? '',
    obj.id ?? '',
    obj.integration_id ?? '',
    obj.is_3d_secure ?? '',
    obj.is_auth ?? '',
    obj.is_capture ?? '',
    obj.is_refunded ?? '',
    obj.is_standalone_payment ?? '',
    obj.is_voided ?? '',
    order.id ?? '',
    obj.owner ?? '',
    obj.pending ?? '',
    sourceData.pan ?? '',
    sourceData.sub_type ?? '',
    sourceData.type ?? '',
    obj.success ?? '',
  ].join('')
  return await hmacSha512Hex(auth.hmacSecret, message) === received
}

const createPaymentIntention = createAction({
  name: 'create_payment_intention',
  displayName: 'Create Payment Intention',
  description: 'Create a Paymob payment intention for hosted checkout/payment links.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in cents.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    payment_methods: Property.Json({ displayName: 'Payment Methods', description: 'Paymob payment method IDs or objects supported by the Intention API.', required: true }),
    items: Property.Json({ displayName: 'Items', required: false }),
    billing_data: Property.Json({ displayName: 'Billing Data', required: true }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    extras: Property.Json({ displayName: 'Extras', required: false }),
    special_reference: Property.ShortText({ displayName: 'Special Reference', required: false }),
    notification_url: Property.ShortText({ displayName: 'Notification URL', required: false }),
    redirection_url: Property.ShortText({ displayName: 'Redirection URL', required: false }),
    expiration: Property.Number({ displayName: 'Expiration Seconds', required: false }),
    extra_fields: Property.Json({ displayName: 'Extra Fields', required: false }),
  },
  async run(context) {
    const { extra_fields, ...props } = context.propsValue as Record<string, unknown>
    return paymobRequest(getAuth(context.auth), '/v1/intention/', 'POST', clean({ ...(extra_fields as Record<string, unknown> ?? {}), ...props }))
  },
})

const getPaymentIntention = createAction({
  name: 'get_payment_intention',
  displayName: 'Get Payment Intention',
  description: 'Retrieve a Paymob payment intention by intention ID.',
  requireAuth: true,
  props: { intention_id: Property.ShortText({ displayName: 'Intention ID', required: true }) },
  async run(context) {
    return paymobRequest(getAuth(context.auth), `/v1/intention/${encodeURIComponent(String(context.propsValue.intention_id))}/`)
  },
})

const getTransaction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Retrieve a Paymob transaction by transaction ID.',
  requireAuth: true,
  props: { transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
  async run(context) {
    return paymobRequest(getAuth(context.auth), `/api/acceptance/transactions/${encodeURIComponent(String(context.propsValue.transaction_id))}`)
  },
})

function transactionAction(name: string, displayName: string, pathSuffix: string, confirmMessage: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} a Paymob transaction.`,
    requireAuth: true,
    props: {
      transaction_id: Property.ShortText({ displayName: 'Transaction ID', required: true }),
      amount_cents: Property.Number({ displayName: 'Amount Cents', required: pathSuffix !== 'void' }),
      confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
    },
    async run(context) {
      const { transaction_id, amount_cents, confirm_funds_movement } = context.propsValue as { transaction_id: string; amount_cents?: number; confirm_funds_movement: boolean }
      if (confirm_funds_movement !== true) throw new Error(confirmMessage)
      return paymobRequest(getAuth(context.auth), `/api/acceptance/void_refund/${pathSuffix}`, 'POST', clean({ transaction_id, amount_cents }))
    },
  })
}

const webhookReceived = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive Paymob transaction/order webhooks and verify the HMAC when the HMAC secret is configured.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: { require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }) },
  sampleData: { type: 'TRANSACTION', obj: { id: 123, success: true }, _signature_verified: true },
  async onEnable(context) { await context.store.put('paymobWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('paymobWebhookUrl') },
  async run(context) {
    const body = context.payload.body as Record<string, unknown> ?? {}
    const query = context.payload.queryParams as Record<string, unknown> ?? {}
    const verified = await verifyPaymobCallback(getAuth(context.auth), body, query)
    if ((context.propsValue as { require_valid_signature?: boolean }).require_valid_signature && verified !== true) {
      throw new Error('Paymob webhook HMAC verification failed or required fields were unavailable.')
    }
    return [{ ...body, _signature_verified: verified }]
  },
})

export const paymob = createPiece({
  displayName: 'Paymob',
  description: 'Create Paymob payment intentions, inspect transactions, refund/capture/void payments, and receive signed webhooks.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/paymob.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Paymob secret key for Accept APIs. Add the HMAC secret to verify webhook callbacks.',
    props: {
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      hmacSecret: PieceAuth.SecretText({ displayName: 'Webhook HMAC Secret', required: false }),
    },
  }),
  actions: [
    createPaymentIntention,
    getPaymentIntention,
    getTransaction,
    transactionAction('capture_transaction', 'Capture Transaction', 'capture', 'Set confirm_funds_movement to true to capture a Paymob transaction.'),
    transactionAction('refund_transaction', 'Refund Transaction', 'refund', 'Set confirm_funds_movement to true to refund a Paymob transaction.'),
    transactionAction('void_transaction', 'Void Transaction', 'void', 'Set confirm_funds_movement to true to void a Paymob transaction.'),
  ],
  triggers: [webhookReceived],
})
