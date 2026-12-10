import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type PesapalAuth = {
  consumerKey: string
  consumerSecret: string
  environment?: string
}

type PesapalToken = {
  token: string
  expiresAtMs: number
}

const tokenCache = new Map<string, PesapalToken>()

function getAuth(auth: unknown): PesapalAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: PesapalAuth }).props : auth as PesapalAuth | undefined
  if (!value?.consumerKey || !value.consumerSecret) throw new Error('Pesapal consumer key and consumer secret are required.')
  return value
}

function baseUrl(auth: PesapalAuth): string {
  return auth.environment === 'production' ? 'https://pay.pesapal.com/v3/api' : 'https://cybqa.pesapal.com/pesapalv3/api'
}

function cacheKey(auth: PesapalAuth): string {
  return [
    auth.environment === 'production' ? 'production' : 'sandbox',
    auth.consumerKey,
    auth.consumerSecret,
  ].join(':')
}

async function getToken(auth: PesapalAuth): Promise<string> {
  const cached = tokenCache.get(cacheKey(auth))
  if (cached && cached.expiresAtMs - Date.now() > 30_000) return cached.token
  const response = await fetch(`${baseUrl(auth)}/Auth/RequestToken`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ consumer_key: auth.consumerKey, consumer_secret: auth.consumerSecret }),
  })
  const data = await response.json() as { token?: string; expiryDate?: string; message?: string }
  if (!response.ok || !data.token) throw new Error(`Pesapal authentication failed (${response.status}): ${JSON.stringify(data)}`)
  tokenCache.set(cacheKey(auth), {
    token: data.token,
    expiresAtMs: data.expiryDate ? Date.parse(data.expiryDate) : Date.now() + 4 * 60_000,
  })
  return data.token
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function pesapalRequest(auth: PesapalAuth, path: string, method = 'GET', body?: unknown, query?: Record<string, unknown>) {
  const token = await getToken(auth)
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Pesapal API error (${response.status}): ${text}`)
  return data
}

const registerIpnUrl = createAction({
  name: 'register_ipn_url',
  displayName: 'Register IPN URL',
  description: 'Register an Instant Payment Notification URL and receive the notification_id required for payment orders.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'IPN URL', required: true }),
    ipn_notification_type: Property.StaticDropdown({
      displayName: 'Notification Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'GET', value: 'GET' }] },
    }),
  },
  async run(context) {
    return pesapalRequest(getAuth(context.auth), '/URLSetup/RegisterIPN', 'POST', context.propsValue)
  },
})

const listIpnUrls = createAction({
  name: 'list_ipn_urls',
  displayName: 'List IPN URLs',
  description: 'List registered Pesapal IPN URLs for the merchant account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pesapalRequest(getAuth(context.auth), '/URLSetup/GetIpnList')
  },
})

const submitOrder = createAction({
  name: 'submit_order',
  displayName: 'Submit Order',
  description: 'Create a Pesapal payment order and return a redirect URL for customer payment.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Merchant Reference', description: 'Unique merchant order reference, max 50 characters.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    callback_url: Property.ShortText({ displayName: 'Callback URL', required: true }),
    notification_id: Property.ShortText({ displayName: 'Notification ID', description: 'IPN ID returned by Register IPN URL.', required: true }),
    cancellation_url: Property.ShortText({ displayName: 'Cancellation URL', required: false }),
    redirect_mode: Property.StaticDropdown({
      displayName: 'Redirect Mode',
      required: false,
      options: { options: [{ label: 'Top Window', value: 'TOP_WINDOW' }, { label: 'Parent Window', value: 'PARENT_WINDOW' }] },
    }),
    branch: Property.ShortText({ displayName: 'Branch', required: false }),
    billing_address: Property.Json({ displayName: 'Billing Address', description: 'Customer address object with email_address or phone_number.', required: true }),
  },
  async run(context) {
    return pesapalRequest(getAuth(context.auth), '/Transactions/SubmitOrderRequest', 'POST', context.propsValue)
  },
})

const getTransactionStatus = createAction({
  name: 'get_transaction_status',
  displayName: 'Get Transaction Status',
  description: 'Retrieve the current Pesapal status by order tracking ID.',
  requireAuth: true,
  props: {
    orderTrackingId: Property.ShortText({ displayName: 'Order Tracking ID', required: true }),
  },
  async run(context) {
    const { orderTrackingId } = context.propsValue as { orderTrackingId: string }
    return pesapalRequest(getAuth(context.auth), '/Transactions/GetTransactionStatus', 'GET', undefined, { orderTrackingId })
  },
})

const cancelOrder = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a pending or incomplete Pesapal order request.',
  requireAuth: true,
  props: {
    order_tracking_id: Property.ShortText({ displayName: 'Order Tracking ID', required: true }),
    confirm_cancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { order_tracking_id, confirm_cancel } = context.propsValue as { order_tracking_id: string; confirm_cancel: boolean }
    if (confirm_cancel !== true) throw new Error('Set confirm_cancel to true to cancel a Pesapal order.')
    return pesapalRequest(getAuth(context.auth), '/Transactions/CancelOrder', 'POST', { order_tracking_id })
  },
})

const requestRefund = createAction({
  name: 'request_refund',
  displayName: 'Request Refund',
  description: 'Request a full or partial refund using the Pesapal processor confirmation code.',
  requireAuth: true,
  props: {
    confirmation_code: Property.ShortText({ displayName: 'Confirmation Code', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    username: Property.ShortText({ displayName: 'Requester Username', required: true }),
    remarks: Property.ShortText({ displayName: 'Refund Remarks', required: true }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const { confirm_funds_movement, ...body } = context.propsValue as Record<string, unknown>
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to request a Pesapal refund.')
    return pesapalRequest(getAuth(context.auth), '/Transactions/RefundRequest', 'POST', body)
  },
})

const ipnReceived = createTrigger({
  name: 'ipn_received',
  displayName: 'IPN Received',
  description: 'Receive a Pesapal IPN status-change notification. Call Get Transaction Status before fulfillment.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { OrderTrackingId: 'b945e4af-80a5-4ec1-8706-e03f8332fb04', OrderNotificationType: 'IPNCHANGE', OrderMerchantReference: 'TEST1515111119' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) {
    return [{ ...(context.payload.body as Record<string, unknown> ?? {}), ...(context.payload.queryParams as Record<string, unknown> ?? {}) }]
  },
})

export const pesapal = createPiece({
  displayName: 'Pesapal',
  description: 'Create Pesapal payment orders, manage IPN URLs, check transaction status, cancel orders, and request refunds.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/pesapal.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Pesapal API 3.0 merchant credentials. The integration exchanges them for short-lived bearer tokens.',
    props: {
      consumerKey: PieceAuth.SecretText({ displayName: 'Consumer Key', required: true }),
      consumerSecret: PieceAuth.SecretText({ displayName: 'Consumer Secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [registerIpnUrl, listIpnUrls, submitOrder, getTransactionStatus, cancelOrder, requestRefund],
  triggers: [ipnReceived],
})
