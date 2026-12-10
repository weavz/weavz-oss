import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type MidtransAuth = {
  serverKey: string
  irisApiKey?: string
  environment?: 'sandbox' | 'production'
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

function getAuth(auth: unknown): MidtransAuth {
  const props = customAuthProps<MidtransAuth>(auth, 'Midtrans authentication')
  if (!props.serverKey) throw new Error('Midtrans Server Key is required.')
  return props
}

function coreBase(auth: MidtransAuth): string {
  return auth.environment === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'
}

function snapBase(auth: MidtransAuth): string {
  return auth.environment === 'production' ? 'https://app.midtrans.com/snap/v1' : 'https://app.sandbox.midtrans.com/snap/v1'
}

function irisBase(auth: MidtransAuth): string {
  return auth.environment === 'production' ? 'https://app.midtrans.com/iris/api/v1' : 'https://app.sandbox.midtrans.com/iris/api/v1'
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

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function sha512Hex(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(digest))
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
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

function authKey(auth: MidtransAuth, product: 'core' | 'snap' | 'iris'): string {
  if (product === 'iris') {
    if (!auth.irisApiKey) throw new Error('Midtrans Iris API Key is required for Iris payout actions.')
    return auth.irisApiKey
  }
  return auth.serverKey
}

function productBase(auth: MidtransAuth, product: 'core' | 'snap' | 'iris'): string {
  if (product === 'snap') return snapBase(auth)
  if (product === 'iris') return irisBase(auth)
  return coreBase(auth)
}

async function midtransRequest(
  auth: MidtransAuth,
  product: 'core' | 'snap' | 'iris',
  path: string,
  method = 'GET',
  body?: JsonObject,
  query?: JsonObject,
  idempotencyKey?: string,
) {
  const bodyString = body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined
  const headers: Record<string, string> = {
    Authorization: `Basic ${base64Encode(`${authKey(auth, product)}:`)}`,
    Accept: 'application/json',
  }
  if (bodyString) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey
    headers['X-Idempotency-Key'] = idempotencyKey
  }
  const response = await fetch(`${productBase(auth, product)}${appendQuery(path, query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const message = payload?.status_message ?? payload?.message ?? payload?.error_messages?.join?.('; ') ?? payload?.body ?? JSON.stringify(payload)
    throw new Error(`Midtrans API error (${response.status}): ${message}`)
  }
  return payload
}

const idempotencyKeyProp = Property.ShortText({
  displayName: 'Idempotency Key',
  description: 'Optional unique key for safely retrying supported Midtrans mutation requests.',
  required: false,
})

const createSnapTransactionAction = createAction({
  name: 'create_snap_transaction',
  displayName: 'Create Snap Transaction',
  description: 'Create a Midtrans Snap hosted checkout transaction and return the Snap token and redirect URL.',
  requireAuth: true,
  props: {
    transactionDetails: Property.Json({ displayName: 'Transaction Details', description: 'transaction_details object with order_id and gross_amount.', required: true }),
    itemDetails: Property.Json({ displayName: 'Item Details', description: 'Optional item_details array.', required: false }),
    customerDetails: Property.Json({ displayName: 'Customer Details', required: false }),
    enabledPayments: Property.Json({ displayName: 'Enabled Payments', description: 'Optional enabled payment method array.', required: false }),
    creditCard: Property.Json({ displayName: 'Credit Card Options', required: false }),
    callbacks: Property.Json({ displayName: 'Callbacks', required: false }),
    expiry: Property.Json({ displayName: 'Expiry', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'snap', '/transactions', 'POST', cleanObject({
      transaction_details: props.transactionDetails,
      item_details: props.itemDetails,
      customer_details: props.customerDetails,
      enabled_payments: props.enabledPayments,
      credit_card: props.creditCard,
      callbacks: props.callbacks,
      expiry: props.expiry,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const createPaymentLinkAction = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Create a Midtrans Payment Link invoice from a provider-shaped request body.',
  requireAuth: true,
  props: {
    requestBody: Property.Json({ displayName: 'Request Body', description: 'Midtrans payment link request body, including transaction_details, customer_details, item_details, and expiry where applicable.', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', '/v1/payment-links', 'POST', objectValue(props.requestBody) ?? {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const chargeTransactionAction = createAction({
  name: 'charge_transaction',
  displayName: 'Charge Transaction',
  description: 'Create a Midtrans Core API charge for bank transfer, e-wallet, QRIS, convenience store, or tokenized card payments.',
  requireAuth: true,
  props: {
    paymentType: Property.ShortText({ displayName: 'Payment Type', description: 'For example bank_transfer, gopay, qris, cstore, credit_card, shopeepay.', required: true }),
    transactionDetails: Property.Json({ displayName: 'Transaction Details', description: 'transaction_details object with order_id and gross_amount.', required: true }),
    paymentMethodDetails: Property.Json({ displayName: 'Payment Method Details', description: 'Object for the selected payment type, such as credit_card, bank_transfer, gopay, qris, cstore, or shopeepay.', required: false }),
    itemDetails: Property.Json({ displayName: 'Item Details', required: false }),
    customerDetails: Property.Json({ displayName: 'Customer Details', required: false }),
    customExpiry: Property.Json({ displayName: 'Custom Expiry', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', '/v2/charge', 'POST', cleanObject({
      payment_type: props.paymentType,
      transaction_details: props.transactionDetails,
      ...(objectValue(props.paymentMethodDetails) ?? {}),
      item_details: props.itemDetails,
      customer_details: props.customerDetails,
      custom_expiry: props.customExpiry,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const captureTransactionAction = createAction({
  name: 'capture_transaction',
  displayName: 'Capture Transaction',
  description: 'Capture an authorized Midtrans card transaction by transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    grossAmount: Property.Number({ displayName: 'Gross Amount', description: 'Amount to capture in IDR.', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', '/v2/capture', 'POST', cleanObject({
      transaction_id: props.transactionId,
      gross_amount: props.grossAmount,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getTransactionStatusAction = createAction({
  name: 'get_transaction_status',
  displayName: 'Get Transaction Status',
  description: 'Fetch Midtrans transaction status by order ID or transaction ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID or Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/${encodeURIComponent(String(props.orderId))}/status`)
  },
})

const cancelTransactionAction = createAction({
  name: 'cancel_transaction',
  displayName: 'Cancel Transaction',
  description: 'Cancel a pending Midtrans transaction.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID or Transaction ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/${encodeURIComponent(String(props.orderId))}/cancel`, 'POST', {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const expireTransactionAction = createAction({
  name: 'expire_transaction',
  displayName: 'Expire Transaction',
  description: 'Expire a pending Midtrans transaction so it can no longer be paid.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID or Transaction ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/${encodeURIComponent(String(props.orderId))}/expire`, 'POST', {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const refundTransactionAction = createAction({
  name: 'refund_transaction',
  displayName: 'Refund Transaction',
  description: 'Create a standard Midtrans refund for a settled transaction.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID or Transaction ID', required: true }),
    refundKey: Property.ShortText({ displayName: 'Refund Key', description: 'Merchant idempotency key for the refund.', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/${encodeURIComponent(String(props.orderId))}/refund`, 'POST', cleanObject({
      refund_key: props.refundKey,
      amount: props.amount,
      reason: props.reason,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const directRefundTransactionAction = createAction({
  name: 'direct_refund_transaction',
  displayName: 'Direct Refund Transaction',
  description: 'Create an online direct Midtrans refund for payment methods that support immediate refund processing.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID or Transaction ID', required: true }),
    refundKey: Property.ShortText({ displayName: 'Refund Key', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/${encodeURIComponent(String(props.orderId))}/refund/online/direct`, 'POST', cleanObject({
      refund_key: props.refundKey,
      amount: props.amount,
      reason: props.reason,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getBinAction = createAction({
  name: 'get_bin',
  displayName: 'Get BIN',
  description: 'Fetch Midtrans BIN metadata without collecting a full card number.',
  requireAuth: true,
  props: {
    bin: Property.ShortText({ displayName: 'BIN', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v1/bins/${encodeURIComponent(String(props.bin))}`)
  },
})

const createPayAccountAction = createAction({
  name: 'create_pay_account',
  displayName: 'Create Pay Account',
  description: 'Create a Midtrans Pay Account tokenization request, such as a GoPay account binding flow.',
  requireAuth: true,
  props: {
    requestBody: Property.Json({ displayName: 'Request Body', description: 'Midtrans pay account request body.', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', '/v2/pay/account', 'POST', objectValue(props.requestBody) ?? {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getPayAccountAction = createAction({
  name: 'get_pay_account',
  displayName: 'Get Pay Account',
  description: 'Fetch a Midtrans Pay Account by account ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/pay/account/${encodeURIComponent(String(props.accountId))}`)
  },
})

const unbindPayAccountAction = createAction({
  name: 'unbind_pay_account',
  displayName: 'Unbind Pay Account',
  description: 'Unbind a Midtrans Pay Account token such as a linked GoPay account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v2/pay/account/${encodeURIComponent(String(props.accountId))}/unbind`, 'POST', {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const createSubscriptionAction = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a Midtrans recurring subscription using a customer token or supported payment account token.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'IDR' }),
    paymentType: Property.ShortText({ displayName: 'Payment Type', required: true, defaultValue: 'credit_card' }),
    token: Property.ShortText({ displayName: 'Payment Token', required: true }),
    schedule: Property.Json({ displayName: 'Schedule', required: true }),
    customerDetails: Property.Json({ displayName: 'Customer Details', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', '/v1/subscriptions', 'POST', cleanObject({
      name: props.name,
      amount: props.amount,
      currency: props.currency,
      payment_type: props.paymentType,
      token: props.token,
      schedule: props.schedule,
      customer_details: props.customerDetails,
      metadata: props.metadata,
    }), undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

const getSubscriptionAction = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Fetch a Midtrans subscription by subscription ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v1/subscriptions/${encodeURIComponent(String(props.subscriptionId))}`)
  },
})

const updateSubscriptionAction = createAction({
  name: 'update_subscription',
  displayName: 'Update Subscription',
  description: 'Update Midtrans subscription amount, token, schedule, customer details, or metadata.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    requestBody: Property.Json({ displayName: 'Request Body', description: 'Midtrans subscription update body.', required: true }),
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'core', `/v1/subscriptions/${encodeURIComponent(String(props.subscriptionId))}`, 'PATCH', objectValue(props.requestBody) ?? {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
  },
})

function subscriptionLifecycleAction(name: string, displayName: string, description: string, lifecycle: 'enable' | 'disable' | 'cancel') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
      idempotencyKey: idempotencyKeyProp,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return midtransRequest(getAuth(context.auth), 'core', `/v1/subscriptions/${encodeURIComponent(String(props.subscriptionId))}/${lifecycle}`, 'POST', {}, undefined, typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined)
    },
  })
}

const enableSubscriptionAction = subscriptionLifecycleAction('enable_subscription', 'Enable Subscription', 'Enable a disabled Midtrans recurring subscription.', 'enable')
const disableSubscriptionAction = subscriptionLifecycleAction('disable_subscription', 'Disable Subscription', 'Temporarily disable a Midtrans recurring subscription.', 'disable')
const cancelSubscriptionAction = subscriptionLifecycleAction('cancel_subscription', 'Cancel Subscription', 'Cancel a Midtrans recurring subscription.', 'cancel')

const listIrisBanksAction = createAction({
  name: 'list_iris_banks',
  displayName: 'List Iris Banks',
  description: 'List banks supported by Midtrans Iris payouts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return midtransRequest(getAuth(context.auth), 'iris', '/banks')
  },
})

const validateIrisBankAccountAction = createAction({
  name: 'validate_iris_bank_account',
  displayName: 'Validate Iris Bank Account',
  description: 'Validate a destination bank account before creating a Midtrans Iris beneficiary or payout.',
  requireAuth: true,
  props: {
    bank: Property.ShortText({ displayName: 'Bank', required: true }),
    account: Property.ShortText({ displayName: 'Account Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/account_validation', 'GET', undefined, {
      bank: props.bank,
      account: props.account,
    })
  },
})

const createIrisBeneficiaryAction = createAction({
  name: 'create_iris_beneficiary',
  displayName: 'Create Iris Beneficiary',
  description: 'Create a Midtrans Iris payout beneficiary.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    account: Property.ShortText({ displayName: 'Account Number', required: true }),
    bank: Property.ShortText({ displayName: 'Bank', required: true }),
    aliasName: Property.ShortText({ displayName: 'Alias Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/beneficiaries', 'POST', cleanObject({
      name: props.name,
      account: props.account,
      bank: props.bank,
      alias_name: props.aliasName,
      email: props.email,
    }))
  },
})

const updateIrisBeneficiaryAction = createAction({
  name: 'update_iris_beneficiary',
  displayName: 'Update Iris Beneficiary',
  description: 'Update a Midtrans Iris payout beneficiary.',
  requireAuth: true,
  props: {
    aliasName: Property.ShortText({ displayName: 'Alias Name', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    account: Property.ShortText({ displayName: 'Account Number', required: false }),
    bank: Property.ShortText({ displayName: 'Bank', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', `/beneficiaries/${encodeURIComponent(String(props.aliasName))}`, 'PATCH', cleanObject({
      name: props.name,
      account: props.account,
      bank: props.bank,
      email: props.email,
    }))
  },
})

const listIrisBeneficiariesAction = createAction({
  name: 'list_iris_beneficiaries',
  displayName: 'List Iris Beneficiaries',
  description: 'List Midtrans Iris payout beneficiaries.',
  requireAuth: true,
  props: {},
  async run(context) {
    return midtransRequest(getAuth(context.auth), 'iris', '/beneficiaries')
  },
})

const createIrisPayoutsAction = createAction({
  name: 'create_iris_payouts',
  displayName: 'Create Iris Payouts',
  description: 'Create one or more Midtrans Iris payout requests.',
  requireAuth: true,
  props: {
    payouts: Property.Json({ displayName: 'Payouts', description: 'Array of Iris payout objects.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/payouts', 'POST', { payouts: props.payouts })
  },
})

const approveIrisPayoutsAction = createAction({
  name: 'approve_iris_payouts',
  displayName: 'Approve Iris Payouts',
  description: 'Approve one or more pending Midtrans Iris payouts.',
  requireAuth: true,
  props: {
    referenceNumbers: Property.Json({ displayName: 'Reference Numbers', description: 'Array of payout reference numbers to approve.', required: true }),
    otp: Property.ShortText({ displayName: 'OTP', description: 'Iris approval OTP when required for the account.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/payouts/approve', 'POST', cleanObject({
      reference_nos: props.referenceNumbers,
      otp: props.otp,
    }))
  },
})

const rejectIrisPayoutsAction = createAction({
  name: 'reject_iris_payouts',
  displayName: 'Reject Iris Payouts',
  description: 'Reject one or more pending Midtrans Iris payouts.',
  requireAuth: true,
  props: {
    referenceNumbers: Property.Json({ displayName: 'Reference Numbers', description: 'Array of payout reference numbers to reject.', required: true }),
    rejectReason: Property.LongText({ displayName: 'Reject Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/payouts/reject', 'POST', cleanObject({
      reference_nos: props.referenceNumbers,
      reject_reason: props.rejectReason,
    }))
  },
})

const getIrisPayoutAction = createAction({
  name: 'get_iris_payout',
  displayName: 'Get Iris Payout',
  description: 'Fetch Midtrans Iris payout details by reference number.',
  requireAuth: true,
  props: {
    referenceNumber: Property.ShortText({ displayName: 'Reference Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', `/payouts/${encodeURIComponent(String(props.referenceNumber))}`)
  },
})

const getIrisBalanceAction = createAction({
  name: 'get_iris_balance',
  displayName: 'Get Iris Balance',
  description: 'Fetch Midtrans Iris payout account balance.',
  requireAuth: true,
  props: {},
  async run(context) {
    return midtransRequest(getAuth(context.auth), 'iris', '/balance')
  },
})

const listIrisTransactionsAction = createAction({
  name: 'list_iris_transactions',
  displayName: 'List Iris Transactions',
  description: 'List Midtrans Iris transaction history with date and paging filters.',
  requireAuth: true,
  props: {
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return midtransRequest(getAuth(context.auth), 'iris', '/statements', 'GET', undefined, cleanObject({
      from_date: props.fromDate,
      to_date: props.toDate,
      page: props.page,
      per_page: props.perPage,
    }))
  },
})

async function verifyWebhookSignature(auth: MidtransAuth, body: JsonObject): Promise<boolean | undefined> {
  const signature = typeof body.signature_key === 'string' ? body.signature_key : undefined
  if (!signature) return undefined
  const expected = await sha512Hex(`${body.order_id ?? ''}${body.status_code ?? ''}${body.gross_amount ?? ''}${auth.serverKey}`)
  return secureEqual(signature.toLowerCase(), expected.toLowerCase())
}

async function webhookEvents(context: any, defaults?: string[]) {
  const props = context.propsValue as { statuses?: string[]; transactionStatuses?: string[]; requireValidSignature?: boolean }
  const auth = getAuth(context.auth)
  const body = objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
  const signatureVerified = await verifyWebhookSignature(auth, body)
  if ((props.requireValidSignature ?? true) && signatureVerified !== true) return []
  const transactionStatus = String(body.transaction_status ?? '')
  const fraudStatus = String(body.fraud_status ?? '')
  const statuses = props.statuses?.length ? props.statuses : props.transactionStatuses?.length ? props.transactionStatuses : defaults
  if (statuses?.length && !statuses.includes(transactionStatus) && !statuses.includes(fraudStatus)) return []
  return [{
    ...body,
    _dedupe_key: `midtrans:${body.order_id ?? body.transaction_id ?? ''}:${transactionStatus}:${body.status_code ?? ''}`,
    _signature_verified: signatureVerified === true,
  }]
}

const webhookProps = {
  statuses: Property.Array({ displayName: 'Transaction Statuses', description: 'Optional list such as settlement, capture, pending, deny, cancel, expire, refund, partial_refund.', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive Midtrans HTTP notifications and verify the SHA-512 signature_key.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    order_id: 'order-123',
    transaction_status: 'settlement',
    gross_amount: '10000.00',
    status_code: '200',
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

const paymentSucceededTrigger = createTrigger({
  name: 'payment_succeeded',
  displayName: 'Payment Succeeded',
  description: 'Receive Midtrans settlement or captured payment notifications.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    order_id: 'order-123',
    transaction_status: 'settlement',
    gross_amount: '10000.00',
    status_code: '200',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return webhookEvents(context, ['settlement', 'capture'])
  },
})

const refundUpdatedTrigger = createTrigger({
  name: 'refund_updated',
  displayName: 'Refund Updated',
  description: 'Receive Midtrans refund and partial refund notifications.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps,
  sampleData: {
    order_id: 'order-123',
    transaction_status: 'refund',
    gross_amount: '10000.00',
    status_code: '200',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return webhookEvents(context, ['refund', 'partial_refund'])
  },
})

export const midtrans = createPiece({
  displayName: 'Midtrans',
  description: 'Indonesia payments APIs for Snap checkout, Core charges, transaction lifecycle, payment links, subscriptions, account tokens, Iris payouts, and signed webhooks.',
  logoUrl: 'https://weavz.io/integrations/midtrans.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Midtrans API Credentials',
    description: 'Server Key for Snap/Core APIs. Add Iris API Key when using payout/disbursement actions.',
    required: true,
    props: {
      serverKey: PieceAuth.SecretText({ displayName: 'Server Key', required: true }),
      irisApiKey: PieceAuth.SecretText({ displayName: 'Iris API Key', description: 'Optional separate key from the Midtrans Iris dashboard for payouts.', required: false }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [
    createSnapTransactionAction,
    createPaymentLinkAction,
    chargeTransactionAction,
    captureTransactionAction,
    getTransactionStatusAction,
    cancelTransactionAction,
    expireTransactionAction,
    refundTransactionAction,
    directRefundTransactionAction,
    getBinAction,
    createPayAccountAction,
    getPayAccountAction,
    unbindPayAccountAction,
    createSubscriptionAction,
    getSubscriptionAction,
    updateSubscriptionAction,
    enableSubscriptionAction,
    disableSubscriptionAction,
    cancelSubscriptionAction,
    listIrisBanksAction,
    validateIrisBankAccountAction,
    createIrisBeneficiaryAction,
    updateIrisBeneficiaryAction,
    listIrisBeneficiariesAction,
    createIrisPayoutsAction,
    approveIrisPayoutsAction,
    rejectIrisPayoutsAction,
    getIrisPayoutAction,
    getIrisBalanceAction,
    listIrisTransactionsAction,
  ],
  triggers: [webhookReceivedTrigger, paymentSucceededTrigger, refundUpdatedTrigger],
})
