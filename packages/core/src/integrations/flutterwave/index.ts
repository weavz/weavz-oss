import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const TOKEN_URL = 'https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token'
const SANDBOX_BASE_URL = 'https://developersandbox-api.flutterwave.com'
const PRODUCTION_BASE_URL = 'https://f4bexperience.flutterwave.com'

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

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) params.append(key, String(item))
    }
    return
  }
  if (hasValue(value)) params.set(key, String(value))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) addParam(params, key, value)
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function baseUrl(environment?: string): string {
  return environment === 'production' ? PRODUCTION_BASE_URL : SANDBOX_BASE_URL
}

function defaultTraceId(seed?: unknown): string {
  return hasValue(seed) ? String(seed) : `weavz-${Date.now().toString(36)}`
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

async function flutterwaveRequest(
  auth: unknown,
  environment: string | undefined,
  path: string,
  method = 'GET',
  body?: JsonObject,
  queryParams?: JsonObject,
  options?: { idempotencyKey?: string; traceId?: string; scenarioKey?: string },
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'Flutterwave OAuth access token')}`,
    Accept: 'application/json',
  }
  if (body !== undefined && method !== 'GET') headers['Content-Type'] = 'application/json'
  if (options?.idempotencyKey) headers['X-Idempotency-Key'] = options.idempotencyKey
  if (method !== 'GET') headers['X-Trace-Id'] = defaultTraceId(options?.traceId ?? options?.idempotencyKey)
  if (options?.scenarioKey) headers['X-Scenario-Key'] = options.scenarioKey

  const response = await fetch(`${baseUrl(environment)}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Flutterwave API error (${response.status}): ${payload?.message ?? payload?.error ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const flutterwaveAuth = PieceAuth.OAuth2({
  displayName: 'Flutterwave OAuth2',
  description: 'Connect Flutterwave v4 with an OAuth client-credentials app configured in Weavz.',
  required: true,
  authUrl: 'https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/auth',
  tokenUrl: TOKEN_URL,
  scope: [],
})
;(flutterwaveAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(flutterwaveAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

const environmentProp = Property.StaticDropdown({
  displayName: 'Environment',
  required: false,
  defaultValue: 'sandbox',
  options: {
    options: [
      { label: 'Sandbox', value: 'sandbox' },
      { label: 'Production', value: 'production' },
    ],
  },
})

const idempotencyKeyProp = Property.ShortText({
  displayName: 'Idempotency Key',
  description: 'Optional unique key for safely retrying POST requests.',
  required: false,
})

const traceIdProp = Property.ShortText({
  displayName: 'Trace ID',
  description: 'Optional request trace identifier. If omitted, Weavz sends a generated trace ID for POST requests.',
  required: false,
})

const scenarioKeyProp = Property.ShortText({
  displayName: 'Sandbox Scenario Key',
  description: 'Optional Flutterwave sandbox scenario key.',
  required: false,
})

function requestOptions(props: JsonObject) {
  return {
    idempotencyKey: typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    traceId: typeof props.traceId === 'string' ? props.traceId : undefined,
    scenarioKey: typeof props.scenarioKey === 'string' ? props.scenarioKey : undefined,
  }
}

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Flutterwave customer record.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    email: Property.ShortText({ displayName: 'Email', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    address: Property.Json({ displayName: 'Address', required: false }),
    meta: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
    traceId: traceIdProp,
    scenarioKey: scenarioKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/customers', 'POST', cleanObject({
      email: props.email,
      name: props.name,
      phone: props.phone,
      address: props.address,
      meta: props.meta,
    }), undefined, requestOptions(props))
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Flutterwave customers with optional paging.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    page: Property.Number({ displayName: 'Page', required: false }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 50 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/customers', 'GET', undefined, {
      page: props.page,
      size: Math.min(Math.max(Math.floor(Number(props.size ?? 50)), 1), 100),
      email: props.email,
    })
  },
})

const createChargeAction = createAction({
  name: 'create_charge',
  displayName: 'Create Charge',
  description: 'Create a Flutterwave charge for an existing customer and payment method.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    reference: Property.ShortText({ displayName: 'Reference', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: true }),
    redirectUrl: Property.ShortText({ displayName: 'Redirect URL', required: false }),
    recurring: Property.Checkbox({ displayName: 'Recurring', required: false, defaultValue: false }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    authorization: Property.Json({ displayName: 'Authorization', required: false }),
    meta: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
    traceId: traceIdProp,
    scenarioKey: scenarioKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/charges', 'POST', cleanObject({
      amount: props.amount,
      currency: props.currency,
      reference: props.reference,
      customer_id: props.customerId,
      payment_method_id: props.paymentMethodId,
      redirect_url: props.redirectUrl,
      recurring: props.recurring === true ? true : undefined,
      order_id: props.orderId,
      authorization: props.authorization,
      meta: props.meta,
    }), undefined, requestOptions(props))
  },
})

const getChargeAction = createAction({
  name: 'get_charge',
  displayName: 'Get Charge',
  description: 'Get a Flutterwave charge by ID.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    chargeId: Property.ShortText({ displayName: 'Charge ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { environment?: string; chargeId: string }
    return flutterwaveRequest(context.auth, props.environment, `/charges/${encodeURIComponent(props.chargeId)}`)
  },
})

const listChargesAction = createAction({
  name: 'list_charges',
  displayName: 'List Charges',
  description: 'List Flutterwave charges with status, reference, customer, and date filters.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    status: Property.ShortText({ displayName: 'Status', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: false }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO 8601 start date.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO 8601 end date.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/charges', 'GET', undefined, {
      status: props.status,
      reference: props.reference,
      customer_id: props.customerId,
      payment_method_id: props.paymentMethodId,
      order_id: props.orderId,
      from: props.from,
      to: props.to,
      page: props.page,
      size: Math.min(Math.max(Math.floor(Number(props.size ?? 50)), 1), 100),
    })
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a Flutterwave full or partial refund for a charge.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    chargeId: Property.ShortText({ displayName: 'Charge ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: true }),
    idempotencyKey: idempotencyKeyProp,
    traceId: traceIdProp,
    scenarioKey: scenarioKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/refunds', 'POST', cleanObject({
      charge_id: props.chargeId,
      amount: props.amount,
      reason: props.reason,
    }), undefined, requestOptions(props))
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Get a Flutterwave refund by ID.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { environment?: string; refundId: string }
    return flutterwaveRequest(context.auth, props.environment, `/refunds/${encodeURIComponent(props.refundId)}`)
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Create a Flutterwave transfer/payout. This moves money when the connected account is approved for transfers.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    reference: Property.ShortText({ displayName: 'Reference', required: true }),
    beneficiaryId: Property.ShortText({ displayName: 'Beneficiary ID', description: 'Existing Flutterwave beneficiary/customer destination ID when applicable.', required: false }),
    narration: Property.LongText({ displayName: 'Narration', required: false }),
    meta: Property.Json({ displayName: 'Metadata', required: false }),
    transferDetails: Property.Json({ displayName: 'Additional Transfer Details', description: 'Provider-supported transfer fields such as destination account, bank, mobile money, or payout rail details.', required: false }),
    idempotencyKey: idempotencyKeyProp,
    traceId: traceIdProp,
    scenarioKey: scenarioKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/transfers', 'POST', cleanObject({
      ...(objectValue(props.transferDetails) ?? {}),
      amount: props.amount,
      currency: props.currency,
      reference: props.reference,
      beneficiary_id: props.beneficiaryId,
      narration: props.narration,
      meta: props.meta,
    }), undefined, requestOptions(props))
  },
})

const getTransferAction = createAction({
  name: 'get_transfer',
  displayName: 'Get Transfer',
  description: 'Get a Flutterwave transfer/payout by ID.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    transferId: Property.ShortText({ displayName: 'Transfer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { environment?: string; transferId: string }
    return flutterwaveRequest(context.auth, props.environment, `/transfers/${encodeURIComponent(props.transferId)}`)
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List Flutterwave transfers/payouts with optional status, reference, date, and paging filters.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    status: Property.ShortText({ displayName: 'Status', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO 8601 start date.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO 8601 end date.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return flutterwaveRequest(context.auth, String(props.environment ?? 'sandbox'), '/transfers', 'GET', undefined, {
      status: props.status,
      reference: props.reference,
      currency: props.currency,
      from: props.from,
      to: props.to,
      page: props.page,
      size: Math.min(Math.max(Math.floor(Number(props.size ?? 50)), 1), 100),
    })
  },
})

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawWebhookBody(context: any, body: JsonObject): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

function bytesToBase64(bytes: Uint8Array): string {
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

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let index = 0; index < a.length; index += 1) result |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return result === 0
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return bytesToBase64(new Uint8Array(signature))
}

async function verifyFlutterwaveSignature(secretHash: string | undefined, headers: JsonObject | undefined, rawBody: string): Promise<boolean | undefined> {
  if (!secretHash) return undefined
  const provided = headerValue(headers, 'flutterwave-signature')
  if (!provided) return false
  const expected = await hmacSha256Base64(secretHash, rawBody)
  return constantTimeEqual(provided, expected)
}

function eventType(body: JsonObject): string {
  return String(body.type ?? body.event ?? body.event_type ?? '')
}

function eventStatus(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(data?.status ?? body.status ?? '')
}

function eventId(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(body.id ?? data?.id ?? data?.reference ?? JSON.stringify(body).slice(0, 120))
}

async function filteredWebhookEvents(context: any, defaults?: { events?: string[]; statuses?: string[] }) {
  const props = context.propsValue as { secretHash?: string; events?: string[]; statuses?: string[]; requireValidSignature?: boolean }
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyFlutterwaveSignature(props.secretHash, headers, rawBody)
  if (props.requireValidSignature !== false && signatureVerified !== true) return []

  const selectedEvents = props.events?.length ? props.events : defaults?.events
  const selectedStatuses = props.statuses?.length ? props.statuses : defaults?.statuses
  if (selectedEvents?.length && !selectedEvents.includes(eventType(body))) return []
  if (selectedStatuses?.length && !selectedStatuses.includes(eventStatus(body))) return []
  return [{
    ...body,
    _dedupe_key: `flutterwave:${eventType(body)}:${eventId(body)}`,
    _signature_verified: signatureVerified === true,
  }]
}

const webhookProps = {
  secretHash: Property.ShortText({
    displayName: 'Webhook Secret Hash',
    description: 'Secret hash configured for the Flutterwave webhook endpoint.',
    required: true,
  }),
  events: Property.Array({ displayName: 'Event Types', description: 'Optional Flutterwave event type filters.', required: false }),
  statuses: Property.Array({ displayName: 'Statuses', description: 'Optional payload status filters.', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Flutterwave webhook events after verifying the flutterwave-signature HMAC-SHA256 header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'charge.completed',
    data: { id: 'chg_123', status: 'successful', reference: 'order_123', amount: 1000, currency: 'NGN' },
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

const chargeSucceededTrigger = createTrigger({
  name: 'charge_succeeded',
  displayName: 'Charge Succeeded',
  description: 'Receive Flutterwave charge success webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'charge.completed',
    data: { id: 'chg_123', status: 'successful', reference: 'order_123', amount: 1000, currency: 'NGN' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['charge.completed'], statuses: ['successful', 'succeeded', 'completed'] })
  },
})

const refundUpdatedTrigger = createTrigger({
  name: 'refund_updated',
  displayName: 'Refund Updated',
  description: 'Receive Flutterwave refund status webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'refund.completed',
    data: { id: 'ref_123', status: 'completed', charge_id: 'chg_123', amount: 1000, currency: 'NGN' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['refund.completed', 'refund.failed', 'refund.created'] })
  },
})

export const flutterwave = createPiece({
  displayName: 'Flutterwave',
  description: 'Regional payment API for Flutterwave v4 charges, customers, refunds, and signed payment webhooks.',
  logoUrl: 'https://weavz.io/integrations/flutterwave.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: flutterwaveAuth,
  actions: [
    createCustomerAction,
    listCustomersAction,
    createChargeAction,
    getChargeAction,
    listChargesAction,
    createRefundAction,
    getRefundAction,
    createTransferAction,
    getTransferAction,
    listTransfersAction,
  ],
  triggers: [
    webhookEventTrigger,
    chargeSucceededTrigger,
    refundUpdatedTrigger,
  ],
})
