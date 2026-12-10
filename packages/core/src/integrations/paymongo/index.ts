import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.paymongo.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function base64Encode(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]
    const b = bytes[index + 1] ?? 0
    const c = bytes[index + 2] ?? 0
    const triplet = (a << 16) | (b << 8) | c
    output += alphabet[(triplet >> 18) & 63]
    output += alphabet[(triplet >> 12) & 63]
    output += index + 1 < bytes.length ? alphabet[(triplet >> 6) & 63] : '='
    output += index + 2 < bytes.length ? alphabet[triplet & 63] : '='
  }
  return output
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function resource(attributes: JsonObject, type?: string): JsonObject {
  return {
    data: cleanObject({
      type,
      attributes: cleanObject(attributes),
    }),
  }
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function paymongoRequest(
  auth: unknown,
  path: string,
  method = 'GET',
  body?: JsonObject,
  queryParams?: JsonObject,
  idempotencyKey?: string,
) {
  const headers: Record<string, string> = {
    Authorization: `Basic ${base64Encode(`${secretTextValue(auth, 'PayMongo secret key')}:`)}`,
    Accept: 'application/json',
  }
  if (body !== undefined && method !== 'GET') headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`PayMongo API error (${response.status}): ${payload?.errors ? JSON.stringify(payload.errors) : payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const idempotencyKeyProp = Property.ShortText({
  displayName: 'Idempotency Key',
  description: 'Optional unique key for safely retrying POST requests.',
  required: false,
})

const createPaymentIntentAction = createAction({
  name: 'create_payment_intent',
  displayName: 'Create Payment Intent',
  description: 'Create a PayMongo payment intent for card, e-wallet, online banking, or other supported rails.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the currency subunit.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'PHP' }),
    paymentMethodAllowed: Property.Json({ displayName: 'Allowed Payment Methods', description: 'Array such as ["card","gcash","paymaya","grab_pay"].', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    statementDescriptor: Property.ShortText({ displayName: 'Statement Descriptor', required: false }),
    captureType: Property.StaticDropdown({
      displayName: 'Capture Type',
      required: false,
      defaultValue: 'automatic',
      options: { options: [
        { label: 'Automatic', value: 'automatic' },
        { label: 'Manual', value: 'manual' },
      ] },
    }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/payment_intents', 'POST', resource({
      amount: Math.floor(Number(props.amount)),
      currency: props.currency,
      payment_method_allowed: props.paymentMethodAllowed,
      description: props.description,
      statement_descriptor: props.statementDescriptor,
      capture_type: props.captureType,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getPaymentIntentAction = createAction({
  name: 'get_payment_intent',
  displayName: 'Get Payment Intent',
  description: 'Get a PayMongo payment intent by ID.',
  requireAuth: true,
  props: {
    paymentIntentId: Property.ShortText({ displayName: 'Payment Intent ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { paymentIntentId: string }
    return paymongoRequest(context.auth, `/v1/payment_intents/${encodeURIComponent(props.paymentIntentId)}`)
  },
})

const capturePaymentIntentAction = createAction({
  name: 'capture_payment_intent',
  displayName: 'Capture Payment Intent',
  description: 'Capture a manually captured PayMongo payment intent. This can settle an authorized payment.',
  requireAuth: true,
  props: {
    paymentIntentId: Property.ShortText({ displayName: 'Payment Intent ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional amount in the currency subunit for partial capture where supported.', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(
      context.auth,
      `/v1/payment_intents/${encodeURIComponent(String(props.paymentIntentId))}/capture`,
      'POST',
      resource({ amount: props.amount ? Math.floor(Number(props.amount)) : undefined }),
      undefined,
      typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    )
  },
})

const cancelPaymentIntentAction = createAction({
  name: 'cancel_payment_intent',
  displayName: 'Cancel Payment Intent',
  description: 'Cancel a PayMongo payment intent that has not completed.',
  requireAuth: true,
  props: {
    paymentIntentId: Property.ShortText({ displayName: 'Payment Intent ID', required: true }),
    cancellationReason: Property.ShortText({ displayName: 'Cancellation Reason', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(
      context.auth,
      `/v1/payment_intents/${encodeURIComponent(String(props.paymentIntentId))}/cancel`,
      'POST',
      resource({ cancellation_reason: props.cancellationReason }),
      undefined,
      typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    )
  },
})

const attachPaymentIntentAction = createAction({
  name: 'attach_payment_intent',
  displayName: 'Attach Payment Intent',
  description: 'Attach a payment method to a PayMongo payment intent.',
  requireAuth: true,
  props: {
    paymentIntentId: Property.ShortText({ displayName: 'Payment Intent ID', required: true }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: true }),
    clientKey: Property.ShortText({ displayName: 'Client Key', required: true }),
    returnUrl: Property.ShortText({ displayName: 'Return URL', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(
      context.auth,
      `/v1/payment_intents/${encodeURIComponent(String(props.paymentIntentId))}/attach`,
      'POST',
      resource({
        payment_method: props.paymentMethodId,
        client_key: props.clientKey,
        return_url: props.returnUrl,
      }),
      undefined,
      typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    )
  },
})

const createCheckoutSessionAction = createAction({
  name: 'create_checkout_session',
  displayName: 'Create Checkout Session',
  description: 'Create a PayMongo hosted checkout session.',
  requireAuth: true,
  props: {
    lineItems: Property.Json({ displayName: 'Line Items', description: 'Array of checkout line items.', required: true }),
    paymentMethodTypes: Property.Json({ displayName: 'Payment Method Types', description: 'Optional array such as ["card","gcash","paymaya"].', required: false }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    referenceNumber: Property.ShortText({ displayName: 'Reference Number', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/checkout_sessions', 'POST', resource({
      line_items: props.lineItems,
      payment_method_types: props.paymentMethodTypes,
      success_url: props.successUrl,
      cancel_url: props.cancelUrl,
      customer_email: props.customerEmail,
      description: props.description,
      reference_number: props.referenceNumber,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getCheckoutSessionAction = createAction({
  name: 'get_checkout_session',
  displayName: 'Get Checkout Session',
  description: 'Get a PayMongo checkout session by ID.',
  requireAuth: true,
  props: {
    checkoutSessionId: Property.ShortText({ displayName: 'Checkout Session ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { checkoutSessionId: string }
    return paymongoRequest(context.auth, `/v1/checkout_sessions/${encodeURIComponent(props.checkoutSessionId)}`)
  },
})

const expireCheckoutSessionAction = createAction({
  name: 'expire_checkout_session',
  displayName: 'Expire Checkout Session',
  description: 'Expire an open PayMongo checkout session so it can no longer be paid.',
  requireAuth: true,
  props: {
    checkoutSessionId: Property.ShortText({ displayName: 'Checkout Session ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(
      context.auth,
      `/v1/checkout_sessions/${encodeURIComponent(String(props.checkoutSessionId))}/expire`,
      'POST',
      resource({}),
      undefined,
      typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    )
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List PayMongo payments with cursor and status filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    createdAt: Property.ShortText({ displayName: 'Created At', description: 'Exact created_at timestamp filter if needed.', required: false }),
    createdAtGte: Property.ShortText({ displayName: 'Created At >=', required: false }),
    createdAtLte: Property.ShortText({ displayName: 'Created At <=', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/payments', 'GET', undefined, {
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      before: props.before,
      after: props.after,
      status: props.status,
      created_at: props.createdAt,
      'created_at.gte': props.createdAtGte,
      'created_at.lte': props.createdAtLte,
    })
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get a PayMongo payment by ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { paymentId: string }
    return paymongoRequest(context.auth, `/v1/payments/${encodeURIComponent(props.paymentId)}`)
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a PayMongo refund for a payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the currency subunit.', required: true }),
    reason: Property.StaticDropdown({
      displayName: 'Reason',
      required: false,
      options: { options: [
        { label: 'Duplicate', value: 'duplicate' },
        { label: 'Fraudulent', value: 'fraudulent' },
        { label: 'Requested by Customer', value: 'requested_by_customer' },
        { label: 'Other', value: 'others' },
      ] },
    }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/refunds', 'POST', resource({
      payment_id: props.paymentId,
      amount: Math.floor(Number(props.amount)),
      reason: props.reason,
      notes: props.notes,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Get a PayMongo refund by ID.',
  requireAuth: true,
  props: {
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { refundId: string }
    return paymongoRequest(context.auth, `/v1/refunds/${encodeURIComponent(props.refundId)}`)
  },
})

const listRefundsAction = createAction({
  name: 'list_refunds',
  displayName: 'List Refunds',
  description: 'List PayMongo refunds with optional cursor filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/refunds', 'GET', undefined, {
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      before: props.before,
      after: props.after,
      payment_id: props.paymentId,
    })
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a PayMongo customer.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/customers', 'POST', resource({
      first_name: props.firstName,
      last_name: props.lastName,
      email: props.email,
      phone: props.phone,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a PayMongo customer by ID.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { customerId: string }
    return paymongoRequest(context.auth, `/v1/customers/${encodeURIComponent(props.customerId)}`)
  },
})

const updateCustomerAction = createAction({
  name: 'update_customer',
  displayName: 'Update Customer',
  description: 'Update a PayMongo customer profile.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, `/v1/customers/${encodeURIComponent(String(props.customerId))}`, 'PATCH', resource({
      first_name: props.firstName,
      last_name: props.lastName,
      email: props.email,
      phone: props.phone,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const deleteCustomerAction = createAction({
  name: 'delete_customer',
  displayName: 'Delete Customer',
  description: 'Delete a PayMongo customer by ID.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(
      context.auth,
      `/v1/customers/${encodeURIComponent(String(props.customerId))}`,
      'DELETE',
      undefined,
      undefined,
      typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    )
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a PayMongo webhook endpoint for payment, checkout, and refund events.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Json({ displayName: 'Events', description: 'Array of event types.', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/webhooks', 'POST', resource({
      url: props.url,
      events: props.events,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List PayMongo webhook endpoints.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, '/v1/webhooks', 'GET', undefined, {
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      before: props.before,
      after: props.after,
    })
  },
})

const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get a PayMongo webhook endpoint by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string }
    return paymongoRequest(context.auth, `/v1/webhooks/${encodeURIComponent(props.webhookId)}`)
  },
})

const enableWebhookAction = createAction({
  name: 'enable_webhook',
  displayName: 'Enable Webhook',
  description: 'Enable a PayMongo webhook endpoint.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, `/v1/webhooks/${encodeURIComponent(String(props.webhookId))}/enable`, 'POST', resource({}), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const disableWebhookAction = createAction({
  name: 'disable_webhook',
  displayName: 'Disable Webhook',
  description: 'Disable a PayMongo webhook endpoint so it stops sending events.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return paymongoRequest(context.auth, `/v1/webhooks/${encodeURIComponent(String(props.webhookId))}/disable`, 'POST', resource({}), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function payloadBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawPayload(context: any, body: JsonObject): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

function parseSignatureHeader(header?: string): JsonObject {
  const parsed: JsonObject = {}
  for (const part of (header ?? '').split(',')) {
    const [key, ...rest] = part.trim().split('=')
    if (!key || rest.length === 0) continue
    parsed[key] = rest.join('=')
  }
  return parsed
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let index = 0; index < a.length; index += 1) result |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return result === 0
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return bytesToHex(new Uint8Array(signature))
}

async function verifyPaymongoSignature(secret: string | undefined, headers: JsonObject | undefined, rawBody: string, mode?: string): Promise<boolean | undefined> {
  if (!secret) return undefined
  const parsed = parseSignatureHeader(headerValue(headers, 'Paymongo-Signature') ?? headerValue(headers, 'X-Paymongo-Signature'))
  const timestamp = typeof parsed.t === 'string' ? parsed.t : undefined
  const candidates = [
    ...(mode !== 'live' && typeof parsed.te === 'string' ? [parsed.te] : []),
    ...(mode !== 'test' && typeof parsed.li === 'string' ? [parsed.li] : []),
  ]
  if (!timestamp || candidates.length === 0) return false
  const expectedWithTimestamp = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`)
  const expectedRawBody = await hmacSha256Hex(secret, rawBody)
  return candidates.some(candidate => constantTimeEqual(candidate, expectedWithTimestamp) || constantTimeEqual(candidate, expectedRawBody))
}

function eventAttributes(body: JsonObject): JsonObject {
  return objectValue(objectValue(body.data)?.attributes) ?? objectValue(body.attributes) ?? {}
}

function eventResourceAttributes(body: JsonObject): JsonObject {
  return objectValue(objectValue(eventAttributes(body).data)?.attributes) ?? {}
}

function eventType(body: JsonObject): string {
  return String(eventAttributes(body).type ?? body.type ?? '')
}

function eventStatus(body: JsonObject): string {
  return String(eventResourceAttributes(body).status ?? eventAttributes(body).status ?? body.status ?? '')
}

function eventId(body: JsonObject): string {
  const data = objectValue(body.data)
  const resource = objectValue(eventAttributes(body).data)
  return String(data?.id ?? resource?.id ?? body.id ?? JSON.stringify(body).slice(0, 120))
}

async function filteredWebhookEvents(context: any, defaults?: { events?: string[]; statuses?: string[] }) {
  const props = context.propsValue as { webhookSecret?: string; signatureMode?: string; events?: string[]; statuses?: string[]; requireValidSignature?: boolean }
  const body = payloadBody(context)
  const headers = objectValue(context.payload?.headers)
  const rawBody = rawPayload(context, body)
  const signatureVerified = await verifyPaymongoSignature(props.webhookSecret, headers, rawBody, props.signatureMode)
  if (props.requireValidSignature !== false && signatureVerified !== true) return []
  const selectedEvents = props.events?.length ? props.events : defaults?.events
  const selectedStatuses = props.statuses?.length ? props.statuses : defaults?.statuses
  if (selectedEvents?.length && !selectedEvents.includes(eventType(body))) return []
  if (selectedStatuses?.length && !selectedStatuses.includes(eventStatus(body))) return []
  return [{
    ...body,
    _dedupe_key: `paymongo:${eventType(body)}:${eventId(body)}`,
    _signature_verified: signatureVerified === true,
  }]
}

const webhookProps = {
  webhookSecret: Property.ShortText({
    displayName: 'Webhook Secret',
    description: 'Secret from the PayMongo webhook endpoint.',
    required: true,
  }),
  signatureMode: Property.StaticDropdown({
    displayName: 'Signature Mode',
    required: false,
    defaultValue: 'auto',
    options: { options: [
      { label: 'Auto', value: 'auto' },
      { label: 'Test', value: 'test' },
      { label: 'Live', value: 'live' },
    ] },
  }),
  events: Property.Array({ displayName: 'Event Types', required: false }),
  statuses: Property.Array({ displayName: 'Statuses', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive PayMongo webhook events after verifying the Paymongo-Signature HMAC-SHA256 header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    data: {
      id: 'evt_test_123',
      type: 'event',
      attributes: {
        type: 'payment.paid',
        data: { id: 'pay_123', type: 'payment', attributes: { status: 'paid', amount: 10000, currency: 'PHP' } },
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context)
  },
})

const paymentPaidTrigger = createTrigger({
  name: 'payment_paid',
  displayName: 'Payment Paid',
  description: 'Receive PayMongo payment paid webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    data: {
      id: 'evt_test_123',
      attributes: {
        type: 'payment.paid',
        data: { id: 'pay_123', attributes: { status: 'paid', amount: 10000, currency: 'PHP' } },
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['payment.paid', 'payment.succeeded'], statuses: ['paid', 'succeeded'] })
  },
})

const refundUpdatedTrigger = createTrigger({
  name: 'refund_updated',
  displayName: 'Refund Updated',
  description: 'Receive PayMongo refund webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    data: {
      id: 'evt_test_refund_123',
      attributes: {
        type: 'refund.updated',
        data: { id: 'ref_123', attributes: { status: 'succeeded', amount: 10000, payment_id: 'pay_123' } },
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['refund.updated', 'refund.succeeded', 'refund.failed'] })
  },
})

export const paymongo = createPiece({
  displayName: 'PayMongo',
  description: 'Philippines payments API for payment intents, hosted checkout, payments, refunds, customers, and signed webhooks.',
  logoUrl: 'https://weavz.io/integrations/paymongo.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'Secret Key',
    description: 'PayMongo secret key. Test and live mode are determined by the key.',
    required: true,
  }),
  actions: [
    createPaymentIntentAction,
    getPaymentIntentAction,
    capturePaymentIntentAction,
    cancelPaymentIntentAction,
    attachPaymentIntentAction,
    createCheckoutSessionAction,
    getCheckoutSessionAction,
    expireCheckoutSessionAction,
    listPaymentsAction,
    getPaymentAction,
    createRefundAction,
    getRefundAction,
    listRefundsAction,
    createCustomerAction,
    getCustomerAction,
    updateCustomerAction,
    deleteCustomerAction,
    createWebhookAction,
    listWebhooksAction,
    getWebhookAction,
    enableWebhookAction,
    disableWebhookAction,
  ],
  triggers: [
    webhookEventTrigger,
    paymentPaidTrigger,
    refundUpdatedTrigger,
  ],
})
