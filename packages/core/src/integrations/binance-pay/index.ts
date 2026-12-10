import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type BinancePayAuth = {
  certificateSn: string
  secretKey: string
}

const BASE_URL = 'https://bpay.binanceapi.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
    throw new Error(`${label} must be a JSON array.`)
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function randomNonce(length = 32): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() !== target) continue
    if (Array.isArray(value)) return value.map(String).join(', ')
    if (value !== undefined && value !== null) return String(value)
  }
  return undefined
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, '')
  if (typeof atob !== 'function') {
    throw new Error('Base64 decoding is not available in this runtime.')
  }
  const binary = atob(normalized)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function pemToBytes(pem: string): Uint8Array {
  const base64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '')
  return base64ToBytes(base64)
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
}

async function verifyRsaSha256(publicKeyPem: string, signatureBase64: string, payload: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'spki',
    pemToBytes(publicKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  return crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, base64ToBytes(signatureBase64), encoder.encode(payload))
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function binancePayRequest(auth: BinancePayAuth, path: string, body: JsonObject = {}): Promise<unknown> {
  const bodyString = JSON.stringify(body)
  const timestamp = String(Date.now())
  const nonce = randomNonce()
  const signature = await hmacSha512Hex(auth.secretKey, `${timestamp}\n${nonce}\n${bodyString}\n`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'BinancePay-Timestamp': timestamp,
      'BinancePay-Nonce': nonce,
      'BinancePay-Certificate-SN': auth.certificateSn,
      'BinancePay-Signature': signature,
    },
    body: bodyString,
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Binance Pay API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Binance Pay merchant order with hosted checkout links.',
  requireAuth: true,
  props: {
    merchantTradeNo: Property.ShortText({ displayName: 'Merchant Trade No', required: true }),
    terminalType: Property.StaticDropdown({
      displayName: 'Terminal Type',
      required: true,
      defaultValue: 'WEB',
      options: {
        options: [
          { label: 'Web', value: 'WEB' },
          { label: 'App', value: 'APP' },
          { label: 'WAP', value: 'WAP' },
          { label: 'Mini Program', value: 'MINI_PROGRAM' },
          { label: 'Other', value: 'OTHERS' },
        ],
      },
    }),
    orderAmount: Property.ShortText({ displayName: 'Order Amount', description: 'Crypto order amount. Provide with orderCurrency, or use fiatAmount and fiatCurrency.', required: false }),
    orderCurrency: Property.ShortText({ displayName: 'Order Currency', required: false }),
    fiatAmount: Property.ShortText({ displayName: 'Fiat Amount', required: false }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: false }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    goodsName: Property.ShortText({ displayName: 'Goods Name', required: false }),
    goodsCategory: Property.ShortText({ displayName: 'Goods Category', required: false }),
    returnUrl: Property.ShortText({ displayName: 'Return URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    orderExpireTime: Property.Number({ displayName: 'Order Expire Time', description: 'Epoch milliseconds.', required: false }),
    supportPayCurrency: Property.ShortText({ displayName: 'Support Pay Currency', description: 'Optional comma-separated supported payment currencies.', required: false }),
    passThroughInfo: Property.ShortText({ displayName: 'Pass Through Info', required: false }),
    goodsDetails: Property.Json({ displayName: 'Goods Details', description: 'Optional Binance Pay goodsDetails object.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Order Fields', description: 'Optional current Binance Pay order fields not modeled above.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      merchantTradeNo: string
      terminalType: string
      orderAmount?: string
      orderCurrency?: string
      fiatAmount?: string
      fiatCurrency?: string
      description?: string
      goodsName?: string
      goodsCategory?: string
      returnUrl?: string
      cancelUrl?: string
      webhookUrl?: string
      orderExpireTime?: number
      supportPayCurrency?: string
      passThroughInfo?: string
      goodsDetails?: unknown
      additionalBody?: unknown
    }
    if ((!props.orderAmount || !props.orderCurrency) && (!props.fiatAmount || !props.fiatCurrency)) {
      throw new Error('Provide either orderAmount plus orderCurrency, or fiatAmount plus fiatCurrency.')
    }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    const body = cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Order Fields') ?? {}),
      env: { terminalType: props.terminalType },
      merchantTradeNo: props.merchantTradeNo,
      orderAmount: props.orderAmount,
      currency: props.orderCurrency,
      fiatAmount: props.fiatAmount,
      fiatCurrency: props.fiatCurrency,
      description: props.description,
      goodsDetails: jsonObject(props.goodsDetails, 'Goods Details') ?? cleanObject({
        goodsName: props.goodsName,
        goodsCategory: props.goodsCategory,
      }),
      returnUrl: props.returnUrl,
      cancelUrl: props.cancelUrl,
      webhookUrl: props.webhookUrl,
      orderExpireTime: props.orderExpireTime,
      supportPayCurrency: props.supportPayCurrency,
      passThroughInfo: props.passThroughInfo,
    })
    return binancePayRequest(auth, '/binancepay/openapi/v3/order', body)
  },
})

const queryOrderAction = createAction({
  name: 'query_order',
  displayName: 'Query Order',
  description: 'Query a Binance Pay merchant order by merchant trade number or prepay ID.',
  requireAuth: true,
  props: {
    merchantTradeNo: Property.ShortText({ displayName: 'Merchant Trade No', required: false }),
    prepayId: Property.ShortText({ displayName: 'Prepay ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { merchantTradeNo?: string; prepayId?: string }
    if (!props.merchantTradeNo && !props.prepayId) {
      throw new Error('Provide merchantTradeNo or prepayId.')
    }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/order/query', cleanObject({
      merchantTradeNo: props.merchantTradeNo,
      prepayId: props.prepayId,
    }))
  },
})

const closeOrderAction = createAction({
  name: 'close_order',
  displayName: 'Close Order',
  description: 'Close a Binance Pay order before payment activity is triggered.',
  requireAuth: true,
  props: {
    merchantTradeNo: Property.ShortText({ displayName: 'Merchant Trade No', required: false }),
    prepayId: Property.ShortText({ displayName: 'Prepay ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { merchantTradeNo?: string; prepayId?: string }
    if (!props.merchantTradeNo && !props.prepayId) {
      throw new Error('Provide merchantTradeNo or prepayId.')
    }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/order/close', cleanObject({
      merchantTradeNo: props.merchantTradeNo,
      prepayId: props.prepayId,
    }))
  },
})

const refundOrderAction = createAction({
  name: 'refund_order',
  displayName: 'Refund Order',
  description: 'Refund a successful Binance Pay order. Multiple partial refunds are supported by Binance Pay up to the order amount.',
  requireAuth: true,
  props: {
    refundRequestId: Property.ShortText({ displayName: 'Refund Request ID', description: 'Merchant-generated idempotent refund request ID.', required: true }),
    prepayId: Property.ShortText({ displayName: 'Prepay ID', required: true }),
    refundAmount: Property.ShortText({ displayName: 'Refund Amount', required: true }),
    refundReason: Property.ShortText({ displayName: 'Refund Reason', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      refundRequestId: string
      prepayId: string
      refundAmount: string
      refundReason?: string
      webhookUrl?: string
    }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/order/refund', cleanObject({
      refundRequestId: props.refundRequestId,
      prepayId: props.prepayId,
      refundAmount: props.refundAmount,
      refundReason: props.refundReason,
      webhookUrl: props.webhookUrl,
    }))
  },
})

const queryRefundAction = createAction({
  name: 'query_refund',
  displayName: 'Query Refund',
  description: 'Query a Binance Pay refund by refund request ID.',
  requireAuth: true,
  props: {
    refundRequestId: Property.ShortText({ displayName: 'Refund Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { refundRequestId: string }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/order/refund/query', {
      refundRequestId: props.refundRequestId,
    })
  },
})

const transferFundAction = createAction({
  name: 'transfer_fund',
  displayName: 'Transfer Fund',
  description: 'Transfer funds between Binance merchant wallets.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'Merchant-generated unique transfer request ID.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    transferType: Property.StaticDropdown({
      displayName: 'Transfer Type',
      required: true,
      defaultValue: 'TO_PAY',
      options: {
        options: [
          { label: 'To Funding Wallet', value: 'TO_PAY' },
          { label: 'To Spot Wallet', value: 'TO_MAIN' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { requestId: string; currency: string; amount: string; transferType: string }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/wallet/transfer', {
      requestId: props.requestId,
      currency: props.currency,
      amount: props.amount,
      transferType: props.transferType,
    })
  },
})

const queryTransferAction = createAction({
  name: 'query_transfer',
  displayName: 'Query Transfer',
  description: 'Query a Binance Pay wallet transfer by transfer request ID.',
  requireAuth: true,
  props: {
    tranId: Property.ShortText({ displayName: 'Transfer Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { tranId: string }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/wallet/transfer/query', {
      tranId: props.tranId,
    })
  },
})

const queryWalletBalanceAction = createAction({
  name: 'query_wallet_balance',
  displayName: 'Query Wallet Balance',
  description: 'Query one or more Binance Pay wallet balances.',
  requireAuth: true,
  props: {
    wallet: Property.StaticDropdown({
      displayName: 'Wallet',
      required: true,
      defaultValue: 'FUNDING_WALLET',
      options: {
        options: [
          { label: 'Funding Wallet', value: 'FUNDING_WALLET' },
          { label: 'Spot Wallet', value: 'SPOT_WALLET' },
        ],
      },
    }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Optional uppercase asset code. Omit to return all assets with the V2 endpoint.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { wallet: string; currency?: string }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/v2/balance', cleanObject({
      wallet: props.wallet,
      currency: props.currency,
    }))
  },
})

const batchPayoutAction = createAction({
  name: 'batch_payout',
  displayName: 'Batch Payout',
  description: 'Create a Binance Pay batch payout to Binance IDs, emails, or authorized open IDs.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'Merchant-generated unique payout request ID.', required: true }),
    batchName: Property.ShortText({ displayName: 'Batch Name', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    totalAmount: Property.ShortText({ displayName: 'Total Amount', required: true }),
    totalNumber: Property.Number({ displayName: 'Total Number', required: true }),
    transferDetailList: Property.Json({ displayName: 'Transfer Detail List', description: 'Binance Pay transferDetailList array.', required: true }),
    bizScene: Property.StaticDropdown({
      displayName: 'Business Scene',
      required: false,
      defaultValue: 'DIRECT_TRANSFER',
      options: {
        options: [
          { label: 'Direct Transfer', value: 'DIRECT_TRANSFER' },
          { label: 'Crypto Rewards', value: 'CRYPTO_REWARDS' },
          { label: 'Settlement', value: 'SETTLEMENT' },
          { label: 'Reimbursement', value: 'REIMBURSEMENT' },
          { label: 'Merchant Payment', value: 'MERCHANT_PAYMENT' },
          { label: 'Others', value: 'OTHERS' },
        ],
      },
    }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      requestId: string
      batchName: string
      currency: string
      totalAmount: string
      totalNumber: number
      transferDetailList: unknown
      bizScene?: string
      webhookUrl?: string
    }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/payout/transfer', cleanObject({
      requestId: props.requestId,
      batchName: props.batchName,
      currency: props.currency,
      totalAmount: props.totalAmount,
      totalNumber: Math.floor(Number(props.totalNumber)),
      transferDetailList: jsonArray(props.transferDetailList, 'Transfer Detail List'),
      bizScene: props.bizScene,
      webhookUrl: props.webhookUrl,
    }))
  },
})

const queryPayoutAction = createAction({
  name: 'query_payout',
  displayName: 'Query Payout',
  description: 'Query a Binance Pay batch payout by payout request ID.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    detailStatus: Property.Json({ displayName: 'Detail Status', description: 'Optional list such as ["ALL"], ["PROCESSING"], ["SUCCESS"], or ["FAIL"].', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { requestId: string; detailStatus?: unknown }
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/payout/query', cleanObject({
      requestId: props.requestId,
      detailStatus: jsonArray(props.detailStatus, 'Detail Status'),
    }))
  },
})

const queryCertificatesAction = createAction({
  name: 'query_certificates',
  displayName: 'Query Certificates',
  description: 'Query Binance Pay platform certificates used to verify webhook signatures.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = customAuthProps<BinancePayAuth>(context.auth, 'Binance Pay authentication')
    return binancePayRequest(auth, '/binancepay/openapi/certificates', {})
  },
})

const paymentNotificationReceivedTrigger = createTrigger({
  name: 'payment_notification_received',
  displayName: 'Payment Notification Received',
  description: 'Receive Binance Pay payment notifications and verify the RSA-SHA256 signature with a Binance Pay certificate.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    certPublic: Property.LongText({ displayName: 'Certificate Public Key', description: 'PEM public key from the Query Certificates API response.', required: true }),
    certificateSn: Property.ShortText({ displayName: 'Expected Certificate SN', description: 'Optional BinancePay-Certificate-SN header value to require.', required: false }),
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
  },
  sampleData: {
    bizType: 'PAY',
    bizId: '123456789',
    bizStatus: 'PAY_SUCCESS',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { certPublic: string; certificateSn?: string; requireValidSignature?: boolean }
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const timestamp = headerValue(headers, 'BinancePay-Timestamp') ?? ''
    const nonce = headerValue(headers, 'BinancePay-Nonce') ?? ''
    const signature = headerValue(headers, 'BinancePay-Signature') ?? ''
    const certificateSn = headerValue(headers, 'BinancePay-Certificate-SN') ?? ''
    if (props.certificateSn?.trim() && certificateSn !== props.certificateSn.trim()) {
      throw new Error('Unexpected Binance Pay certificate serial number.')
    }
    const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(context.payload.body ?? {})
    const signatureVerified = await verifyRsaSha256(props.certPublic, signature, `${timestamp}\n${nonce}\n${rawBody}\n`)
    if ((props.requireValidSignature ?? true) && !signatureVerified) {
      throw new Error('Invalid Binance Pay webhook signature.')
    }
    return [{
      ...(context.payload.body as JsonObject | undefined ?? {}),
      signatureVerified,
      certificateSn,
    }]
  },
})

export const binancePay = createPiece({
  displayName: 'Binance Pay',
  description: 'Binance Pay merchant APIs for orders, refunds, wallet transfers, balances, payouts, certificates, and payment notifications.',
  logoUrl: 'https://weavz.io/integrations/binance-pay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Binance Pay merchant API certificate serial number and secret key.',
    required: true,
    props: {
      certificateSn: Property.ShortText({ displayName: 'Certificate SN', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [
    createOrderAction,
    queryOrderAction,
    closeOrderAction,
    refundOrderAction,
    queryRefundAction,
    transferFundAction,
    queryTransferAction,
    queryWalletBalanceAction,
    batchPayoutAction,
    queryPayoutAction,
    queryCertificatesAction,
  ],
  triggers: [paymentNotificationReceivedTrigger],
})
