import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type VonageAuth = { apiKey: string; apiSecret: string }
type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function authValue(auth: unknown) {
  return auth as VonageAuth
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

function withCredentials(auth: VonageAuth, body: JsonObject = {}) {
  return {
    api_key: auth.apiKey,
    api_secret: auth.apiSecret,
    ...body,
  }
}

async function vonageJsonRequest(
  label: string,
  url: string,
  method = 'GET',
  body?: JsonObject,
  headers?: Record<string, string>,
) {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Vonage ${label} API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function vonageSmsRequest(auth: VonageAuth, body: JsonObject) {
  return vonageJsonRequest('SMS', 'https://rest.nexmo.com/sms/json', 'POST', withCredentials(auth, body))
}

async function vonageVerifyRequest(auth: VonageAuth, path: string, body: JsonObject) {
  return vonageJsonRequest('Verify', `https://api.nexmo.com/verify${path}`, 'POST', withCredentials(auth, body))
}

async function vonageBasicGetRequest(label: string, url: string, auth: VonageAuth, params: Record<string, string | number | boolean | undefined> = {}) {
  return vonageJsonRequest(label, `${url}${toQuery(params)}`, 'GET', undefined, {
    Authorization: `Basic ${btoa(`${auth.apiKey}:${auth.apiSecret}`)}`,
  })
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS message using the Vonage SMS API.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'Sender name or number.', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Recipient phone number in E.164 format.', required: true }),
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    clientRef: Property.ShortText({ displayName: 'Client Reference', description: 'Optional client reference for reporting.', required: false }),
    callback: Property.ShortText({ displayName: 'Delivery Receipt URL', description: 'Optional delivery receipt webhook URL for this message.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { from: string; to: string; text: string; clientRef?: string; callback?: string }
    return vonageSmsRequest(authValue(context.auth), {
      from: props.from,
      to: props.to,
      text: props.text,
      ...(props.clientRef && { 'client-ref': props.clientRef }),
      ...(props.callback && { callback: props.callback }),
    })
  },
})

const sendVerificationAction = createAction({
  name: 'send_verification',
  displayName: 'Send Verification',
  description: 'Request a verification code be sent to a phone number.',
  requireAuth: true,
  props: {
    number: Property.ShortText({ displayName: 'Phone Number', description: 'Phone number in E.164 format.', required: true }),
    brand: Property.ShortText({ displayName: 'Brand', description: 'Brand name shown in the verification message.', required: true }),
    codeLength: Property.Number({ displayName: 'Code Length', description: 'Length of the verification code (4 or 6).', required: false, defaultValue: 4 }),
    workflowId: Property.Number({ displayName: 'Workflow ID', description: 'Optional Verify v1 workflow ID.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { number: string; brand: string; codeLength?: number; workflowId?: number }
    return vonageVerifyRequest(authValue(context.auth), '/json', {
      number: props.number,
      brand: props.brand,
      code_length: String(props.codeLength ?? 4),
      ...(props.workflowId !== undefined && { workflow_id: props.workflowId }),
    })
  },
})

const checkVerificationAction = createAction({
  name: 'check_verification',
  displayName: 'Check Verification',
  description: 'Check a verification code submitted by a user.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'The request_id returned from the verification request.', required: true }),
    code: Property.ShortText({ displayName: 'Code', description: 'The verification code entered by the user.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { requestId: string; code: string }
    return vonageVerifyRequest(authValue(context.auth), '/check/json', { request_id: props.requestId, code: props.code })
  },
})

const cancelVerificationAction = createAction({
  name: 'cancel_verification',
  displayName: 'Cancel Verification',
  description: 'Cancel an in-progress verification request by exact request ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'The request_id to cancel.', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', description: 'Must be checked to cancel the verification.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { requestId: string; confirmCancel?: boolean }
    if (props.confirmCancel !== true) throw new Error('Confirm Cancel must be checked before cancelling a verification request.')
    return vonageVerifyRequest(authValue(context.auth), '/control/json', { request_id: props.requestId, cmd: 'cancel' })
  },
})

const getAccountBalanceAction = createAction({
  name: 'get_account_balance',
  displayName: 'Get Account Balance',
  description: 'Get the current Vonage API account balance.',
  requireAuth: true,
  props: {},
  async run(context) {
    return vonageBasicGetRequest('Account', 'https://rest.nexmo.com/account/get-balance', authValue(context.auth))
  },
})

const listOwnedNumbersAction = createAction({
  name: 'list_owned_numbers',
  displayName: 'List Owned Numbers',
  description: 'List phone numbers owned by the Vonage account.',
  requireAuth: true,
  props: {
    pattern: Property.ShortText({ displayName: 'Pattern', description: 'Optional number pattern filter.', required: false }),
    searchPattern: Property.Number({ displayName: 'Search Pattern', description: 'Optional Vonage search pattern value.', required: false }),
    index: Property.Number({ displayName: 'Index', required: false, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pattern?: string; searchPattern?: number; index?: number; size?: number }
    return vonageBasicGetRequest('Numbers', 'https://rest.nexmo.com/account/numbers', authValue(context.auth), {
      pattern: props.pattern,
      search_pattern: props.searchPattern,
      index: props.index ?? 1,
      size: props.size ?? 25,
    })
  },
})

function webhookPayload(context: { payload: { body?: unknown } | unknown }, includeSignatureFields?: boolean) {
  const body = objectValue((context.payload as { body?: unknown })?.body) ?? objectValue(context.payload) ?? {}
  if (includeSignatureFields) return body
  const copy: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (['sig', 'nonce', 'timestamp'].includes(key)) continue
    copy[key] = value
  }
  return copy
}

const inboundSmsTrigger = createTrigger({
  name: 'inbound_sms_received',
  displayName: 'Inbound SMS Received',
  description: 'Receive Vonage inbound SMS webhooks. Configure this webhook URL in Vonage; signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    to: Property.ShortText({ displayName: 'To Number', description: 'Optional exact destination number filter.', required: false }),
    includeSignatureFields: Property.Checkbox({ displayName: 'Include Signature Fields', description: 'Return sig/nonce/timestamp fields if Vonage sends them.', required: false, defaultValue: false }),
  },
  sampleData: { msisdn: '15551234567', to: '15557654321', text: 'Hello', messageId: 'message-id' },
  async onEnable(context) {
    await context.store.put('vonageInboundSmsWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('vonageInboundSmsWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { to?: string; includeSignatureFields?: boolean }
    const body = webhookPayload(context, props.includeSignatureFields)
    if (props.to && String(body.to ?? '') !== props.to) return []
    return [body]
  },
})

const smsDeliveryReceiptTrigger = createTrigger({
  name: 'sms_delivery_receipt_received',
  displayName: 'SMS Delivery Receipt Received',
  description: 'Receive Vonage SMS delivery receipt webhooks. Configure the callback URL on messages or in Vonage settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    status: Property.ShortText({ displayName: 'Status', description: 'Optional exact status filter.', required: false }),
    includeSignatureFields: Property.Checkbox({ displayName: 'Include Signature Fields', required: false, defaultValue: false }),
  },
  sampleData: { messageId: 'message-id', status: 'delivered', msisdn: '15551234567', to: '15557654321' },
  async onEnable(context) {
    await context.store.put('vonageDeliveryReceiptWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('vonageDeliveryReceiptWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { status?: string; includeSignatureFields?: boolean }
    const body = webhookPayload(context, props.includeSignatureFields)
    if (props.status && String(body.status ?? '') !== props.status) return []
    return [body]
  },
})

export const vonage = createPiece({
  displayName: 'Vonage',
  description: 'Cloud communications platform for SMS, phone numbers, account balance, and verification.',
  logoUrl: 'https://weavz.io/integrations/vonage.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Vonage API credentials.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', description: 'Your Vonage API key.', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', description: 'Your Vonage API secret.', required: true }),
    },
  }),
  actions: [
    sendSmsAction,
    sendVerificationAction,
    checkVerificationAction,
    cancelVerificationAction,
    getAccountBalanceAction,
    listOwnedNumbersAction,
  ],
  triggers: [inboundSmsTrigger, smsDeliveryReceiptTrigger],
})
