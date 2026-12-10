import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type HyperPayAuth = {
  accessToken: string
  entityId: string
  region?: string
  environment?: string
}

const REGIONS: Record<string, string> = {
  eu: 'eu',
  mea: 'eu',
  us: 'us',
}

function getAuth(auth: unknown): HyperPayAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: HyperPayAuth }).props : auth as HyperPayAuth | undefined
  if (!value?.accessToken || !value.entityId) throw new Error('HyperPay access token and entity ID are required.')
  return value
}

function baseUrl(auth: HyperPayAuth): string {
  const region = REGIONS[auth.region ?? 'eu'] ?? 'eu'
  const env = auth.environment === 'production' ? 'prod' : 'test'
  return `https://${region}-${env}.oppwa.com/v1`
}

function formBody(values: Record<string, unknown>, entityId: string): URLSearchParams {
  const params = new URLSearchParams({ entityId })
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return params
}

async function hyperpayRequest(auth: HyperPayAuth, path: string, method = 'GET', body?: Record<string, unknown>, query?: Record<string, unknown>) {
  const url = new URL(`${baseUrl(auth)}${path}`)
  if (method === 'GET') {
    url.searchParams.set('entityId', auth.entityId)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    ...(body !== undefined && method !== 'GET' ? { body: formBody(body, auth.entityId) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`HyperPay API error (${response.status}): ${text}`)
  return data
}

const prepareCheckout = createAction({
  name: 'prepare_checkout',
  displayName: 'Prepare Checkout',
  description: 'Create a HyperPay COPYandPAY checkout ID for a debit sale or preauthorization.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', description: 'Amount as a decimal string, for example 92.00.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    paymentType: Property.StaticDropdown({
      displayName: 'Payment Type',
      required: true,
      defaultValue: 'DB',
      options: { options: [{ label: 'Debit/Sale', value: 'DB' }, { label: 'Preauthorization', value: 'PA' }] },
    }),
    merchantTransactionId: Property.ShortText({ displayName: 'Merchant Transaction ID', required: false }),
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: false }),
    shopperResultUrl: Property.ShortText({ displayName: 'Shopper Result URL', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    extra_fields: Property.Json({ displayName: 'Extra Fields', description: 'Additional HyperPay form fields such as billing or risk parameters.', required: false }),
  },
  async run(context) {
    const { extra_fields, ...props } = context.propsValue as Record<string, unknown>
    return hyperpayRequest(getAuth(context.auth), '/checkouts', 'POST', { ...(extra_fields as Record<string, unknown> ?? {}), ...props })
  },
})

const getCheckoutPayment = createAction({
  name: 'get_checkout_payment',
  displayName: 'Get Checkout Payment',
  description: 'Retrieve the payment result for a HyperPay checkout ID.',
  requireAuth: true,
  props: { checkout_id: Property.ShortText({ displayName: 'Checkout ID', required: true }) },
  async run(context) {
    return hyperpayRequest(getAuth(context.auth), `/checkouts/${encodeURIComponent(String(context.propsValue.checkout_id))}/payment`)
  },
})

const getPaymentStatus = createAction({
  name: 'get_payment_status',
  displayName: 'Get Payment Status',
  description: 'Retrieve a HyperPay payment by payment ID.',
  requireAuth: true,
  props: { payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    return hyperpayRequest(getAuth(context.auth), `/payments/${encodeURIComponent(String(context.propsValue.payment_id))}`)
  },
})

function followUpAction(name: string, displayName: string, paymentType: 'CP' | 'RF' | 'RV') {
  return createAction({
    name,
    displayName,
    description: `${displayName} a HyperPay payment using the referenced payment ID.`,
    requireAuth: true,
    props: {
      payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }),
      amount: Property.ShortText({ displayName: 'Amount', required: paymentType !== 'RV' }),
      currency: Property.ShortText({ displayName: 'Currency', required: paymentType !== 'RV' }),
      merchantTransactionId: Property.ShortText({ displayName: 'Merchant Transaction ID', required: false }),
      confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
    },
    async run(context) {
      const { payment_id, confirm_funds_movement, ...body } = context.propsValue as Record<string, unknown>
      if (confirm_funds_movement !== true) throw new Error(`Set confirm_funds_movement to true to ${displayName.toLowerCase()} a HyperPay payment.`)
      return hyperpayRequest(getAuth(context.auth), `/payments/${encodeURIComponent(String(payment_id))}`, 'POST', { ...body, paymentType })
    },
  })
}

const webhookReceived = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive HyperPay webhook notifications. Configure the trigger URL as the notification URL; this trigger does not verify signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { type: 'PAYMENT', payload: { id: '8a829449...' } },
  async onEnable(context) { await context.store.put('hyperpayWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('hyperpayWebhookUrl') },
  async run(context) { return [context.payload.body as Record<string, unknown>] },
})

export const hyperpay = createPiece({
  displayName: 'HyperPay',
  description: 'Create HyperPay checkouts, query payments, and run capture, refund, and reversal follow-up operations.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/hyperpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'HyperPay merchant access token and entity ID for COPYandPAY/server-to-server APIs.',
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      entityId: PieceAuth.SecretText({ displayName: 'Entity ID', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'test',
        options: { options: [{ label: 'Test', value: 'test' }, { label: 'Production', value: 'production' }] },
      }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'eu',
        options: { options: [{ label: 'Europe / MENA', value: 'eu' }, { label: 'United States', value: 'us' }] },
      }),
    },
  }),
  actions: [
    prepareCheckout,
    getCheckoutPayment,
    getPaymentStatus,
    followUpAction('capture_payment', 'Capture Payment', 'CP'),
    followUpAction('refund_payment', 'Refund Payment', 'RF'),
    followUpAction('reverse_payment', 'Reverse Payment', 'RV'),
  ],
  triggers: [webhookReceived],
})
