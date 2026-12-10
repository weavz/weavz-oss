import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type DokuAuth = {
  dokuClientIdentifier?: string
  clientId?: string
  secretKey: string
  environment?: string
}

function getAuth(auth: unknown): DokuAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: DokuAuth }).props : auth as DokuAuth | undefined
  if (!(value?.dokuClientIdentifier ?? value?.clientId) || !value.secretKey) throw new Error('DOKU client identifier and secret key are required.')
  return value
}

function dokuClientIdentifier(auth: DokuAuth): string {
  const value = auth.dokuClientIdentifier ?? auth.clientId
  if (!value) throw new Error('DOKU client identifier is required.')
  return value
}

function baseUrl(auth: DokuAuth): string {
  return auth.environment === 'production' ? 'https://api.doku.com' : 'https://api-sandbox.doku.com'
}

function uuidLike(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16)
    return (char === 'x' ? value : (value & 0x3) | 0x8).toString(16)
  })
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function sha256Base64(message: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message))
  return toBase64(digest)
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return toBase64(signature)
}

async function dokuSignature(auth: DokuAuth, requestId: string, timestamp: string, target: string, body: string, method: string): Promise<string> {
  const clientIdentifier = dokuClientIdentifier(auth)
  const components = [
    `Client-Id:${clientIdentifier}`,
    `Request-Id:${requestId}`,
    `Request-Timestamp:${timestamp}`,
    `Request-Target:${target}`,
  ]
  if (method !== 'GET') components.push(`Digest:${await sha256Base64(body)}`)
  return `HMACSHA256=${await hmacSha256Base64(auth.secretKey, components.join('\n'))}`
}

async function dokuRequest(auth: DokuAuth, path: string, body: unknown, requestId?: string) {
  const actualRequestId = requestId || uuidLike()
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const encodedBody = JSON.stringify(body ?? {})
  const signature = await dokuSignature(auth, actualRequestId, timestamp, path, encodedBody, 'POST')
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      'Client-Id': dokuClientIdentifier(auth),
      'Request-Id': actualRequestId,
      'Request-Timestamp': timestamp,
      'Signature': signature,
      'Content-Type': 'application/json',
    },
    body: encodedBody,
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`DOKU API error (${response.status}): ${text}`)
  return data
}

async function verifyDokuWebhook(auth: DokuAuth, headers: Record<string, unknown> | undefined, rawBody: string | undefined, target: string | undefined): Promise<boolean | null> {
  const signature = String(headers?.signature ?? headers?.Signature ?? '')
  const requestId = String(headers?.['request-id'] ?? headers?.['Request-Id'] ?? '')
  const timestamp = String(headers?.['request-timestamp'] ?? headers?.['Request-Timestamp'] ?? '')
  if (!signature || !requestId || !timestamp || !rawBody || !target) return null
  const expected = await dokuSignature(auth, requestId, timestamp, target, rawBody, 'POST')
  return signature === expected
}

const createCheckoutPayment = createAction({
  name: 'create_checkout_payment',
  displayName: 'Create Checkout Payment',
  description: 'Create a DOKU Checkout payment URL for hosted payment collection.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order', description: 'DOKU order object with amount and invoice_number.', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'DOKU payment object.', required: false }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    additional_info: Property.Json({ displayName: 'Additional Info', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', description: 'Optional idempotent merchant request ID.', required: false }),
  },
  async run(context) {
    const { request_id, ...body } = context.propsValue as Record<string, unknown>
    return dokuRequest(getAuth(context.auth), '/checkout/v1/payment', body, request_id as string | undefined)
  },
})

const createCardPaymentPage = createAction({
  name: 'create_card_payment_page',
  displayName: 'Create Card Payment Page',
  description: 'Generate a DOKU card payment page URL.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'Use type SALE or AUTHORIZE as supported by the card payment page.', required: true }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    additional_info: Property.Json({ displayName: 'Additional Info', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
  },
  async run(context) {
    const { request_id, ...body } = context.propsValue as Record<string, unknown>
    return dokuRequest(getAuth(context.auth), '/credit-card/v1/payment-page', body, request_id as string | undefined)
  },
})

const captureAuthorization = createAction({
  name: 'capture_authorization',
  displayName: 'Capture Authorization',
  description: 'Capture a DOKU card authorization by authorize_id.',
  requireAuth: true,
  props: {
    authorize_id: Property.ShortText({ displayName: 'Authorize ID', required: true }),
    capture_amount: Property.Number({ displayName: 'Capture Amount', required: false }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { authorize_id, capture_amount, request_id, confirm_funds_movement } = context.propsValue as {
      authorize_id: string; capture_amount?: number; request_id?: string; confirm_funds_movement: boolean
    }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to capture a DOKU authorization.')
    return dokuRequest(getAuth(context.auth), '/credit-card/capture', { payment: { authorize_id, capture_amount } }, request_id)
  },
})

const refundCardPayment = createAction({
  name: 'refund_card_payment',
  displayName: 'Refund Card Payment',
  description: 'Request a DOKU card void or refund.',
  requireAuth: true,
  props: {
    request_body: Property.Json({ displayName: 'Refund Body', description: 'DOKU refund body for /credit-card/refund.', required: true }),
    request_id: Property.ShortText({ displayName: 'Request ID', required: false }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { request_body, request_id, confirm_funds_movement } = context.propsValue as { request_body: unknown; request_id?: string; confirm_funds_movement: boolean }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to refund a DOKU card payment.')
    return dokuRequest(getAuth(context.auth), '/credit-card/refund', request_body, request_id)
  },
})

const notificationReceived = createTrigger({
  name: 'notification_received',
  displayName: 'Notification Received',
  description: 'Receive a DOKU payment notification and verify the HMAC signature when raw body and request target are available.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    request_target: Property.ShortText({ displayName: 'Request Target', description: 'Path portion of this webhook URL, for example /webhooks/doku.', required: false }),
    require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }),
  },
  sampleData: { order: { invoice_number: 'INV-001', amount: 10000 }, payment: { status: 'SUCCESS' }, _signature_verified: true },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) {
    const props = context.propsValue as { request_target?: string; require_valid_signature?: boolean }
    const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : undefined
    const verified = await verifyDokuWebhook(getAuth(context.auth), context.payload.headers as Record<string, unknown> | undefined, rawBody, props.request_target)
    if (props.require_valid_signature && verified !== true) throw new Error('DOKU webhook signature verification failed or raw body/request target was unavailable.')
    return [{ ...(context.payload.body as Record<string, unknown> ?? {}), _signature_verified: verified }]
  },
})

export const doku = createPiece({
  displayName: 'DOKU',
  description: 'Create DOKU Checkout and card payment pages, capture authorizations, request refunds, and receive signed notifications.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/doku.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'DOKU non-SNAP API credentials. Requests are signed with HMAC-SHA256 using Client-Id, Request-Id, Request-Timestamp, Request-Target, and Digest.',
    props: {
      dokuClientIdentifier: PieceAuth.SecretText({ displayName: 'DOKU Client Identifier', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [createCheckoutPayment, createCardPaymentPage, captureAuthorization, refundCardPayment],
  triggers: [notificationReceived],
})
