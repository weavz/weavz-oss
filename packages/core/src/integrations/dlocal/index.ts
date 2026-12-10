import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DlocalAuth = {
  xLogin: string
  xTransKey: string
  secretKey: string
  environment: 'sandbox' | 'production'
  userAgent?: string
}

function baseUrl(auth: DlocalAuth): string {
  return auth.environment === 'production' ? 'https://api.dlocal.com' : 'https://sandbox.dlocal.com'
}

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

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const value = params.toString()
  return value ? `?${value}` : ''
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

async function hmacHex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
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

async function signedHeaders(auth: DlocalAuth, bodyString: string, extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
  const xDate = new Date().toISOString()
  const signature = await hmacHex(auth.secretKey, `${auth.xLogin}${xDate}${bodyString}`)
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': auth.userAgent?.trim() || 'Weavz/1.0',
    'X-Date': xDate,
    'X-Login': auth.xLogin,
    'X-Trans-Key': auth.xTransKey,
    'X-Version': '2.1',
    Authorization: `V2-HMAC-SHA256, Signature: ${signature}`,
    ...extraHeaders,
  }
}

async function dlocalRequest(
  auth: DlocalAuth,
  path: string,
  method = 'GET',
  body?: JsonObject,
  query?: JsonObject,
  idempotencyKey?: string,
): Promise<unknown> {
  const bodyString = body && method !== 'GET' ? JSON.stringify(body) : ''
  const headers = await signedHeaders(auth, bodyString, idempotencyKey?.trim() ? { 'X-Idempotency-Key': idempotencyKey.trim() } : undefined)
  if (!bodyString) delete headers['Content-Type']
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`dLocal API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function paymentIdPath(paymentId: string): string {
  return `/payments/${encodeURIComponent(paymentId)}`
}

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a dLocal pay-in payment. Use redirect/APM/tokenized methods; do not submit raw card data through this action.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code.', required: true }),
    country: Property.ShortText({ displayName: 'Country', description: 'ISO 3166-1 alpha-2 country code.', required: true }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: true }),
    paymentMethodFlow: Property.StaticDropdown({
      displayName: 'Payment Method Flow',
      required: true,
      defaultValue: 'REDIRECT',
      options: {
        options: [
          { label: 'Redirect', value: 'REDIRECT' },
          { label: 'Direct', value: 'DIRECT' },
        ],
      },
    }),
    payer: Property.Json({ displayName: 'Payer', description: 'dLocal payer object.', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Payment Fields', description: 'Optional dLocal pay-in fields such as callback_url or tokenized method details.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional dLocal X-Idempotency-Key, max 42 characters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      amount: number
      currency: string
      country: string
      paymentMethodId: string
      paymentMethodFlow: string
      payer: unknown
      orderId?: string
      description?: string
      notificationUrl?: string
      additionalBody?: unknown
      idempotencyKey?: string
    }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    if (props.idempotencyKey && props.idempotencyKey.length > 42) {
      throw new Error('dLocal idempotency keys must be at most 42 characters.')
    }
    const body = cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Payment Fields') ?? {}),
      amount: Number(props.amount),
      currency: props.currency,
      country: props.country,
      payment_method_id: props.paymentMethodId,
      payment_method_flow: props.paymentMethodFlow,
      payer: jsonObject(props.payer, 'Payer'),
      order_id: props.orderId,
      description: props.description,
      notification_url: props.notificationUrl,
    })
    return dlocalRequest(auth, '/payments', 'POST', body, undefined, props.idempotencyKey)
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Retrieve a dLocal pay-in payment by payment ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentId: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, paymentIdPath(props.paymentId))
  },
})

const getPaymentStatusAction = createAction({
  name: 'get_payment_status',
  displayName: 'Get Payment Status',
  description: 'Retrieve the current dLocal status for a pay-in payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentId: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, `${paymentIdPath(props.paymentId)}/status`)
  },
})

const searchPaymentMethodsAction = createAction({
  name: 'search_payment_methods',
  displayName: 'Search Payment Methods',
  description: 'List dLocal pay-in payment methods available for a country.',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', description: 'ISO 3166-1 alpha-2 country code.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { country: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, '/payments-methods', 'GET', undefined, { country: props.country })
  },
})

const captureAuthorizationAction = createAction({
  name: 'capture_authorization',
  displayName: 'Capture Authorization',
  description: 'Capture a dLocal authorization, either fully or partially.',
  requireAuth: true,
  props: {
    authorizationId: Property.ShortText({ displayName: 'Authorization ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Required when amount is provided.', required: false }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Capture Fields', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional dLocal X-Idempotency-Key, max 42 characters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      authorizationId: string
      amount?: number
      currency?: string
      orderId?: string
      additionalBody?: unknown
      idempotencyKey?: string
    }
    if (props.amount !== undefined && !props.currency) {
      throw new Error('Currency is required when amount is provided.')
    }
    if (props.idempotencyKey && props.idempotencyKey.length > 42) {
      throw new Error('dLocal idempotency keys must be at most 42 characters.')
    }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, '/payments', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Capture Fields') ?? {}),
      authorization_id: props.authorizationId,
      amount: props.amount,
      currency: props.currency,
      order_id: props.orderId,
    }), undefined, props.idempotencyKey)
  },
})

const cancelPaymentAction = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel a pending payment or uncaptured authorization.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment or Authorization ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentId: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, `${paymentIdPath(props.paymentId)}/cancel`, 'POST', {})
  },
})

const makeRefundAction = createAction({
  name: 'make_refund',
  displayName: 'Make Refund',
  description: 'Create a dLocal refund for an existing payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    orderRefundId: Property.ShortText({ displayName: 'Order Refund ID', required: false }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Refund Fields', description: 'Optional dLocal refund fields such as beneficiary or bank details.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional dLocal X-Idempotency-Key, max 42 characters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      paymentId: string
      amount?: number
      currency?: string
      notificationUrl?: string
      orderRefundId?: string
      description?: string
      additionalBody?: unknown
      idempotencyKey?: string
    }
    if (props.idempotencyKey && props.idempotencyKey.length > 42) {
      throw new Error('dLocal idempotency keys must be at most 42 characters.')
    }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, '/refunds', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Refund Fields') ?? {}),
      payment_id: props.paymentId,
      amount: props.amount,
      currency: props.currency,
      notification_url: props.notificationUrl,
      order_refund_id: props.orderRefundId,
      description: props.description,
    }), undefined, props.idempotencyKey)
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Retrieve a dLocal refund by refund ID.',
  requireAuth: true,
  props: {
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { refundId: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, `/refunds/${encodeURIComponent(props.refundId)}`)
  },
})

const getRefundStatusAction = createAction({
  name: 'get_refund_status',
  displayName: 'Get Refund Status',
  description: 'Retrieve the status of a dLocal refund.',
  requireAuth: true,
  props: {
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { refundId: string }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    return dlocalRequest(auth, `/refunds/${encodeURIComponent(props.refundId)}/status`)
  },
})

const paymentNotificationReceivedTrigger = createTrigger({
  name: 'payment_notification_received',
  displayName: 'Payment Notification Received',
  description: 'Receive dLocal pay-in notifications and verify the V2-HMAC-SHA256 signature when enabled.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
  },
  sampleData: {
    id: 'D-1234567890',
    status: 'PAID',
    amount: 100,
    currency: 'USD',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { requireValidSignature?: boolean }
    const auth = customAuthProps<DlocalAuth>(context.auth, 'dLocal authentication')
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(context.payload.body ?? {})
    const authorization = headerValue(headers, 'authorization') ?? ''
    const xDate = headerValue(headers, 'x-date') ?? ''
    const expectedSignature = await hmacHex(auth.secretKey, `${auth.xLogin}${xDate}${rawBody}`)
    const signature = authorization.match(/Signature:\s*([a-fA-F0-9]+)/)?.[1] ?? ''
    const signatureVerified = Boolean(signature && secureEqual(signature.toLowerCase(), expectedSignature.toLowerCase()))
    if ((props.requireValidSignature ?? true) && !signatureVerified) {
      throw new Error('Invalid dLocal notification signature.')
    }
    return [{
      ...(context.payload.body as JsonObject | undefined ?? {}),
      signatureVerified,
    }]
  },
})

export const dlocal = createPiece({
  displayName: 'dLocal',
  description: 'dLocal pay-ins for payment creation, capture, cancellation, refunds, status lookup, payment methods, and signed notifications.',
  logoUrl: 'https://weavz.io/integrations/dlocal.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your dLocal Payins API credentials.',
    required: true,
    props: {
      xLogin: Property.ShortText({ displayName: 'X-Login', required: true }),
      xTransKey: PieceAuth.SecretText({ displayName: 'X-Trans-Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', description: 'Secret key used for V2-HMAC-SHA256 signing.', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
      userAgent: Property.ShortText({ displayName: 'User-Agent', required: false, defaultValue: 'Weavz/1.0' }),
    },
  }),
  actions: [
    createPaymentAction,
    getPaymentAction,
    getPaymentStatusAction,
    searchPaymentMethodsAction,
    captureAuthorizationAction,
    cancelPaymentAction,
    makeRefundAction,
    getRefundAction,
    getRefundStatusAction,
  ],
  triggers: [paymentNotificationReceivedTrigger],
})
