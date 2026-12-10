import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://business.coinbase.com/api/v1'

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

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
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

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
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

async function coinbaseBusinessRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject, idempotencyKey?: string): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretTextValue(auth, 'Coinbase Business JWT bearer token')}`,
    Accept: 'application/json',
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    bodyString = JSON.stringify(body)
  }
  if (idempotencyKey?.trim()) headers['X-Idempotency-Key'] = idempotencyKey.trim()
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Coinbase Business API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const createCheckoutAction = createAction({
  name: 'create_checkout',
  displayName: 'Create Checkout',
  description: 'Create a Coinbase Business Checkout payment request.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', description: 'Checkout amount as a decimal string, for example 25.00.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Currency code accepted by Coinbase Business Checkout.', required: true, defaultValue: 'USDC' }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    successRedirectUrl: Property.ShortText({ displayName: 'Success Redirect URL', required: false }),
    failRedirectUrl: Property.ShortText({ displayName: 'Fail Redirect URL', required: false }),
    expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'Optional ISO 8601 expiry datetime.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Checkout Fields', description: 'Optional current Coinbase Business Checkout fields not modeled above.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional UUID v4 X-Idempotency-Key for safe retries.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      amount: string
      currency: string
      description?: string
      metadata?: unknown
      successRedirectUrl?: string
      failRedirectUrl?: string
      expiresAt?: string
      additionalBody?: unknown
      idempotencyKey?: string
    }
    const body = cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Checkout Fields') ?? {}),
      amount: props.amount,
      currency: props.currency,
      description: props.description,
      metadata: jsonObject(props.metadata, 'Metadata'),
      successRedirectUrl: props.successRedirectUrl,
      failRedirectUrl: props.failRedirectUrl,
      expiresAt: props.expiresAt,
    })
    return coinbaseBusinessRequest(context.auth, '/checkouts', 'POST', body, undefined, props.idempotencyKey)
  },
})

const listCheckoutsAction = createAction({
  name: 'list_checkouts',
  displayName: 'List Checkouts',
  description: 'List Coinbase Business Checkouts with optional status and pagination filters.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'ACTIVE' },
          { label: 'Processing', value: 'PROCESSING' },
          { label: 'Deactivated', value: 'DEACTIVATED' },
          { label: 'Expired', value: 'EXPIRED' },
          { label: 'Completed', value: 'COMPLETED' },
          { label: 'Failed', value: 'FAILED' },
          { label: 'Refunded', value: 'REFUNDED' },
          { label: 'Partially Refunded', value: 'PARTIALLY_REFUNDED' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; pageToken?: string; status?: string }
    return coinbaseBusinessRequest(context.auth, '/checkouts', 'GET', undefined, {
      pageSize: props.pageSize,
      pageToken: props.pageToken,
      status: props.status,
    })
  },
})

const getCheckoutAction = createAction({
  name: 'get_checkout',
  displayName: 'Get Checkout',
  description: 'Retrieve a Coinbase Business Checkout by ID.',
  requireAuth: true,
  props: {
    checkoutId: Property.ShortText({ displayName: 'Checkout ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { checkoutId: string }
    return coinbaseBusinessRequest(context.auth, `/checkouts/${encodeURIComponent(props.checkoutId)}`)
  },
})

const deactivateCheckoutAction = createAction({
  name: 'deactivate_checkout',
  displayName: 'Deactivate Checkout',
  description: 'Deactivate an active Coinbase Business Checkout.',
  requireAuth: true,
  props: {
    checkoutId: Property.ShortText({ displayName: 'Checkout ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { checkoutId: string }
    return coinbaseBusinessRequest(context.auth, `/checkouts/${encodeURIComponent(props.checkoutId)}/deactivate`, 'POST', {})
  },
})

const refundCheckoutAction = createAction({
  name: 'refund_checkout',
  displayName: 'Refund Checkout',
  description: 'Initiate a full or partial refund for a completed Coinbase Business Checkout.',
  requireAuth: true,
  props: {
    checkoutId: Property.ShortText({ displayName: 'Checkout ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Refund amount as a decimal string, for example 25.00.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'USDC' }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Refund Fields', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional UUID v4 X-Idempotency-Key for safe retries.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      checkoutId: string
      amount: string
      currency: string
      reason?: string
      additionalBody?: unknown
      idempotencyKey?: string
    }
    return coinbaseBusinessRequest(context.auth, `/checkouts/${encodeURIComponent(props.checkoutId)}/refund`, 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Refund Fields') ?? {}),
      amount: props.amount,
      currency: props.currency,
      reason: props.reason,
    }), undefined, props.idempotencyKey)
  },
})

function parseHook0Signature(header: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const part of header.split(',')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    result[part.slice(0, index).trim()] = part.slice(index + 1).trim()
  }
  return result
}

async function verifyHook0Signature(secret: string, headers: Record<string, unknown> | undefined, rawBody: string, maxAgeMinutes: number): Promise<boolean> {
  const signatureHeader = headerValue(headers, 'x-hook0-signature') ?? ''
  const parts = parseHook0Signature(signatureHeader)
  const timestamp = Number(parts.t)
  if (!Number.isFinite(timestamp)) return false
  const ageMs = Math.abs(Date.now() - timestamp * 1000)
  if (maxAgeMinutes > 0 && ageMs > maxAgeMinutes * 60_000) return false
  const signedHeaders = parts.h ?? ''
  const headerValues = signedHeaders
    ? signedHeaders.split(/\s+/).filter(Boolean).map((name) => headerValue(headers, name) ?? '').join('.')
    : ''
  const payload = `${parts.t}.${signedHeaders}.${headerValues}.${rawBody}`
  const expected = await hmacSha256Hex(secret, payload)
  return Boolean(parts.v1 && secureEqual(parts.v1.toLowerCase(), expected.toLowerCase()))
}

const checkoutWebhookReceivedTrigger = createTrigger({
  name: 'checkout_webhook_received',
  displayName: 'Checkout Webhook Received',
  description: 'Receive Coinbase Business Checkout webhooks and optionally verify the X-Hook0-Signature header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    webhookSecret: Property.ShortText({ displayName: 'Webhook Secret', description: 'Optional secret from the Coinbase Business webhook subscription metadata.', required: false }),
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      defaultValue: 'any',
      options: {
        options: [
          { label: 'Any', value: 'any' },
          { label: 'Payment Success', value: 'checkout.payment.success' },
          { label: 'Payment Failed', value: 'checkout.payment.failed' },
          { label: 'Expired', value: 'checkout.expired' },
          { label: 'Refund Success', value: 'checkout.refund.success' },
          { label: 'Refund Failed', value: 'checkout.refund.failed' },
        ],
      },
    }),
    maxAgeMinutes: Property.Number({ displayName: 'Max Signature Age Minutes', required: false, defaultValue: 5 }),
  },
  sampleData: {
    type: 'checkout.payment.success',
    data: { id: 'checkout_123', status: 'COMPLETED' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { webhookSecret?: string; eventType?: string; maxAgeMinutes?: number }
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const body = (context.payload.body ?? {}) as JsonObject
    const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(body)
    const eventType = typeof body.type === 'string' ? body.type : typeof body.eventType === 'string' ? body.eventType : undefined
    if (props.eventType && props.eventType !== 'any' && eventType !== props.eventType) return []
    let signatureVerified: boolean | undefined
    if (props.webhookSecret?.trim()) {
      signatureVerified = await verifyHook0Signature(props.webhookSecret.trim(), headers, rawBody, props.maxAgeMinutes ?? 5)
      if (!signatureVerified) throw new Error('Invalid Coinbase Business webhook signature.')
    }
    return [{
      ...body,
      eventType,
      signatureVerified,
    }]
  },
})

export const coinbaseBusiness = createPiece({
  displayName: 'Coinbase Business',
  description: 'Coinbase Business Checkout APIs for hosted crypto checkout creation, lookup, deactivation, refunds, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/coinbase-business.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'JWT Bearer Token',
    description: 'A Coinbase Business API JWT bearer token generated from your CDP API key outside Weavz.',
    required: true,
  }),
  actions: [createCheckoutAction, listCheckoutsAction, getCheckoutAction, deactivateCheckoutAction, refundCheckoutAction],
  triggers: [checkoutWebhookReceivedTrigger],
})
