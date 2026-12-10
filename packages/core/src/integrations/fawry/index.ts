import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type FawryAuth = {
  merchantCode: string
  secureKey: string
  environment?: string
}

const STAGING_BASE = 'https://atfawry.fawrystaging.com'
const PRODUCTION_BASE = 'https://atfawry.com'

function getAuth(auth: unknown): FawryAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: FawryAuth }).props : auth as FawryAuth | undefined
  if (!value?.merchantCode || !value.secureKey) throw new Error('Fawry merchant code and secure key are required.')
  return value
}

function baseUrl(auth: FawryAuth): string {
  return auth.environment === 'production' ? PRODUCTION_BASE : STAGING_BASE
}

function amount2(value: unknown): string {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) throw new Error('Amount must be numeric.')
  return number.toFixed(2)
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(message: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message)))
}

async function fawryRequest(auth: FawryAuth, path: string, method: 'GET' | 'POST', body?: Record<string, unknown>, query?: Record<string, unknown>) {
  const url = new URL(`${baseUrl(auth)}${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Fawry API error (${response.status}): ${text}`)
  return data
}

async function checkoutSignature(auth: FawryAuth, request: Record<string, unknown>): Promise<string> {
  const items = [...(request.chargeItems as Array<Record<string, unknown>> ?? [])].sort((a, b) => String(a.itemId).localeCompare(String(b.itemId)))
  const itemString = items.map((item) => `${item.itemId}${item.quantity}${amount2(item.price)}`).join('')
  return sha256Hex(`${auth.merchantCode}${request.merchantRefNum}${request.customerProfileId ?? ''}${request.returnUrl}${itemString}${auth.secureKey}`)
}

async function createCheckoutLinkBody(auth: FawryAuth, props: Record<string, unknown>) {
  const request = {
    ...props,
    merchantCode: auth.merchantCode,
  }
  return {
    ...request,
    signature: await checkoutSignature(auth, request),
  }
}

const createCheckoutLink = createAction({
  name: 'create_checkout_link',
  displayName: 'Create Checkout Link',
  description: 'Create a FawryPay hosted checkout link.',
  requireAuth: true,
  props: {
    merchantRefNum: Property.ShortText({ displayName: 'Merchant Reference Number', required: true }),
    customerMobile: Property.ShortText({ displayName: 'Customer Mobile', required: false }),
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: false }),
    customerName: Property.ShortText({ displayName: 'Customer Name', required: false }),
    customerProfileId: Property.ShortText({ displayName: 'Customer Profile ID', required: false }),
    language: Property.StaticDropdown({
      displayName: 'Language',
      required: true,
      defaultValue: 'en-gb',
      options: { options: [{ label: 'English', value: 'en-gb' }, { label: 'Arabic', value: 'ar-eg' }] },
    }),
    returnUrl: Property.ShortText({ displayName: 'Return URL', required: true }),
    orderWebHookUrl: Property.ShortText({ displayName: 'Order Webhook URL', required: false }),
    paymentExpiry: Property.ShortText({ displayName: 'Payment Expiry Timestamp', required: false }),
    authCaptureModePayment: Property.Checkbox({ displayName: 'Authorize Then Capture', required: false, defaultValue: false }),
    paymentMethod: Property.ShortText({ displayName: 'Payment Method', description: 'Optional method such as CARD, PayAtFawry, MWALLET, VALU, or CashOnDelivery.', required: false }),
    chargeItems: Property.Json({ displayName: 'Charge Items', description: 'Array of items with itemId, description, price, quantity, and optional imageUrl.', required: true }),
    extra_fields: Property.Json({ displayName: 'Extra Fields', description: 'Optional Fawry checkout fields such as selectedShippingAddress.', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { extra_fields, ...props } = context.propsValue as Record<string, unknown>
    const body = await createCheckoutLinkBody(auth, { ...(extra_fields as Record<string, unknown> ?? {}), ...props })
    return fawryRequest(auth, '/ECommerceWeb/Fawry/payments/charge', 'POST', body)
  },
})

const getPaymentStatus = createAction({
  name: 'get_payment_status',
  displayName: 'Get Payment Status',
  description: 'Pull the current FawryPay payment status for a merchant reference.',
  requireAuth: true,
  props: { merchantRefNumber: Property.ShortText({ displayName: 'Merchant Reference Number', required: true }) },
  async run(context) {
    const auth = getAuth(context.auth)
    const merchantRefNumber = String(context.propsValue.merchantRefNumber)
    const signature = await sha256Hex(`${auth.merchantCode}${merchantRefNumber}${auth.secureKey}`)
    return fawryRequest(auth, '/ECommerceWeb/Fawry/payments/status/v2', 'GET', undefined, { merchantCode: auth.merchantCode, merchantRefNumber, signature })
  },
})

const refundPayment = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Issue a full or partial FawryPay refund by Fawry reference number.',
  requireAuth: true,
  props: {
    referenceNumber: Property.ShortText({ displayName: 'Fawry Reference Number', required: true }),
    refundAmount: Property.Number({ displayName: 'Refund Amount', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { referenceNumber, refundAmount, reason, confirm_funds_movement } = context.propsValue as {
      referenceNumber: string; refundAmount: number; reason?: string; confirm_funds_movement: boolean
    }
    if (confirm_funds_movement !== true) throw new Error('Set confirm_funds_movement to true to refund a Fawry payment.')
    const amount = amount2(refundAmount)
    const signature = await sha256Hex(`${auth.merchantCode}${referenceNumber}${amount}${reason ?? ''}${auth.secureKey}`)
    return fawryRequest(auth, '/ECommerceWeb/Fawry/payments/refund', 'POST', { merchantCode: auth.merchantCode, referenceNumber, refundAmount: amount, reason, signature })
  },
})

const cancelUnpaidOrder = createAction({
  name: 'cancel_unpaid_order',
  displayName: 'Cancel Unpaid Order',
  description: 'Cancel an unpaid FawryPay order by merchant reference number.',
  requireAuth: true,
  props: {
    merchantRefNumber: Property.ShortText({ displayName: 'Merchant Reference Number', required: true }),
    confirm_cancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { merchantRefNumber, confirm_cancel } = context.propsValue as { merchantRefNumber: string; confirm_cancel: boolean }
    if (confirm_cancel !== true) throw new Error('Set confirm_cancel to true to cancel a Fawry order.')
    const signature = await sha256Hex(`${auth.merchantCode}${merchantRefNumber}${auth.secureKey}`)
    return fawryRequest(auth, '/ECommerceWeb/Fawry/payments/cancel-unpaid-order', 'POST', { merchantCode: auth.merchantCode, merchantRefNumber, signature })
  },
})

async function verifyFawryCallback(auth: FawryAuth, body: Record<string, unknown>): Promise<boolean | null> {
  const received = String(body.signature ?? '')
  if (!received) return null
  const expected = await sha256Hex([
    body.referenceNumber ?? '',
    body.merchantRefNumber ?? body.merchantRefNum ?? '',
    body.paymentAmount ? amount2(body.paymentAmount) : '',
    body.orderAmount ? amount2(body.orderAmount) : '',
    body.orderStatus ?? '',
    body.paymentMethod ?? '',
    body.fawryFees ? amount2(body.fawryFees) : '',
    body.shippingFees ? amount2(body.shippingFees) : '',
    body.authNumber ?? '',
    body.customerMail ?? '',
    body.customerMobile ?? '',
    auth.secureKey,
  ].join(''))
  return expected === received
}

const paymentNotificationReceived = createTrigger({
  name: 'payment_notification_received',
  displayName: 'Payment Notification Received',
  description: 'Receive FawryPay payment notifications and verify the callback signature when present.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: { require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }) },
  sampleData: { orderStatus: 'PAID', merchantRefNumber: '9990d0642040', referenceNumber: '963455678', _signature_verified: true },
  async onEnable(context) { await context.store.put('fawryWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('fawryWebhookUrl') },
  async run(context) {
    const body = context.payload.body as Record<string, unknown> ?? {}
    const verified = await verifyFawryCallback(getAuth(context.auth), body)
    if ((context.propsValue as { require_valid_signature?: boolean }).require_valid_signature && verified !== true) {
      throw new Error('FawryPay callback signature verification failed or signature was absent.')
    }
    return [{ ...body, _signature_verified: verified }]
  },
})

export const fawry = createPiece({
  displayName: 'FawryPay',
  description: 'Create FawryPay hosted checkout links, check statuses, cancel unpaid orders, refund paid orders, and receive signed notifications.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/fawry.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'FawryPay merchant code and secure hash key. Requests are signed with SHA-256.',
    props: {
      merchantCode: PieceAuth.SecretText({ displayName: 'Merchant Code', required: true }),
      secureKey: PieceAuth.SecretText({ displayName: 'Secure Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'staging',
        options: { options: [{ label: 'Staging', value: 'staging' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [createCheckoutLink, getPaymentStatus, cancelUnpaidOrder, refundPayment],
  triggers: [paymentNotificationReceived],
})
