import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type IyzicoAuth = {
  apiKey: string
  secretKey: string
  environment?: 'sandbox' | 'production'
}

function baseUrl(auth: IyzicoAuth): string {
  return auth.environment === 'production' ? 'https://api.iyzipay.com' : 'https://sandbox-api.iyzipay.com'
}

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

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

function getAuth(auth: unknown): IyzicoAuth {
  const props = customAuthProps<IyzicoAuth>(auth, 'iyzico authentication')
  if (!props.apiKey || !props.secretKey) throw new Error('iyzico API Key and Secret Key are required.')
  return props
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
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

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

async function authorizationHeader(auth: IyzicoAuth, path: string, bodyString: string, randomKey?: string): Promise<{ authorization: string; randomKey: string }> {
  const rnd = randomKey?.trim() || `${Date.now()}${Math.floor(Math.random() * 1000000000)}`
  const signature = await hmacHex(auth.secretKey, `${rnd}${path}${bodyString}`)
  return {
    randomKey: rnd,
    authorization: `IYZWSv2 ${base64Encode(`apiKey:${auth.apiKey}&randomKey:${rnd}&signature:${signature}`)}`,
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

async function iyzicoRequest(auth: IyzicoAuth, path: string, method = 'POST', body?: JsonObject, query?: JsonObject, randomKey?: string) {
  const bodyString = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const signed = await authorizationHeader(auth, path, bodyString, randomKey)
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: signed.authorization,
      'x-iyzi-rnd': signed.randomKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok || payload?.status === 'failure') {
    throw new Error(`iyzico API error (${response.status}): ${payload?.errorMessage ?? payload?.body ?? JSON.stringify(payload)}`)
  }
  return payload
}

const localeProp = Property.StaticDropdown({
  displayName: 'Locale',
  required: false,
  defaultValue: 'en',
  options: { options: [{ label: 'English', value: 'en' }, { label: 'Turkish', value: 'tr' }] },
})

const randomKeyProp = Property.ShortText({
  displayName: 'Random Key',
  description: 'Optional x-iyzi-rnd value. Leave blank to generate one automatically.',
  required: false,
})

const checkBinAction = createAction({
  name: 'check_bin',
  displayName: 'Check BIN',
  description: 'Check card BIN metadata and installment eligibility with iyzico.',
  requireAuth: true,
  props: {
    binNumber: Property.ShortText({ displayName: 'BIN Number', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/bin/check', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      binNumber: props.binNumber,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const initializeCheckoutFormAction = createAction({
  name: 'initialize_checkout_form',
  displayName: 'Initialize Checkout Form',
  description: 'Create an iyzico hosted Checkout Form session for authorization or pre-authorization without collecting raw card data in Weavz.',
  requireAuth: true,
  props: {
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: true,
      defaultValue: 'auth',
      options: { options: [{ label: 'Authorize and Capture', value: 'auth' }, { label: 'Pre-Authorize', value: 'preauth' }] },
    }),
    price: Property.Number({ displayName: 'Price', required: true }),
    paidPrice: Property.Number({ displayName: 'Paid Price', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'TRY' }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    buyer: Property.Json({ displayName: 'Buyer', required: true }),
    billingAddress: Property.Json({ displayName: 'Billing Address', required: true }),
    basketItems: Property.Json({ displayName: 'Basket Items', description: 'Array of iyzico basket item objects.', required: true }),
    shippingAddress: Property.Json({ displayName: 'Shipping Address', required: false }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    basketId: Property.ShortText({ displayName: 'Basket ID', required: false }),
    paymentGroup: Property.ShortText({ displayName: 'Payment Group', required: false, defaultValue: 'PRODUCT' }),
    enabledInstallments: Property.Json({ displayName: 'Enabled Installments', description: 'Optional array such as [1,2,3,6,9,12].', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.mode === 'preauth'
      ? '/payment/iyzipos/checkoutform/initialize/preauth/ecom'
      : '/payment/iyzipos/checkoutform/initialize/auth/ecom'
    return iyzicoRequest(getAuth(context.auth), path, 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      price: props.price,
      paidPrice: props.paidPrice,
      currency: props.currency,
      basketId: props.basketId,
      paymentGroup: props.paymentGroup,
      callbackUrl: props.callbackUrl,
      enabledInstallments: props.enabledInstallments,
      buyer: props.buyer,
      shippingAddress: props.shippingAddress,
      billingAddress: props.billingAddress,
      basketItems: props.basketItems,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const retrieveCheckoutFormAction = createAction({
  name: 'retrieve_checkout_form',
  displayName: 'Retrieve Checkout Form Result',
  description: 'Retrieve iyzico Checkout Form payment details by token after callback.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/iyzipos/checkoutform/auth/ecom/detail', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      token: props.token,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const capturePreauthPaymentAction = createAction({
  name: 'capture_preauth_payment',
  displayName: 'Capture PreAuth Payment',
  description: 'Finalize/capture a previously pre-authorized iyzico payment.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    paidPrice: Property.Number({ displayName: 'Paid Price', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'TRY' }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    ip: Property.ShortText({ displayName: 'IP Address', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/postauth', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      paymentId: props.paymentId,
      paidPrice: props.paidPrice,
      currency: props.currency,
      ip: props.ip,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const cancelPaymentAction = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel an iyzico payment on the same day before settlement, returning the full authorization amount.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    ip: Property.ShortText({ displayName: 'IP Address', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/cancel', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      paymentId: props.paymentId,
      ip: props.ip,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const refundPaymentAction = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Create a full or partial iyzico Refund V2 using payment ID and amount.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    price: Property.Number({ displayName: 'Refund Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: false, defaultValue: 'TRY' }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    ip: Property.ShortText({ displayName: 'IP Address', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v2/payment/refund', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      paymentId: props.paymentId,
      price: props.price,
      currency: props.currency,
      ip: props.ip,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const getPaymentDetailAction = createAction({
  name: 'get_payment_detail',
  displayName: 'Get Payment Detail',
  description: 'Fetch current payment, refund, and fraud status from iyzico reporting by payment ID or payment conversation ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: false }),
    paymentConversationId: Property.ShortText({ displayName: 'Payment Conversation ID', required: false }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v2/reporting/payment/details', 'GET', undefined, cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      paymentId: props.paymentId,
      paymentConversationId: props.paymentConversationId,
    }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

function iyziLinkBody(props: JsonObject): JsonObject {
  return cleanObject({
    locale: props.locale,
    conversationId: props.conversationId,
    name: props.name,
    description: props.description,
    price: props.price,
    currency: props.currency,
    encodedImageFile: props.encodedImageFile,
    addressIgnorable: props.addressIgnorable,
    installmentRequested: props.installmentRequested,
    soldLimit: props.soldLimit,
  })
}

const iyziLinkProps = {
  name: Property.ShortText({ displayName: 'Name', required: true }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  price: Property.Number({ displayName: 'Price', required: true }),
  currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'TRY' }),
  encodedImageFile: Property.LongText({ displayName: 'Encoded Image File', required: false }),
  addressIgnorable: Property.Checkbox({ displayName: 'Address Ignorable', required: false }),
  installmentRequested: Property.Checkbox({ displayName: 'Installment Requested', required: false }),
  soldLimit: Property.Number({ displayName: 'Sold Limit', required: false }),
  conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
  locale: localeProp,
  randomKey: randomKeyProp,
}

const createLinkAction = createAction({
  name: 'create_link',
  displayName: 'Create iyzico Link',
  description: 'Create an iyzico Link payment product and return a shareable payment URL.',
  requireAuth: true,
  props: iyziLinkProps,
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v2/iyzilink/products', 'POST', iyziLinkBody(props), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const createFastLinkAction = createAction({
  name: 'create_fast_link',
  displayName: 'Create Fast Link',
  description: 'Create an iyzico Fast Link for small one-time collections.',
  requireAuth: true,
  props: iyziLinkProps,
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v2/iyzilink/fast-link/products', 'POST', iyziLinkBody(props), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const updateLinkAction = createAction({
  name: 'update_link',
  displayName: 'Update iyzico Link',
  description: 'Update an existing iyzico Link product by token.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
    ...iyziLinkProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), `/v2/iyzilink/products/${encodeURIComponent(String(props.token))}`, 'PUT', iyziLinkBody(props), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const getLinkAction = createAction({
  name: 'get_link',
  displayName: 'Get iyzico Link',
  description: 'Get iyzico Link product details by token.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `/v2/iyzilink/products/${encodeURIComponent(String(props.token))}`
    return iyzicoRequest(getAuth(context.auth), path, 'GET', undefined, cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
    }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const listLinksAction = createAction({
  name: 'list_links',
  displayName: 'List iyzico Links',
  description: 'List iyzico Link products with optional paging.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v2/iyzilink/products', 'GET', undefined, cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      page: props.page,
      count: props.count,
    }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const updateLinkStatusAction = createAction({
  name: 'update_link_status',
  displayName: 'Update iyzico Link Status',
  description: 'Set an iyzico Link product to ACTIVE or PASSIVE.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [{ label: 'Active', value: 'ACTIVE' }, { label: 'Passive', value: 'PASSIVE' }] },
    }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `/v2/iyzilink/products/${encodeURIComponent(String(props.token))}/status/${encodeURIComponent(String(props.status))}`
    return iyzicoRequest(getAuth(context.auth), path, 'PATCH', {}, cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
    }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const deleteLinkAction = createAction({
  name: 'delete_link',
  displayName: 'Delete iyzico Link',
  description: 'Delete an iyzico Link product by token.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `/v2/iyzilink/products/${encodeURIComponent(String(props.token))}`
    return iyzicoRequest(getAuth(context.auth), path, 'DELETE', {}, cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
    }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const listStoredCardsAction = createAction({
  name: 'list_stored_cards',
  displayName: 'List Stored Cards',
  description: 'List cards stored in iyzico for a cardUserKey without collecting card numbers in Weavz.',
  requireAuth: true,
  props: {
    cardUserKey: Property.ShortText({ displayName: 'Card User Key', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/cardstorage/cards', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      cardUserKey: props.cardUserKey,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const deleteStoredCardAction = createAction({
  name: 'delete_stored_card',
  displayName: 'Delete Stored Card',
  description: 'Delete a stored iyzico card by cardUserKey and cardToken.',
  requireAuth: true,
  props: {
    cardUserKey: Property.ShortText({ displayName: 'Card User Key', required: true }),
    cardToken: Property.ShortText({ displayName: 'Card Token', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/cardstorage/card', 'DELETE', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      cardUserKey: props.cardUserKey,
      cardToken: props.cardToken,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const createPaymentWithStoredCardAction = createAction({
  name: 'create_payment_with_stored_card',
  displayName: 'Create Payment with Stored Card',
  description: 'Create an iyzico payment using an existing cardUserKey and cardToken, avoiding raw card data in Weavz.',
  requireAuth: true,
  props: {
    price: Property.Number({ displayName: 'Price', required: true }),
    paidPrice: Property.Number({ displayName: 'Paid Price', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'TRY' }),
    cardUserKey: Property.ShortText({ displayName: 'Card User Key', required: true }),
    cardToken: Property.ShortText({ displayName: 'Card Token', required: true }),
    buyer: Property.Json({ displayName: 'Buyer', required: true }),
    billingAddress: Property.Json({ displayName: 'Billing Address', required: true }),
    basketItems: Property.Json({ displayName: 'Basket Items', description: 'Array of iyzico basket item objects.', required: true }),
    shippingAddress: Property.Json({ displayName: 'Shipping Address', required: false }),
    installment: Property.Number({ displayName: 'Installment', required: false, defaultValue: 1 }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    basketId: Property.ShortText({ displayName: 'Basket ID', required: false }),
    paymentGroup: Property.ShortText({ displayName: 'Payment Group', required: false, defaultValue: 'PRODUCT' }),
    paymentChannel: Property.ShortText({ displayName: 'Payment Channel', required: false, defaultValue: 'WEB' }),
    ip: Property.ShortText({ displayName: 'IP Address', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/auth', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      price: props.price,
      paidPrice: props.paidPrice,
      currency: props.currency,
      installment: props.installment,
      basketId: props.basketId,
      paymentGroup: props.paymentGroup,
      paymentChannel: props.paymentChannel,
      ip: props.ip,
      paymentCard: {
        cardUserKey: props.cardUserKey,
        cardToken: props.cardToken,
      },
      buyer: props.buyer,
      shippingAddress: props.shippingAddress,
      billingAddress: props.billingAddress,
      basketItems: props.basketItems,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const createSubmerchantAction = createAction({
  name: 'create_submerchant',
  displayName: 'Create Submerchant',
  description: 'Create an iyzico marketplace submerchant used for split settlement and submerchant transfers.',
  requireAuth: true,
  props: {
    submerchant: Property.Json({ displayName: 'Submerchant', description: 'Full iyzico submerchant creation body for PERSONAL, PRIVATE_COMPANY, or LIMITED_OR_JOINT_STOCK_COMPANY.', required: true }),
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/onboarding/submerchant', 'POST', objectValue(props.submerchant) ?? {}, undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const updateSubmerchantAction = createAction({
  name: 'update_submerchant',
  displayName: 'Update Submerchant',
  description: 'Update an existing iyzico marketplace submerchant account.',
  requireAuth: true,
  props: {
    submerchant: Property.Json({ displayName: 'Submerchant', description: 'Full iyzico submerchant update body.', required: true }),
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/onboarding/submerchant', 'PUT', objectValue(props.submerchant) ?? {}, undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const getSubmerchantAction = createAction({
  name: 'get_submerchant',
  displayName: 'Get Submerchant',
  description: 'Retrieve an iyzico submerchant by external ID.',
  requireAuth: true,
  props: {
    subMerchantExternalId: Property.ShortText({ displayName: 'Submerchant External ID', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/onboarding/submerchant/detail', 'POST', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      subMerchantExternalId: props.subMerchantExternalId,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const updateSubmerchantItemPriceAction = createAction({
  name: 'update_submerchant_item_price',
  displayName: 'Update Submerchant Item Price',
  description: 'Update submerchant payout amount or submerchant information for one iyzico payment transaction.',
  requireAuth: true,
  props: {
    paymentTransactionId: Property.ShortText({ displayName: 'Payment Transaction ID', required: true }),
    subMerchantKey: Property.ShortText({ displayName: 'Submerchant Key', required: false }),
    subMerchantPrice: Property.Number({ displayName: 'Submerchant Price', required: false }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/payment/item', 'PUT', cleanObject({
      locale: props.locale,
      conversationId: props.conversationId,
      paymentTransactionId: props.paymentTransactionId,
      subMerchantKey: props.subMerchantKey,
      subMerchantPrice: props.subMerchantPrice,
    }), undefined, typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const initializeMassPayoutAction = createAction({
  name: 'initialize_mass_payout',
  displayName: 'Initialize Mass Payout',
  description: 'Create an iyzico Mass Payout request with one or more payout items.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External ID', description: 'Merchant idempotency identifier for the mass payout.', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    purpose: Property.StaticDropdown({
      displayName: 'Purpose',
      required: false,
      options: { options: [
        { label: 'Salary', value: 'SALARY' },
        { label: 'Bonus', value: 'BONUS' },
        { label: 'Settlement', value: 'SETTLEMENT' },
        { label: 'Goods', value: 'GOODS' },
        { label: 'Services', value: 'SERVICES' },
        { label: 'Cashback', value: 'CASHBACK' },
        { label: 'Rebates', value: 'REBATES' },
        { label: 'Donations', value: 'DONATIONS' },
      ] },
    }),
    items: Property.Json({ displayName: 'Items', description: 'Array of iyzico mass payout item objects.', required: true }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v1/mass/payout/init', 'POST', cleanObject({
      externalId: props.externalId,
      conversationId: props.conversationId,
      purpose: props.purpose,
      items: props.items,
    }), cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const authorizeMassPayoutAction = createAction({
  name: 'authorize_mass_payout',
  displayName: 'Authorize Mass Payout',
  description: 'Authorize an initialized iyzico Mass Payout request so valid items can be processed.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v1/mass/payout/auth', 'POST', { requestId: props.requestId }, cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const cancelMassPayoutAction = createAction({
  name: 'cancel_mass_payout',
  displayName: 'Cancel Mass Payout',
  description: 'Cancel an iyzico Mass Payout request and its items that are still in INIT status.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `/v1/mass/payout/cancel/${encodeURIComponent(String(props.requestId))}`
    return iyzicoRequest(getAuth(context.auth), path, 'POST', {}, cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const retrieveMassPayoutAction = createAction({
  name: 'retrieve_mass_payout',
  displayName: 'Retrieve Mass Payout',
  description: 'Retrieve iyzico Mass Payout and item details by request ID or external mass payout ID.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: false }),
    externalMassPayoutId: Property.ShortText({ displayName: 'External Mass Payout ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 40 }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v1/mass/payout/retrieve', 'POST', cleanObject({
      requestId: props.requestId,
      externalMassPayoutId: props.externalMassPayoutId,
      page: props.page,
      size: props.size,
    }), cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const getMassPayoutItemAction = createAction({
  name: 'get_mass_payout_item',
  displayName: 'Get Mass Payout Item',
  description: 'Retrieve a single iyzico Mass Payout item by reference code.',
  requireAuth: true,
  props: {
    referenceCode: Property.ShortText({ displayName: 'Reference Code', required: true }),
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `/v1/mass/payout/retrieve/items/${encodeURIComponent(String(props.referenceCode))}`
    return iyzicoRequest(getAuth(context.auth), path, 'GET', undefined, cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

const getMassPayoutBalanceAction = createAction({
  name: 'get_mass_payout_balance',
  displayName: 'Get Mass Payout Balance',
  description: 'Fetch the available iyzico Mass Payout balance for the merchant.',
  requireAuth: true,
  props: {
    locale: localeProp,
    randomKey: randomKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return iyzicoRequest(getAuth(context.auth), '/v1/mass/payout/balance', 'GET', undefined, cleanObject({ locale: props.locale }), typeof props.randomKey === 'string' ? props.randomKey : undefined)
  },
})

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === target && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookMessage(secretKey: string, body: JsonObject, format: string): string {
  const eventType = String(body.iyziEventType ?? body.eventType ?? '')
  if (format === 'subscription' || body.subscriptionReferenceCode) {
    return `${body.merchantId ?? ''}${secretKey}${eventType}${body.subscriptionReferenceCode ?? ''}${body.orderReferenceCode ?? ''}${body.customerReferenceCode ?? ''}`
  }
  if (format === 'hpp' || body.token || body.iyziPaymentId) {
    return `${secretKey}${eventType}${body.iyziPaymentId ?? ''}${body.token ?? ''}${body.paymentConversationId ?? ''}${body.status ?? ''}`
  }
  return `${secretKey}${eventType}${body.paymentId ?? ''}${body.paymentConversationId ?? ''}${body.status ?? ''}`
}

async function verifyWebhookSignature(auth: IyzicoAuth, headers: JsonObject | undefined, body: JsonObject, format: string): Promise<boolean | undefined> {
  const signature = headerValue(headers, 'X-IYZ-SIGNATURE-V3')
  if (!signature) return undefined
  const expected = await hmacHex(auth.secretKey, webhookMessage(auth.secretKey, body, format))
  return secureEqual(signature.toLowerCase(), expected.toLowerCase())
}

async function webhookEvents(context: any) {
  const props = context.propsValue as { format?: string; eventTypes?: string[]; statuses?: string[]; requireValidSignature?: boolean }
  const auth = getAuth(context.auth)
  const body = objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
  const headers = objectValue(context.payload?.headers)
  const format = props.format || 'auto'
  const signatureVerified = await verifyWebhookSignature(auth, headers, body, format)
  if ((props.requireValidSignature ?? true) && signatureVerified !== true) return []
  const eventType = String(body.iyziEventType ?? body.eventType ?? '')
  const status = String(body.status ?? '')
  if (props.eventTypes?.length && !props.eventTypes.includes(eventType)) return []
  if (props.statuses?.length && !props.statuses.includes(status)) return []
  return [{
    ...body,
    _dedupe_key: `iyzico:${eventType}:${body.paymentId ?? body.iyziPaymentId ?? body.token ?? body.iyziReferenceCode ?? JSON.stringify(body).slice(0, 120)}`,
    _signature_verified: signatureVerified === true,
  }]
}

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive iyzico payment, hosted page, or subscription webhooks and verify X-IYZ-SIGNATURE-V3.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    format: Property.StaticDropdown({
      displayName: 'Webhook Format',
      required: false,
      defaultValue: 'auto',
      options: { options: [
        { label: 'Auto', value: 'auto' },
        { label: 'Direct', value: 'direct' },
        { label: 'Hosted Page', value: 'hpp' },
        { label: 'Subscription', value: 'subscription' },
      ] },
    }),
    eventTypes: Property.Array({ displayName: 'Event Types', required: false }),
    statuses: Property.Array({ displayName: 'Statuses', required: false }),
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
  },
  sampleData: {
    paymentConversationId: 'conversation_123',
    paymentId: '25180158',
    status: 'SUCCESS',
    iyziEventType: 'PAYMENT_API',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return webhookEvents(context)
  },
})

export const iyzico = createPiece({
  displayName: 'iyzico',
  description: 'Turkey payment APIs for hosted checkout, pre-authorization capture, cancellations, refunds, reporting, iyzico Link lifecycle, and signed webhooks.',
  logoUrl: 'https://weavz.io/integrations/iyzico.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'iyzico API Credentials',
    description: 'API Key and Secret Key from the iyzico merchant or sandbox panel.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [
    checkBinAction,
    initializeCheckoutFormAction,
    retrieveCheckoutFormAction,
    capturePreauthPaymentAction,
    cancelPaymentAction,
    refundPaymentAction,
    getPaymentDetailAction,
    createLinkAction,
    createFastLinkAction,
    updateLinkAction,
    getLinkAction,
    listLinksAction,
    updateLinkStatusAction,
    deleteLinkAction,
    listStoredCardsAction,
    deleteStoredCardAction,
    createPaymentWithStoredCardAction,
    createSubmerchantAction,
    updateSubmerchantAction,
    getSubmerchantAction,
    updateSubmerchantItemPriceAction,
    initializeMassPayoutAction,
    authorizeMassPayoutAction,
    cancelMassPayoutAction,
    retrieveMassPayoutAction,
    getMassPayoutItemAction,
    getMassPayoutBalanceAction,
  ],
  triggers: [webhookReceivedTrigger],
})
