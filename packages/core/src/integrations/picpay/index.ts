import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://checkout-api.picpay.com'
const API_BASE_URL = `${BASE_URL}/api/v1`
const TOKEN_URL = `${BASE_URL}/oauth2/token`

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

function headersObject(headers: Record<string, unknown> | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (Array.isArray(value)) result[key] = value.map(String).join(', ')
    else if (value !== undefined && value !== null) result[key] = String(value)
  }
  return result
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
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

async function picpayRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, callerOrigin?: string): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'PicPay OAuth access token')}`,
      Accept: 'application/json',
      ...(callerOrigin ? { 'caller-origin': callerOrigin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`PicPay API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const picpayAuth = PieceAuth.OAuth2({
  displayName: 'PicPay OAuth2',
  description: 'Connect PicPay Checkout with a client-credentials OAuth app configured in Weavz.',
  required: true,
  authUrl: TOKEN_URL,
  tokenUrl: TOKEN_URL,
  scope: [],
})
;(picpayAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(picpayAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function createChargeBody(props: {
  merchantChargeId: string
  amount: number
  customer?: unknown
  paymentSource?: string
  smartCheckoutId?: string
  lateCapture?: boolean
    expiration?: string
    deviceInformation?: unknown
    additionalBody?: unknown
}, paymentType: 'PIX' | 'WALLET'): JsonObject {
  const customer = jsonObject(props.customer, 'Customer')
  const deviceInformation = jsonObject(props.deviceInformation, 'Device Information')
  const additionalBody = jsonObject(props.additionalBody, 'Additional Body') ?? {}
  const transaction: JsonObject = cleanObject({
    paymentType,
    amount: Math.floor(Number(props.amount)),
    ...(paymentType === 'PIX' && props.expiration ? { pix: { expiration: props.expiration } } : {}),
  })
  return cleanObject({
    ...additionalBody,
    paymentSource: props.paymentSource ?? 'GATEWAY',
    smartCheckoutId: props.smartCheckoutId,
    merchantChargeId: props.merchantChargeId,
    lateCapture: props.lateCapture,
    ...(paymentType === 'WALLET' && props.expiration ? { expiration: Number(props.expiration) } : {}),
    customer,
    deviceInformation,
    transactions: [transaction],
  })
}

function chargeProps() {
  return {
    merchantChargeId: Property.ShortText({ displayName: 'Merchant Charge ID', description: 'Unique merchant charge identifier.', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in cents.', required: true }),
    customer: Property.Json({ displayName: 'Customer', description: 'PicPay customer object.', required: true }),
    callerOrigin: Property.ShortText({ displayName: 'Caller Origin', required: false }),
    smartCheckoutId: Property.ShortText({ displayName: 'Smart Checkout ID', required: false }),
    paymentSource: Property.StaticDropdown({
      displayName: 'Payment Source',
      required: false,
      defaultValue: 'GATEWAY',
      options: { options: [{ label: 'Gateway', value: 'GATEWAY' }] },
    }),
    lateCapture: Property.Checkbox({ displayName: 'Late Capture', required: false, defaultValue: false }),
    deviceInformation: Property.Json({ displayName: 'Device Information', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body', description: 'Optional PicPay charge fields not modeled above.', required: false }),
  }
}

const createPixChargeAction = createAction({
  name: 'create_pix_charge',
  displayName: 'Create Pix Charge',
  description: 'Create a PicPay Checkout Pix charge.',
  requireAuth: true,
  props: {
    ...chargeProps(),
    expiration: Property.ShortText({ displayName: 'Pix Expiration', description: 'Optional Pix expiration value accepted by PicPay.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Parameters<typeof createChargeBody>[0] & { callerOrigin?: string }
    return picpayRequest(context.auth, '/charge/pix', 'POST', createChargeBody(props, 'PIX'), props.callerOrigin)
  },
})

const createWalletChargeAction = createAction({
  name: 'create_wallet_charge',
  displayName: 'Create Wallet Charge',
  description: 'Create a PicPay Checkout wallet charge.',
  requireAuth: true,
  props: chargeProps(),
  async run(context) {
    const props = context.propsValue as unknown as Parameters<typeof createChargeBody>[0] & { callerOrigin?: string }
    return picpayRequest(context.auth, '/charge/wallet', 'POST', createChargeBody(props, 'WALLET'), props.callerOrigin)
  },
})

const authorizeCardChargeAction = createAction({
  name: 'authorize_card_charge',
  displayName: 'Authorize Card Charge',
  description: 'Authorize a PicPay credit card charge, with optional delayed capture.',
  requireAuth: true,
  props: {
    merchantChargeId: Property.ShortText({ displayName: 'Merchant Charge ID', description: 'Unique merchant charge identifier.', required: true }),
    customer: Property.Json({ displayName: 'Customer', description: 'PicPay customer object.', required: true }),
    transactions: Property.Json({ displayName: 'Transactions', description: 'PicPay transactions array for credit card authorization.', required: true }),
    callerOrigin: Property.ShortText({ displayName: 'Caller Origin', required: false }),
    smartCheckoutId: Property.ShortText({ displayName: 'Smart Checkout ID', required: false }),
    paymentSource: Property.StaticDropdown({
      displayName: 'Payment Source',
      required: false,
      defaultValue: 'GATEWAY',
      options: { options: [{ label: 'Gateway', value: 'GATEWAY' }, { label: 'Checkout', value: 'CHECKOUT' }] },
    }),
    lateCapture: Property.Checkbox({ displayName: 'Late Capture', required: false, defaultValue: false }),
    deviceInformation: Property.Json({ displayName: 'Device Information', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body', description: 'Optional PicPay authorization fields such as receivers or COF data.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      merchantChargeId: string
      customer: unknown
      transactions: unknown
      callerOrigin?: string
      smartCheckoutId?: string
      paymentSource?: string
      lateCapture?: boolean
      deviceInformation?: unknown
      additionalBody?: unknown
    }
    const transactions = Array.isArray(props.transactions)
      ? props.transactions
      : typeof props.transactions === 'string'
        ? JSON.parse(props.transactions)
        : props.transactions
    if (!Array.isArray(transactions)) throw new Error('Transactions must be a JSON array.')
    return picpayRequest(context.auth, '/charge/authorization', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Body') ?? {}),
      paymentSource: props.paymentSource ?? 'GATEWAY',
      smartCheckoutId: props.smartCheckoutId,
      merchantChargeId: props.merchantChargeId,
      lateCapture: props.lateCapture,
      customer: jsonObject(props.customer, 'Customer'),
      deviceInformation: jsonObject(props.deviceInformation, 'Device Information'),
      transactions,
    }), props.callerOrigin)
  },
})

const getChargeAction = createAction({
  name: 'get_charge',
  displayName: 'Get Charge',
  description: 'Find a PicPay Checkout charge by merchant charge ID.',
  requireAuth: true,
  props: {
    merchantChargeId: Property.ShortText({ displayName: 'Merchant Charge ID', required: true }),
    callerOrigin: Property.ShortText({ displayName: 'Caller Origin', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { merchantChargeId: string; callerOrigin?: string }
    const params = new URLSearchParams()
    if (props.callerOrigin) params.set('callerOrigin', props.callerOrigin)
    const query = params.toString()
    return picpayRequest(context.auth, `/charge/${encodeURIComponent(props.merchantChargeId)}${query ? `?${query}` : ''}`)
  },
})

const captureChargeAction = createAction({
  name: 'capture_charge',
  displayName: 'Capture Charge',
  description: 'Capture a previously authorized PicPay credit card charge.',
  requireAuth: true,
  props: {
    merchantChargeId: Property.ShortText({ displayName: 'Merchant Charge ID', required: true }),
    callerOrigin: Property.ShortText({ displayName: 'Caller Origin', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { merchantChargeId: string; callerOrigin?: string }
    return picpayRequest(context.auth, `/charge/${encodeURIComponent(props.merchantChargeId)}/capture`, 'POST', {}, props.callerOrigin)
  },
})

const refundChargeAction = createAction({
  name: 'refund_charge',
  displayName: 'Refund Charge',
  description: 'Cancel all or part of a PicPay charge.',
  requireAuth: true,
  props: {
    merchantChargeId: Property.ShortText({ displayName: 'Merchant Charge ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional refund amount in cents. Omit for a full refund when PicPay permits it.', required: false }),
    callerOrigin: Property.ShortText({ displayName: 'Caller Origin', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { merchantChargeId: string; amount?: number; callerOrigin?: string }
    return picpayRequest(
      context.auth,
      `/charge/${encodeURIComponent(props.merchantChargeId)}/refund`,
      'POST',
      props.amount ? { amount: Math.floor(Number(props.amount)) } : {},
      props.callerOrigin,
    )
  },
})

const chargeWebhookReceivedTrigger = createTrigger({
  name: 'charge_webhook_received',
  displayName: 'Charge Webhook Received',
  description: 'Receive PicPay Checkout charge webhooks and optionally validate the Authorization token header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    authorizationToken: Property.ShortText({ displayName: 'Webhook Authorization Token', description: 'Optional token configured in the PicPay webhook settings.', required: false }),
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      defaultValue: 'any',
      options: {
        options: [
          { label: 'Any', value: 'any' },
          { label: 'Transaction Update Message', value: 'TransactionUpdateMessage' },
          { label: '3DS Challenge Update Message', value: 'Challenge3dsUpdateMessage' },
        ],
      },
    }),
  },
  sampleData: {
    merchantChargeId: 'order-123',
    status: 'PAID',
    eventType: 'TransactionUpdateMessage',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { authorizationToken?: string; eventType?: string }
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const eventType = headerValue(headers, 'event-type') ?? headerValue(headers, 'Event-Type')
    if (props.authorizationToken?.trim()) {
      const actual = headerValue(headers, 'authorization') ?? ''
      if (!secureEqual(actual.trim(), props.authorizationToken.trim())) {
        throw new Error('Invalid PicPay webhook Authorization header.')
      }
    }
    if (props.eventType && props.eventType !== 'any' && eventType !== props.eventType) return []
    return [{
      ...(context.payload.body as JsonObject | undefined ?? {}),
      eventType,
      headers: headersObject(headers),
    }]
  },
})

export const picpay = createPiece({
  displayName: 'PicPay Checkout',
  description: 'PicPay Checkout APIs for charge authorization, capture, Pix, wallet, refund, lookup, and charge webhooks.',
  logoUrl: 'https://weavz.io/integrations/picpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: picpayAuth,
  actions: [createPixChargeAction, createWalletChargeAction, authorizeCardChargeAction, getChargeAction, captureChargeAction, refundChargeAction],
  triggers: [chargeWebhookReceivedTrigger],
})
