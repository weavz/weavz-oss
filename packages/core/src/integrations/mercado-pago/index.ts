import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.mercadopago.com'
type JsonObject = Record<string, unknown>

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function mercadoPagoRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>, options?: { idempotencyKey?: string }) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Mercado Pago access token')}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options?.idempotencyKey ? { 'X-Idempotency-Key': options.idempotencyKey } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Mercado Pago API error (${response.status}): ${text}`)
  return data
}

const createPreferenceAction = createAction({
  name: 'create_preference',
  displayName: 'Create Checkout Preference',
  description: 'Create a Mercado Pago Checkout Pro preference and hosted payment URL.',
  requireAuth: true,
  props: {
    items: Property.Json({ displayName: 'Items', description: 'Array of preference items.', required: true }),
    payer: Property.Json({ displayName: 'Payer', required: false }),
    backUrls: Property.Json({ displayName: 'Back URLs', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    externalReference: Property.ShortText({ displayName: 'External Reference', required: false }),
    expires: Property.Checkbox({ displayName: 'Expires', required: false, defaultValue: false }),
    expirationDateFrom: Property.ShortText({ displayName: 'Expiration Date From', required: false }),
    expirationDateTo: Property.ShortText({ displayName: 'Expiration Date To', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return mercadoPagoRequest(context.auth, '/checkout/preferences', 'POST', {
      items: props.items,
      payer: props.payer,
      back_urls: props.backUrls,
      notification_url: props.notificationUrl,
      external_reference: props.externalReference,
      expires: props.expires,
      expiration_date_from: props.expirationDateFrom,
      expiration_date_to: props.expirationDateTo,
      metadata: props.metadata,
    })
  },
})

const updatePreferenceAction = createAction({
  name: 'update_preference',
  displayName: 'Update Checkout Preference',
  description: 'Update an existing Mercado Pago Checkout Pro preference by ID.',
  requireAuth: true,
  props: {
    preferenceId: Property.ShortText({ displayName: 'Preference ID', required: true }),
    items: Property.Json({ displayName: 'Items', description: 'Optional replacement array of preference items.', required: false }),
    payer: Property.Json({ displayName: 'Payer', required: false }),
    backUrls: Property.Json({ displayName: 'Back URLs', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    externalReference: Property.ShortText({ displayName: 'External Reference', required: false }),
    expires: Property.Checkbox({ displayName: 'Expires', required: false }),
    expirationDateFrom: Property.ShortText({ displayName: 'Expiration Date From', required: false }),
    expirationDateTo: Property.ShortText({ displayName: 'Expiration Date To', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const preferenceId = String(props.preferenceId)
    return mercadoPagoRequest(context.auth, `/checkout/preferences/${encodeURIComponent(preferenceId)}`, 'PUT', {
      items: props.items,
      payer: props.payer,
      back_urls: props.backUrls,
      notification_url: props.notificationUrl,
      external_reference: props.externalReference,
      expires: props.expires,
      expiration_date_from: props.expirationDateFrom,
      expiration_date_to: props.expirationDateTo,
      metadata: props.metadata,
    })
  },
})

const getPreferenceAction = createAction({
  name: 'get_preference',
  displayName: 'Get Checkout Preference',
  description: 'Get a Mercado Pago checkout preference by ID.',
  requireAuth: true,
  props: { preferenceId: Property.ShortText({ displayName: 'Preference ID', required: true }) },
  async run(context) {
    const { preferenceId } = context.propsValue as { preferenceId: string }
    return mercadoPagoRequest(context.auth, `/checkout/preferences/${encodeURIComponent(preferenceId)}`)
  },
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a direct Mercado Pago payment. This can authorize or capture funds depending on the payment method and capture flag.',
  requireAuth: true,
  props: {
    transactionAmount: Property.Number({ displayName: 'Transaction Amount', required: true }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: true }),
    payerEmail: Property.ShortText({ displayName: 'Payer Email', required: true }),
    token: Property.ShortText({ displayName: 'Card Token', description: 'Client-side generated Mercado Pago card token when using card payments.', required: false }),
    installments: Property.Number({ displayName: 'Installments', required: false }),
    issuerId: Property.ShortText({ displayName: 'Issuer ID', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    externalReference: Property.ShortText({ displayName: 'External Reference', required: false }),
    capture: Property.Checkbox({ displayName: 'Capture Immediately', required: false, defaultValue: true }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    additionalInfo: Property.Json({ displayName: 'Additional Info', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Required by Mercado Pago for safely retrying sensitive payment creation requests.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return mercadoPagoRequest(context.auth, '/v1/payments', 'POST', {
      transaction_amount: props.transactionAmount,
      payment_method_id: props.paymentMethodId,
      payer: { email: props.payerEmail },
      token: props.token,
      installments: props.installments,
      issuer_id: props.issuerId,
      description: props.description,
      external_reference: props.externalReference,
      capture: props.capture,
      metadata: props.metadata,
      additional_info: props.additionalInfo,
    }, { idempotencyKey: String(props.idempotencyKey) })
  },
})

const searchPaymentsAction = createAction({
  name: 'search_payments',
  displayName: 'Search Payments',
  description: 'Search Mercado Pago payments with optional status, external reference, date, and paging filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    externalReference: Property.ShortText({ displayName: 'External Reference', required: false }),
    range: Property.StaticDropdown({
      displayName: 'Date Range Field',
      required: false,
      options: { options: [{ label: 'Date Created', value: 'date_created' }, { label: 'Date Last Updated', value: 'date_last_updated' }] },
    }),
    beginDate: Property.ShortText({ displayName: 'Begin Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    criteria: Property.ShortText({ displayName: 'Criteria', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 30 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'status', props.status)
    addParam(params, 'external_reference', props.externalReference)
    addParam(params, 'range', props.range)
    addParam(params, 'begin_date', props.beginDate)
    addParam(params, 'end_date', props.endDate)
    addParam(params, 'sort', props.sort)
    addParam(params, 'criteria', props.criteria)
    addParam(params, 'limit', Math.min(Math.max(Math.floor(Number(props.limit ?? 30)), 1), 100))
    addParam(params, 'offset', props.offset)
    return mercadoPagoRequest(context.auth, `/v1/payments/search${query(params)}`)
  },
})

const capturePaymentAction = createAction({
  name: 'capture_payment',
  displayName: 'Capture Payment',
  description: 'Capture a previously authorized Mercado Pago payment by ID. This moves funds when capture succeeds.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional unique key for safely retrying the capture request.', required: false }),
  },
  async run(context) {
    const { paymentId, idempotencyKey } = context.propsValue as { paymentId: string; idempotencyKey?: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}`, 'PUT', { capture: true }, { idempotencyKey })
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get a Mercado Pago payment by ID.',
  requireAuth: true,
  props: { paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    const { paymentId } = context.propsValue as { paymentId: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}`)
  },
})

const refundPaymentAction = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Create a full or partial refund for a Mercado Pago payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional decimal amount for a partial refund.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional unique key for safely retrying the refund request.', required: false }),
  },
  async run(context) {
    const { paymentId, amount, idempotencyKey } = context.propsValue as { paymentId: string; amount?: number; idempotencyKey?: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}/refunds`, 'POST', amount ? { amount } : {}, { idempotencyKey })
  },
})

const listPaymentRefundsAction = createAction({
  name: 'list_payment_refunds',
  displayName: 'List Payment Refunds',
  description: 'List refunds for a Mercado Pago payment.',
  requireAuth: true,
  props: { paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    const { paymentId } = context.propsValue as { paymentId: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}/refunds`)
  },
})

const getPaymentRefundAction = createAction({
  name: 'get_payment_refund',
  displayName: 'Get Payment Refund',
  description: 'Get a Mercado Pago payment refund by payment ID and refund ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const { paymentId, refundId } = context.propsValue as { paymentId: string; refundId: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`)
  },
})

const cancelPaymentAction = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel a pending Mercado Pago payment by setting status to cancelled.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional unique key for safely retrying the cancellation request.', required: false }),
  },
  async run(context) {
    const { paymentId, idempotencyKey } = context.propsValue as { paymentId: string; idempotencyKey?: string }
    return mercadoPagoRequest(context.auth, `/v1/payments/${encodeURIComponent(paymentId)}`, 'PUT', { status: 'cancelled' }, { idempotencyKey })
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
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

function payloadBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function payloadQuery(context: any): JsonObject {
  return objectValue(context.payload?.queryParams) ?? objectValue(context.payload?.query) ?? {}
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

function dataId(body: JsonObject, query: JsonObject): string | undefined {
  const data = objectValue(body.data)
  const value = data?.id ?? body['data.id'] ?? query['data.id'] ?? query.id
  return hasValue(value) ? String(value) : undefined
}

async function verifyMercadoPagoSignature(secret: string | undefined, headers: JsonObject | undefined, body: JsonObject, query: JsonObject): Promise<boolean | undefined> {
  if (!secret) return undefined
  const parsed = parseSignatureHeader(headerValue(headers, 'x-signature'))
  const timestamp = typeof parsed.ts === 'string' ? parsed.ts : undefined
  const provided = typeof parsed.v1 === 'string' ? parsed.v1 : undefined
  const requestId = headerValue(headers, 'x-request-id')
  const id = dataId(body, query)
  if (!timestamp || !provided || !requestId || !id) return false
  const manifest = `id:${id};request-id:${requestId};ts:${timestamp};`
  const expected = await hmacSha256Hex(secret, manifest)
  return constantTimeEqual(provided, expected)
}

function topic(body: JsonObject): string {
  return String(body.type ?? body.topic ?? '')
}

function actionName(body: JsonObject): string {
  return String(body.action ?? '')
}

function webhookId(body: JsonObject, query: JsonObject): string {
  return dataId(body, query) ?? String(body.id ?? JSON.stringify(body).slice(0, 120))
}

async function filteredWebhookEvents(context: any, defaults?: { topics?: string[]; actions?: string[] }) {
  const props = context.propsValue as { webhookSecret?: string; topics?: string[]; actions?: string[]; requireValidSignature?: boolean }
  const body = payloadBody(context)
  const query = payloadQuery(context)
  const headers = objectValue(context.payload?.headers)
  const signatureVerified = await verifyMercadoPagoSignature(props.webhookSecret, headers, body, query)
  if (props.requireValidSignature !== false && signatureVerified !== true) return []
  const selectedTopics = props.topics?.length ? props.topics : defaults?.topics
  const selectedActions = props.actions?.length ? props.actions : defaults?.actions
  if (selectedTopics?.length && !selectedTopics.includes(topic(body))) return []
  if (selectedActions?.length && !selectedActions.includes(actionName(body))) return []
  return [{
    ...body,
    _dedupe_key: `mercado-pago:${topic(body)}:${actionName(body)}:${webhookId(body, query)}`,
    _signature_verified: signatureVerified === true,
  }]
}

const webhookProps = {
  webhookSecret: Property.ShortText({
    displayName: 'Webhook Secret',
    description: 'Secret configured for Mercado Pago webhook signature validation.',
    required: true,
  }),
  topics: Property.Array({ displayName: 'Topics', description: 'Optional type/topic filters such as payment or topic_chargebacks_wh.', required: false }),
  actions: Property.Array({ displayName: 'Actions', description: 'Optional action filters such as payment.updated.', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Mercado Pago webhook events after verifying the x-signature HMAC-SHA256 header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    action: 'payment.updated',
    api_version: 'v1',
    data: { id: '123456789' },
    date_created: '2026-06-21T12:00:00Z',
    type: 'payment',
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

const paymentUpdatedTrigger = createTrigger({
  name: 'payment_updated',
  displayName: 'Payment Updated',
  description: 'Receive Mercado Pago payment webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    action: 'payment.updated',
    data: { id: '123456789' },
    type: 'payment',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { topics: ['payment'] })
  },
})

const refundOrClaimUpdatedTrigger = createTrigger({
  name: 'refund_or_claim_updated',
  displayName: 'Refund or Claim Updated',
  description: 'Receive Mercado Pago refund/claim webhook topic events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    action: 'claim.updated',
    data: { id: '123456789' },
    type: 'topic_claims_integration_wh',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { topics: ['topic_claims_integration_wh'] })
  },
})

const chargebackUpdatedTrigger = createTrigger({
  name: 'chargeback_updated',
  displayName: 'Chargeback Updated',
  description: 'Receive Mercado Pago chargeback webhook topic events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    action: 'chargeback.updated',
    data: { id: '123456789' },
    type: 'topic_chargebacks_wh',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { topics: ['topic_chargebacks_wh'] })
  },
})

export const mercadoPago = createPiece({
  displayName: 'Mercado Pago',
  description: 'Latin American payments API for checkout preferences, direct payments, cancellations, and refunds.',
  logoUrl: 'https://weavz.io/integrations/mercado-pago.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Mercado Pago access token from the developer panel.',
    required: true,
  }),
  actions: [
    createPreferenceAction,
    updatePreferenceAction,
    getPreferenceAction,
    createPaymentAction,
    searchPaymentsAction,
    getPaymentAction,
    capturePaymentAction,
    cancelPaymentAction,
    refundPaymentAction,
    listPaymentRefundsAction,
    getPaymentRefundAction,
  ],
  triggers: [webhookEventTrigger, paymentUpdatedTrigger, refundOrClaimUpdatedTrigger, chargebackUpdatedTrigger],
})
