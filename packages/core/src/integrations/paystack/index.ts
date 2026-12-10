import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.paystack.co'
type JsonObject = Record<string, unknown>

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    body[key] = value
  }
  return body
}

async function paystackRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Paystack secret key')}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Paystack API error (${response.status}): ${text}`)
  return data
}

const initializeTransactionAction = createAction({
  name: 'initialize_transaction',
  displayName: 'Initialize Transaction',
  description: 'Initialize a Paystack hosted checkout transaction.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the currency subunit.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    plan: Property.ShortText({ displayName: 'Plan Code', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    channels: Property.Json({ displayName: 'Channels', description: 'Optional array of channels such as ["card","bank_transfer"].', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/transaction/initialize', 'POST', {
      email: props.email,
      amount: Math.floor(Number(props.amount)),
      currency: props.currency,
      reference: props.reference,
      callback_url: props.callbackUrl,
      plan: props.plan,
      metadata: props.metadata,
      channels: props.channels,
    })
  },
})

const verifyTransactionAction = createAction({
  name: 'verify_transaction',
  displayName: 'Verify Transaction',
  description: 'Verify a Paystack transaction by reference.',
  requireAuth: true,
  props: { reference: Property.ShortText({ displayName: 'Reference', required: true }) },
  async run(context) {
    const { reference } = context.propsValue as { reference: string }
    return paystackRequest(context.auth, `/transaction/verify/${encodeURIComponent(reference)}`)
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Paystack transactions with optional filters.',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    customer: Property.ShortText({ displayName: 'Customer ID or Code', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO 8601 date.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO 8601 date.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'perPage', Math.min(Math.max(Math.floor(Number(props.perPage ?? 50)), 1), 100))
    addParam(params, 'page', props.page)
    addParam(params, 'customer', props.customer)
    addParam(params, 'status', props.status)
    addParam(params, 'from', props.from)
    addParam(params, 'to', props.to)
    return paystackRequest(context.auth, `/transaction${query(params)}`)
  },
})

const chargeAuthorizationAction = createAction({
  name: 'charge_authorization',
  displayName: 'Charge Authorization',
  description: 'Charge a reusable Paystack authorization code. This creates a new transaction against a saved authorization.',
  requireAuth: true,
  props: {
    authorizationCode: Property.ShortText({ displayName: 'Authorization Code', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the currency subunit.', required: true }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/transaction/charge_authorization', 'POST', cleanObject({
      authorization_code: props.authorizationCode,
      email: props.email,
      amount: Math.floor(Number(props.amount)),
      reference: props.reference,
      currency: props.currency,
      metadata: props.metadata,
    }))
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a full or partial Paystack transaction refund.',
  requireAuth: true,
  props: {
    transaction: Property.ShortText({ displayName: 'Transaction ID or Reference', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional amount in the currency subunit.', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    customerNote: Property.LongText({ displayName: 'Customer Note', required: false }),
    merchantNote: Property.LongText({ displayName: 'Merchant Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/refund', 'POST', {
      transaction: props.transaction,
      amount: props.amount ? Math.floor(Number(props.amount)) : undefined,
      currency: props.currency,
      customer_note: props.customerNote,
      merchant_note: props.merchantNote,
    })
  },
})

const listRefundsAction = createAction({
  name: 'list_refunds',
  displayName: 'List Refunds',
  description: 'List Paystack refunds with optional transaction and currency filters.',
  requireAuth: true,
  props: {
    transaction: Property.ShortText({ displayName: 'Transaction ID or Reference', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'transaction', props.transaction)
    addParam(params, 'currency', props.currency)
    addParam(params, 'perPage', Math.min(Math.max(Math.floor(Number(props.perPage ?? 50)), 1), 100))
    addParam(params, 'page', props.page)
    return paystackRequest(context.auth, `/refund${query(params)}`)
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Get a Paystack refund by refund ID or reference.',
  requireAuth: true,
  props: {
    refundIdOrReference: Property.ShortText({ displayName: 'Refund ID or Reference', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { refundIdOrReference: string }
    return paystackRequest(context.auth, `/refund/${encodeURIComponent(props.refundIdOrReference)}`)
  },
})

const retryRefundAction = createAction({
  name: 'retry_refund',
  displayName: 'Retry Refund',
  description: 'Retry a failed Paystack refund when Paystack allows the refund to be retried.',
  requireAuth: true,
  props: {
    refundIdOrReference: Property.ShortText({ displayName: 'Refund ID or Reference', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { refundIdOrReference: string }
    return paystackRequest(context.auth, `/refund/${encodeURIComponent(props.refundIdOrReference)}/retry`, 'POST', {})
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Paystack customer.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/customer', 'POST', {
      email: props.email,
      first_name: props.firstName,
      last_name: props.lastName,
      phone: props.phone,
      metadata: props.metadata,
    })
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Paystack customers.',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { perPage, page } = context.propsValue as { perPage?: number; page?: number }
    const params = new URLSearchParams()
    addParam(params, 'perPage', Math.min(Math.max(Math.floor(perPage ?? 50), 1), 100))
    addParam(params, 'page', page)
    return paystackRequest(context.auth, `/customer${query(params)}`)
  },
})

const createTransferRecipientAction = createAction({
  name: 'create_transfer_recipient',
  displayName: 'Create Transfer Recipient',
  description: 'Create a Paystack transfer recipient for payouts.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Recipient Type', description: 'For example nuban or mobile_money.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    accountNumber: Property.ShortText({ displayName: 'Account Number', required: false }),
    bankCode: Property.ShortText({ displayName: 'Bank Code', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/transferrecipient', 'POST', cleanObject({
      type: props.type,
      name: props.name,
      account_number: props.accountNumber,
      bank_code: props.bankCode,
      currency: props.currency,
      email: props.email,
      description: props.description,
      metadata: props.metadata,
    }))
  },
})

const updateTransferRecipientAction = createAction({
  name: 'update_transfer_recipient',
  displayName: 'Update Transfer Recipient',
  description: 'Update a Paystack transfer recipient by recipient code or ID.',
  requireAuth: true,
  props: {
    recipient: Property.ShortText({ displayName: 'Recipient Code or ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, `/transferrecipient/${encodeURIComponent(String(props.recipient))}`, 'PUT', cleanObject({
      name: props.name,
      email: props.email,
      description: props.description,
      metadata: props.metadata,
    }))
  },
})

const deleteTransferRecipientAction = createAction({
  name: 'delete_transfer_recipient',
  displayName: 'Delete Transfer Recipient',
  description: 'Delete or deactivate a Paystack transfer recipient by recipient code or ID.',
  requireAuth: true,
  props: {
    recipient: Property.ShortText({ displayName: 'Recipient Code or ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { recipient: string }
    return paystackRequest(context.auth, `/transferrecipient/${encodeURIComponent(props.recipient)}`, 'DELETE')
  },
})

const initiateTransferAction = createAction({
  name: 'initiate_transfer',
  displayName: 'Initiate Transfer',
  description: 'Initiate a Paystack transfer. This moves money to a transfer recipient when the account and OTP settings allow it.',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source', required: false, defaultValue: 'balance' }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the currency subunit.', required: true }),
    recipient: Property.ShortText({ displayName: 'Recipient Code or ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/transfer', 'POST', cleanObject({
      source: props.source || 'balance',
      amount: Math.floor(Number(props.amount)),
      recipient: props.recipient,
      reason: props.reason,
      currency: props.currency,
      reference: props.reference,
    }))
  },
})

const finalizeTransferAction = createAction({
  name: 'finalize_transfer',
  displayName: 'Finalize Transfer',
  description: 'Finalize a Paystack transfer that requires OTP confirmation.',
  requireAuth: true,
  props: {
    transferCode: Property.ShortText({ displayName: 'Transfer Code', required: true }),
    otp: Property.ShortText({ displayName: 'OTP', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/transfer/finalize_transfer', 'POST', {
      transfer_code: props.transferCode,
      otp: props.otp,
    })
  },
})

const verifyTransferAction = createAction({
  name: 'verify_transfer',
  displayName: 'Verify Transfer',
  description: 'Verify a Paystack transfer by transfer reference.',
  requireAuth: true,
  props: {
    reference: Property.ShortText({ displayName: 'Reference', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { reference: string }
    return paystackRequest(context.auth, `/transfer/verify/${encodeURIComponent(props.reference)}`)
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List Paystack transfers with optional filters.',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    customer: Property.ShortText({ displayName: 'Customer ID or Code', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO 8601 date.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO 8601 date.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    addParam(params, 'perPage', Math.min(Math.max(Math.floor(Number(props.perPage ?? 50)), 1), 100))
    addParam(params, 'page', props.page)
    addParam(params, 'customer', props.customer)
    addParam(params, 'status', props.status)
    addParam(params, 'from', props.from)
    addParam(params, 'to', props.to)
    return paystackRequest(context.auth, `/transfer${query(params)}`)
  },
})

const createPaymentPageAction = createAction({
  name: 'create_payment_page',
  displayName: 'Create Payment Page',
  description: 'Create a Paystack payment page for hosted payment collection.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional fixed amount in the currency subunit.', required: false }),
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    redirectUrl: Property.ShortText({ displayName: 'Redirect URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, '/page', 'POST', cleanObject({
      name: props.name,
      description: props.description,
      amount: props.amount ? Math.floor(Number(props.amount)) : undefined,
      slug: props.slug,
      currency: props.currency,
      type: props.type,
      metadata: props.metadata,
      redirect_url: props.redirectUrl,
    }))
  },
})

const updatePaymentPageAction = createAction({
  name: 'update_payment_page',
  displayName: 'Update Payment Page',
  description: 'Update a Paystack payment page by page ID or slug.',
  requireAuth: true,
  props: {
    pageIdOrSlug: Property.ShortText({ displayName: 'Page ID or Slug', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    amount: Property.Number({ displayName: 'Amount', description: 'Optional fixed amount in the currency subunit.', required: false }),
    active: Property.Checkbox({ displayName: 'Active', required: false }),
    redirectUrl: Property.ShortText({ displayName: 'Redirect URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return paystackRequest(context.auth, `/page/${encodeURIComponent(String(props.pageIdOrSlug))}`, 'PUT', cleanObject({
      name: props.name,
      description: props.description,
      amount: props.amount ? Math.floor(Number(props.amount)) : undefined,
      active: props.active,
      redirect_url: props.redirectUrl,
    }))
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

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawWebhookBody(context: any, body: JsonObject): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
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

async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return bytesToHex(new Uint8Array(signature))
}

async function verifyPaystackSignature(auth: unknown, headers: JsonObject | undefined, rawBody: string, body: JsonObject): Promise<boolean> {
  const provided = headerValue(headers, 'x-paystack-signature')
  if (!provided) return false
  const secret = secretTextValue(auth, 'Paystack secret key')
  const expectedRaw = await hmacSha512Hex(secret, rawBody)
  if (constantTimeEqual(provided, expectedRaw)) return true
  const expectedJson = await hmacSha512Hex(secret, JSON.stringify(body))
  return constantTimeEqual(provided, expectedJson)
}

function eventName(body: JsonObject): string {
  return String(body.event ?? '')
}

function eventStatus(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(data?.status ?? body.status ?? '')
}

function eventId(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(body.id ?? data?.id ?? data?.reference ?? data?.refund_reference ?? JSON.stringify(body).slice(0, 120))
}

async function filteredWebhookEvents(context: any, defaults?: { events?: string[]; statuses?: string[] }) {
  const props = context.propsValue as { events?: string[]; statuses?: string[]; requireValidSignature?: boolean }
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const signatureVerified = await verifyPaystackSignature(context.auth, headers, rawWebhookBody(context, body), body)
  if (props.requireValidSignature !== false && !signatureVerified) return []
  const selectedEvents = props.events?.length ? props.events : defaults?.events
  const selectedStatuses = props.statuses?.length ? props.statuses : defaults?.statuses
  if (selectedEvents?.length && !selectedEvents.includes(eventName(body))) return []
  if (selectedStatuses?.length && !selectedStatuses.includes(eventStatus(body))) return []
  return [{
    ...body,
    _dedupe_key: `paystack:${eventName(body)}:${eventId(body)}`,
    _signature_verified: signatureVerified,
  }]
}

const webhookProps = {
  events: Property.Array({ displayName: 'Event Names', description: 'Optional Paystack event filters such as charge.success.', required: false }),
  statuses: Property.Array({ displayName: 'Statuses', description: 'Optional nested data.status filters.', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Paystack webhooks after verifying the x-paystack-signature HMAC-SHA512 header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    event: 'charge.success',
    data: { id: 123456, reference: 'order_123', status: 'success', amount: 10000, currency: 'NGN' },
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

const transactionSuccessTrigger = createTrigger({
  name: 'transaction_success',
  displayName: 'Transaction Success',
  description: 'Receive Paystack charge.success webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    event: 'charge.success',
    data: { id: 123456, reference: 'order_123', status: 'success', amount: 10000, currency: 'NGN' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['charge.success'], statuses: ['success'] })
  },
})

const refundStatusUpdatedTrigger = createTrigger({
  name: 'refund_status_updated',
  displayName: 'Refund Status Updated',
  description: 'Receive Paystack refund status webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    event: 'refund.processed',
    data: { id: 123, refund_reference: 'ref_123', status: 'processed', transaction: { reference: 'order_123' } },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['refund.failed', 'refund.pending', 'refund.processed', 'refund.processing'] })
  },
})

const disputeEventTrigger = createTrigger({
  name: 'dispute_event_received',
  displayName: 'Dispute Event Received',
  description: 'Receive Paystack chargeback/dispute webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    event: 'charge.dispute.create',
    data: { id: 123, status: 'awaiting-merchant-feedback', transaction: { reference: 'order_123' } },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['charge.dispute.create', 'charge.dispute.remind', 'charge.dispute.resolve'] })
  },
})

export const paystack = createPiece({
  displayName: 'Paystack',
  description: 'African payments API for hosted checkout, transaction verification, customers, and refunds.',
  logoUrl: 'https://weavz.io/integrations/paystack.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'Secret Key',
    description: 'Paystack secret key. Test and live mode are determined by the key.',
    required: true,
  }),
  actions: [
    initializeTransactionAction,
    verifyTransactionAction,
    listTransactionsAction,
    chargeAuthorizationAction,
    createRefundAction,
    listRefundsAction,
    getRefundAction,
    retryRefundAction,
    createCustomerAction,
    listCustomersAction,
    createTransferRecipientAction,
    updateTransferRecipientAction,
    deleteTransferRecipientAction,
    initiateTransferAction,
    finalizeTransferAction,
    verifyTransferAction,
    listTransfersAction,
    createPaymentPageAction,
    updatePaymentPageAction,
  ],
  triggers: [webhookEventTrigger, transactionSuccessTrigger, refundStatusUpdatedTrigger, disputeEventTrigger],
})
