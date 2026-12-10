import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type XenditAuth = {
  apiKey: string
  forUserId?: string
  apiVersion?: string
}

const BASE_URL = 'https://api.xendit.co'
const DEFAULT_API_VERSION = '2024-11-11'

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

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]
    const b = bytes[index + 1] ?? 0
    const c = bytes[index + 2] ?? 0
    const triplet = (a << 16) | (b << 8) | c
    output += chars[(triplet >> 18) & 63]
    output += chars[(triplet >> 12) & 63]
    output += index + 1 < bytes.length ? chars[(triplet >> 6) & 63] : '='
    output += index + 2 < bytes.length ? chars[triplet & 63] : '='
  }
  return output
}

function getAuth(auth: unknown): XenditAuth {
  const props = customAuthProps<XenditAuth>(auth, 'Xendit authentication')
  if (!props.apiKey) throw new Error('Xendit API key is required.')
  return props
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) params.append(key, String(item))
      }
      continue
    }
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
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

async function xenditRequest(
  auth: XenditAuth,
  path: string,
  method = 'GET',
  body?: JsonObject,
  queryParams?: JsonObject,
  options?: { forUserId?: string; withSplitRule?: string; includeApiVersion?: boolean; idempotencyKey?: string },
) {
  const headers: Record<string, string> = {
    Authorization: `Basic ${encodeBase64(`${auth.apiKey}:`)}`,
    Accept: 'application/json',
  }
  if (body !== undefined && method !== 'GET') headers['Content-Type'] = 'application/json'
  if (options?.includeApiVersion) headers['api-version'] = auth.apiVersion || DEFAULT_API_VERSION
  const forUserId = options?.forUserId || auth.forUserId
  if (forUserId) headers['for-user-id'] = forUserId
  if (options?.withSplitRule) headers['with-split-rule'] = options.withSplitRule
  if (options?.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey

  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Xendit API error (${response.status}): ${payload?.message ?? payload?.error_code ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const forUserIdProp = Property.ShortText({
  displayName: 'For User ID',
  description: 'Optional XenPlatform sub-account business ID for this request.',
  required: false,
})

const withSplitRuleProp = Property.ShortText({
  displayName: 'With Split Rule',
  description: 'Optional XenPlatform split rule ID for this request.',
  required: false,
})

const idempotencyKeyProp = Property.ShortText({
  displayName: 'Idempotency Key',
  description: 'Optional unique key for safely retrying supported Xendit POST requests.',
  required: false,
})

const createPaymentRequestAction = createAction({
  name: 'create_payment_request',
  displayName: 'Create Payment Request',
  description: 'Create a Xendit v3 payment request for local cards, e-wallets, QR, direct debit, virtual accounts, and other rails.',
  requireAuth: true,
  props: {
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'PAY',
      options: { options: [
        { label: 'Pay', value: 'PAY' },
        { label: 'Pay and Save', value: 'PAY_AND_SAVE' },
        { label: 'Reusable Payment Code', value: 'REUSABLE_PAYMENT_CODE' },
      ] },
    }),
    country: Property.ShortText({ displayName: 'Country', description: 'ISO 3166-1 alpha-2 country code.', required: true, defaultValue: 'ID' }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'IDR' }),
    requestAmount: Property.Number({ displayName: 'Request Amount', required: true }),
    channelCode: Property.ShortText({ displayName: 'Channel Code', description: 'For example CARDS, GCASH, SHOPEEPAY, QRPROMPTPAY.', required: false }),
    captureMethod: Property.StaticDropdown({
      displayName: 'Capture Method',
      required: false,
      defaultValue: 'AUTOMATIC',
      options: { options: [
        { label: 'Automatic', value: 'AUTOMATIC' },
        { label: 'Manual', value: 'MANUAL' },
      ] },
    }),
    channelProperties: Property.Json({ displayName: 'Channel Properties', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    paymentTokenId: Property.ShortText({ displayName: 'Payment Token ID', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    items: Property.Json({ displayName: 'Items', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    forUserId: forUserIdProp,
    withSplitRule: withSplitRuleProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/v3/payment_requests', 'POST', cleanObject({
      reference_id: props.referenceId,
      type: props.type,
      country: props.country,
      currency: props.currency,
      request_amount: props.requestAmount,
      channel_code: props.channelCode,
      capture_method: props.captureMethod,
      channel_properties: props.channelProperties,
      customer_id: props.customerId,
      customer: props.customer,
      payment_token_id: props.paymentTokenId,
      description: props.description,
      items: props.items,
      metadata: props.metadata,
    }), undefined, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
      withSplitRule: typeof props.withSplitRule === 'string' ? props.withSplitRule : undefined,
      includeApiVersion: true,
    })
  },
})

const getPaymentRequestAction = createAction({
  name: 'get_payment_request',
  displayName: 'Get Payment Request',
  description: 'Get a Xendit v3 payment request by ID.',
  requireAuth: true,
  props: {
    paymentRequestId: Property.ShortText({ displayName: 'Payment Request ID', required: true }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { paymentRequestId: string; forUserId?: string }
    return xenditRequest(getAuth(context.auth), `/v3/payment_requests/${encodeURIComponent(props.paymentRequestId)}`, 'GET', undefined, undefined, {
      forUserId: props.forUserId,
      includeApiVersion: true,
    })
  },
})

const createPaymentLinkAction = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Create a Xendit hosted payment link using the Payment Link / invoice API.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false, defaultValue: 'IDR' }),
    invoiceDuration: Property.Number({ displayName: 'Invoice Duration Seconds', required: false }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    items: Property.Json({ displayName: 'Items', required: false }),
    successRedirectUrl: Property.ShortText({ displayName: 'Success Redirect URL', required: false }),
    failureRedirectUrl: Property.ShortText({ displayName: 'Failure Redirect URL', required: false }),
    shouldSendEmail: Property.Checkbox({ displayName: 'Send Email', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/v2/invoices', 'POST', cleanObject({
      external_id: props.externalId,
      amount: props.amount,
      description: props.description,
      currency: props.currency,
      invoice_duration: props.invoiceDuration,
      customer: props.customer,
      items: props.items,
      success_redirect_url: props.successRedirectUrl,
      failure_redirect_url: props.failureRedirectUrl,
      should_send_email: props.shouldSendEmail,
      metadata: props.metadata,
    }), undefined, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
    })
  },
})

const getPaymentLinkAction = createAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Get a Xendit payment link / invoice by ID.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: string; forUserId?: string }
    return xenditRequest(getAuth(context.auth), `/v2/invoices/${encodeURIComponent(props.invoiceId)}`, 'GET', undefined, undefined, { forUserId: props.forUserId })
  },
})

const listPaymentLinksAction = createAction({
  name: 'list_payment_links',
  displayName: 'List Payment Links',
  description: 'List Xendit payment links / invoices with optional status and date filters.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    statuses: Property.Json({ displayName: 'Statuses', description: 'Optional array of invoice statuses.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    createdAfter: Property.ShortText({ displayName: 'Created After', required: false }),
    createdBefore: Property.ShortText({ displayName: 'Created Before', required: false }),
    paidAfter: Property.ShortText({ displayName: 'Paid After', required: false }),
    paidBefore: Property.ShortText({ displayName: 'Paid Before', required: false }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/v2/invoices', 'GET', undefined, {
      external_id: props.externalId,
      statuses: props.statuses,
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      created_after: props.createdAfter,
      created_before: props.createdBefore,
      paid_after: props.paidAfter,
      paid_before: props.paidBefore,
    }, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
    })
  },
})

const expirePaymentLinkAction = createAction({
  name: 'expire_payment_link',
  displayName: 'Expire Payment Link',
  description: 'Expire a Xendit payment link / invoice so it can no longer be paid.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: string; forUserId?: string }
    return xenditRequest(getAuth(context.auth), `/v2/invoices/${encodeURIComponent(props.invoiceId)}/expire`, 'POST', {}, undefined, { forUserId: props.forUserId })
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Initiate a Xendit refund for a successful payment request.',
  requireAuth: true,
  props: {
    paymentRequestId: Property.ShortText({ displayName: 'Payment Request ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: true }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    forUserId: forUserIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/refunds', 'POST', cleanObject({
      payment_request_id: props.paymentRequestId,
      reason: props.reason,
      reference_id: props.referenceId,
      amount: props.amount,
      currency: props.currency,
      metadata: props.metadata,
    }), undefined, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
      idempotencyKey: typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    })
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Get a Xendit refund by ID.',
  requireAuth: true,
  props: {
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { refundId: string; forUserId?: string }
    return xenditRequest(getAuth(context.auth), `/refunds/${encodeURIComponent(props.refundId)}`, 'GET', undefined, undefined, { forUserId: props.forUserId })
  },
})

const listRefundsAction = createAction({
  name: 'list_refunds',
  displayName: 'List Refunds',
  description: 'List Xendit refunds with optional payment request and reference filters.',
  requireAuth: true,
  props: {
    paymentRequestId: Property.ShortText({ displayName: 'Payment Request ID', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    afterId: Property.ShortText({ displayName: 'After ID', required: false }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/refunds', 'GET', undefined, {
      payment_request_id: props.paymentRequestId,
      reference_id: props.referenceId,
      status: props.status,
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      after_id: props.afterId,
    }, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
    })
  },
})

const createPayoutAction = createAction({
  name: 'create_payout',
  displayName: 'Create Payout',
  description: 'Create a Xendit payout/disbursement. This moves money to the requested destination when the account is approved.',
  requireAuth: true,
  props: {
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }),
    channelCode: Property.ShortText({ displayName: 'Channel Code', description: 'Destination channel code such as a bank or e-wallet rail.', required: true }),
    channelProperties: Property.Json({ displayName: 'Channel Properties', description: 'Destination account properties required by the selected payout channel.', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'IDR' }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    receiptNotification: Property.Json({ displayName: 'Receipt Notification', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    forUserId: forUserIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/v2/payouts', 'POST', cleanObject({
      reference_id: props.referenceId,
      channel_code: props.channelCode,
      channel_properties: props.channelProperties,
      amount: props.amount,
      currency: props.currency,
      description: props.description,
      receipt_notification: props.receiptNotification,
      metadata: props.metadata,
    }), undefined, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
      idempotencyKey: typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
    })
  },
})

const getPayoutAction = createAction({
  name: 'get_payout',
  displayName: 'Get Payout',
  description: 'Get a Xendit payout by ID.',
  requireAuth: true,
  props: {
    payoutId: Property.ShortText({ displayName: 'Payout ID', required: true }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { payoutId: string; forUserId?: string }
    return xenditRequest(getAuth(context.auth), `/v2/payouts/${encodeURIComponent(props.payoutId)}`, 'GET', undefined, undefined, { forUserId: props.forUserId })
  },
})

const listPayoutsAction = createAction({
  name: 'list_payouts',
  displayName: 'List Payouts',
  description: 'List Xendit payouts with optional reference, status, channel, and cursor filters.',
  requireAuth: true,
  props: {
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    channelCode: Property.ShortText({ displayName: 'Channel Code', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    afterId: Property.ShortText({ displayName: 'After ID', required: false }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/v2/payouts', 'GET', undefined, {
      reference_id: props.referenceId,
      status: props.status,
      channel_code: props.channelCode,
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      after_id: props.afterId,
    }, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
    })
  },
})

const cancelPayoutAction = createAction({
  name: 'cancel_payout',
  displayName: 'Cancel Payout',
  description: 'Cancel a Xendit payout when the payout is still in a cancellable state.',
  requireAuth: true,
  props: {
    payoutId: Property.ShortText({ displayName: 'Payout ID', required: true }),
    forUserId: forUserIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(
      getAuth(context.auth),
      `/v2/payouts/${encodeURIComponent(String(props.payoutId))}/cancel`,
      'POST',
      {},
      undefined,
      {
        forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
        idempotencyKey: typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
      },
    )
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Xendit transactions with payment status, channel, reference, and currency filters.',
  requireAuth: true,
  props: {
    types: Property.Json({ displayName: 'Types', description: 'Optional array of transaction types.', required: false }),
    statuses: Property.Json({ displayName: 'Statuses', description: 'Optional array of transaction statuses.', required: false }),
    channelCategories: Property.Json({ displayName: 'Channel Categories', description: 'Optional array of channel categories.', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    productId: Property.ShortText({ displayName: 'Product ID', required: false }),
    accountIdentifier: Property.ShortText({ displayName: 'Account Identifier', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    afterId: Property.ShortText({ displayName: 'After ID', required: false }),
    forUserId: forUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return xenditRequest(getAuth(context.auth), '/transactions', 'GET', undefined, {
      types: props.types,
      statuses: props.statuses,
      channel_categories: props.channelCategories,
      reference_id: props.referenceId,
      product_id: props.productId,
      account_identifier: props.accountIdentifier,
      currency: props.currency,
      limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 10)), 1), 100),
      after_id: props.afterId,
    }, {
      forUserId: typeof props.forUserId === 'string' ? props.forUserId : undefined,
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

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let index = 0; index < a.length; index += 1) result |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return result === 0
}

function payloadBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function eventType(body: JsonObject): string {
  const explicit = body.event ?? body.event_type ?? body.type
  if (hasValue(explicit)) return String(explicit)
  return hasValue(body.callback_virtual_account_id) || hasValue(body.external_id) ? 'payment_link' : ''
}

function eventStatus(body: JsonObject): string {
  return String(body.status ?? body.payment_status ?? body.refund_status ?? '')
}

function eventId(body: JsonObject): string {
  return String(body.id ?? body.payment_request_id ?? body.payment_id ?? body.external_id ?? body.reference_id ?? JSON.stringify(body).slice(0, 120))
}

async function filteredWebhookEvents(context: any, defaults?: { events?: string[]; statuses?: string[] }) {
  const props = context.propsValue as { callbackToken?: string; events?: string[]; statuses?: string[]; requireValidCallbackToken?: boolean }
  const body = payloadBody(context)
  const headers = objectValue(context.payload?.headers)
  const providedToken = headerValue(headers, 'x-callback-token')
  const tokenVerified = props.callbackToken ? Boolean(providedToken && constantTimeEqual(providedToken, props.callbackToken)) : undefined
  if (props.requireValidCallbackToken !== false && tokenVerified !== true) return []
  const selectedEvents = props.events?.length ? props.events : defaults?.events
  const selectedStatuses = props.statuses?.length ? props.statuses : defaults?.statuses
  if (selectedEvents?.length && !selectedEvents.includes(eventType(body))) return []
  if (selectedStatuses?.length && !selectedStatuses.includes(eventStatus(body))) return []
  return [{
    ...body,
    _dedupe_key: `xendit:${eventType(body)}:${eventId(body)}`,
    _callback_token_verified: tokenVerified === true,
  }]
}

const webhookProps = {
  callbackToken: Property.ShortText({
    displayName: 'Callback Token',
    description: 'Xendit webhook callback token from webhook settings.',
    required: true,
  }),
  events: Property.Array({ displayName: 'Event Types', required: false }),
  statuses: Property.Array({ displayName: 'Statuses', required: false }),
  requireValidCallbackToken: Property.Checkbox({ displayName: 'Require Valid Callback Token', required: false, defaultValue: true }),
}

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Xendit webhook events after verifying the x-callback-token header.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    event: 'payment.succeeded',
    payment_request_id: 'pr-123',
    status: 'SUCCEEDED',
    reference_id: 'order_123',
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

const paymentSucceededTrigger = createTrigger({
  name: 'payment_succeeded',
  displayName: 'Payment Succeeded',
  description: 'Receive successful Xendit payment request or payment link webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    event: 'payment.succeeded',
    payment_request_id: 'pr-123',
    status: 'SUCCEEDED',
    reference_id: 'order_123',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['payment.succeeded', 'payment.capture'], statuses: ['SUCCEEDED', 'PAID', 'COMPLETED'] })
  },
})

const refundUpdatedTrigger = createTrigger({
  name: 'refund_updated',
  displayName: 'Refund Updated',
  description: 'Receive Xendit refund webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    event: 'refund.succeeded',
    payment_request_id: 'pr-123',
    refund_id: 'ref-123',
    status: 'SUCCEEDED',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context, { events: ['refund.succeeded', 'refund.failed'], statuses: ['SUCCEEDED', 'FAILED'] })
  },
})

export const xendit = createPiece({
  displayName: 'Xendit',
  description: 'Southeast Asia payment API for payment requests, payment links, refunds, transactions, and callback-token webhooks.',
  logoUrl: 'https://weavz.io/integrations/xendit.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({
        displayName: 'Secret API Key',
        description: 'Xendit secret API key. Use the secret key as the Basic auth username.',
        required: true,
      }),
      forUserId: Property.ShortText({
        displayName: 'Default For User ID',
        description: 'Optional default XenPlatform sub-account business ID.',
        required: false,
      }),
      apiVersion: Property.ShortText({
        displayName: 'Payment Request API Version',
        description: 'Version header for v3 Payment Request endpoints.',
        required: false,
        defaultValue: DEFAULT_API_VERSION,
      }),
    },
  }),
  actions: [
    createPaymentRequestAction,
    getPaymentRequestAction,
    createPaymentLinkAction,
    getPaymentLinkAction,
    listPaymentLinksAction,
    expirePaymentLinkAction,
    createRefundAction,
    getRefundAction,
    listRefundsAction,
    createPayoutAction,
    getPayoutAction,
    listPayoutsAction,
    cancelPayoutAction,
    listTransactionsAction,
  ],
  triggers: [
    webhookEventTrigger,
    paymentSucceededTrigger,
    refundUpdatedTrigger,
  ],
})
