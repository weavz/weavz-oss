import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE_URL = 'https://api.8am.com'
const AUTH_API_BASE_URL = 'https://secure.lawpay.com/api/v1'

type LawPayAuth = {
  access_token?: string
  accessToken?: string
  gatewaySecretKey?: string
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

function authProps(auth: unknown): LawPayAuth {
  if (auth && typeof auth === 'object' && 'props' in auth) return ((auth as { props?: LawPayAuth }).props ?? {}) as LawPayAuth
  return (auth ?? {}) as LawPayAuth
}

function compact(body: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function normalizePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('LawPay API path must be a relative path starting with /')
  }
  return trimmed
}

function oauthToken(auth: unknown) {
  const value = authProps(auth)
  return value?.access_token ?? value?.accessToken
}

function gatewaySecret(auth: unknown) {
  return authProps(auth).gatewaySecretKey
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function lawpayBearerRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>, baseUrl = API_BASE_URL) {
  const token = oauthToken(auth)
  if (!token) throw new Error('This LawPay action requires OAuth bearer access. Connect with OAuth2 or provide an OAuth access token.')
  const response = await fetch(`${baseUrl}${normalizePath(path)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`LawPay API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

async function lawpayGatewayRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>) {
  const secretKey = gatewaySecret(auth)
  if (!secretKey) {
    throw new Error('This LawPay gateway action requires a test or live gateway secret key. Use the Gateway Secret Key auth option or call Get Gateway Credentials from an OAuth connection.')
  }
  const response = await fetch(`${API_BASE_URL}${normalizePath(path)}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${secretKey}:`)}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`LawPay gateway error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function queryString(values: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

const lawpayOAuth = PieceAuth.OAuth2({
  displayName: 'LawPay OAuth2',
  description: 'Connect LawPay with the official 8am OAuth2 authorization-code flow. Gateway charge actions still require gateway credentials returned by LawPay.',
  required: true,
  authUrl: 'https://secure.lawpay.com/oauth/authorize',
  tokenUrl: 'https://api.8am.com/oauth/token',
  scope: ['payments'],
})

const lawpayGatewayAuth = PieceAuth.CustomAuth({
  displayName: 'LawPay Gateway Secret Key',
  description: 'Use LawPay merchant gateway credentials. Provide an OAuth access token for Contact, Invoice, and credential-discovery actions, and a gateway secret key for charge/refund/void actions.',
  required: true,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'OAuth Access Token',
      description: 'Optional bearer token from the official LawPay OAuth flow for Contact, Invoice, and gateway credential discovery.',
      required: false,
    }),
    gatewaySecretKey: PieceAuth.SecretText({
      displayName: 'Gateway Secret Key',
      description: 'Test or live gateway secret key from LawPay gateway credentials.',
      required: false,
    }),
  },
})

const getGatewayCredentialsAction = createAction({
  name: 'get_gateway_credentials',
  displayName: 'Get Gateway Credentials',
  description: 'Fetch the LawPay gateway accounts and keys available to the authorized merchant.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lawpayBearerRequest(context.auth, '/gateway-credentials')
  },
})

const getCurrentMerchantAction = createAction({
  name: 'get_current_merchant',
  displayName: 'Get Current Merchant',
  description: 'Retrieve the current LawPay merchant record.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lawpayBearerRequest(context.auth, '/v1/merchant', 'GET', undefined, AUTH_API_BASE_URL)
  },
})

const updateMerchantAction = createAction({
  name: 'update_merchant',
  displayName: 'Update Merchant',
  description: 'Patch the current LawPay merchant record.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Merchant Patch Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, '/v1/merchant', 'PATCH', body, AUTH_API_BASE_URL)
  },
})

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search LawPay contacts.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { query?: string; page?: number; pageSize?: number }
    return lawpayBearerRequest(context.auth, `/contacts${queryString({ q: props.query, page: props.page, page_size: props.pageSize })}`)
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a LawPay contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: string }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a LawPay contact.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Contact Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, '/contacts', 'POST', body)
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Patch a LawPay contact.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Contact Patch Body', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`, 'PATCH', body)
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a LawPay contact.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: string }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`, 'DELETE')
  },
})

const createPaymentMethodAction = createAction({
  name: 'create_payment_method',
  displayName: 'Create Payment Method',
  description: 'Create a payment method for a LawPay contact.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Payment Method Body', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}/payment-methods`, 'POST', body)
  },
})

const deletePaymentMethodAction = createAction({
  name: 'delete_payment_method',
  displayName: 'Delete Payment Method',
  description: 'Delete a stored LawPay contact payment method.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: true }),
  },
  async run(context) {
    const { contactId, paymentMethodId } = context.propsValue as unknown as { contactId: string; paymentMethodId: string }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}/payment-methods/${encodeURIComponent(paymentMethodId)}`, 'DELETE')
  },
})

const makeContactPaymentAction = createAction({
  name: 'make_contact_payment',
  displayName: 'Make Contact Payment',
  description: 'Create a LawPay payment for a contact using the Payment Portal API.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Payment Body', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}/make-payment`, 'POST', body)
  },
})

const getBankAccountsAction = createAction({
  name: 'get_bank_accounts',
  displayName: 'Get Bank Accounts',
  description: 'List LawPay bank accounts for payment portal operations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lawpayBearerRequest(context.auth, '/bank-accounts')
  },
})

const searchInvoicesAction = createAction({
  name: 'search_invoices',
  displayName: 'Search Invoices',
  description: 'Search LawPay invoices.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query?: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/invoices${queryString(query ?? {})}`)
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a LawPay invoice.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Invoice Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, '/invoices', 'POST', body)
  },
})

const updateInvoiceAction = createAction({
  name: 'update_invoice',
  displayName: 'Update Invoice',
  description: 'Patch a LawPay invoice.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    body: Property.Json({ displayName: 'Invoice Patch Body', required: true }),
  },
  async run(context) {
    const { invoiceId, body } = context.propsValue as unknown as { invoiceId: string; body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/invoices/${encodeURIComponent(invoiceId)}`, 'PATCH', body)
  },
})

const deleteInvoiceAction = createAction({
  name: 'delete_invoice',
  displayName: 'Delete Invoice',
  description: 'Delete a LawPay invoice.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const { invoiceId } = context.propsValue as unknown as { invoiceId: string }
    return lawpayBearerRequest(context.auth, `/invoices/${encodeURIComponent(invoiceId)}`, 'DELETE')
  },
})

const sendInvoiceMessageAction = createAction({
  name: 'send_invoice_message',
  displayName: 'Send Invoice Message',
  description: 'Send a LawPay invoice email message.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    body: Property.Json({ displayName: 'Message Body', required: true }),
  },
  async run(context) {
    const { invoiceId, body } = context.propsValue as unknown as { invoiceId: string; body: Record<string, unknown> }
    return lawpayBearerRequest(context.auth, `/invoices/${encodeURIComponent(invoiceId)}/messages`, 'POST', body)
  },
})

const createChargeAction = createAction({
  name: 'create_charge',
  displayName: 'Create Charge',
  description: 'Authorize or charge a LawPay card, bank account, payment method, or token.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Bank Account ID', required: true }),
    amount: Property.Number({ displayName: 'Amount In Smallest Currency Unit', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'USD' }),
    paymentMethodId: Property.ShortText({ displayName: 'Payment Method ID', required: false }),
    tokenId: Property.ShortText({ displayName: 'Token ID', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Charge Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      accountId: string
      amount: number
      currency: string
      paymentMethodId?: string
      tokenId?: string
      reference?: string
      extraFields?: Record<string, unknown>
    }
    return lawpayGatewayRequest(context.auth, '/v1/charges', 'POST', compact({
      amount: props.amount,
      currency: props.currency,
      bank_account_id: props.accountId,
      payment_method_id: props.paymentMethodId,
      token_id: props.tokenId,
      reference: props.reference,
      ...(props.extraFields ?? {}),
    }))
  },
})

const captureChargeAction = createAction({
  name: 'capture_charge',
  displayName: 'Capture Charge',
  description: 'Capture an authorized LawPay charge.',
  requireAuth: true,
  props: {
    chargeId: Property.ShortText({ displayName: 'Charge ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
  },
  async run(context) {
    const { chargeId, amount } = context.propsValue as unknown as { chargeId: string; amount?: number }
    return lawpayGatewayRequest(context.auth, `/v1/charges/${encodeURIComponent(chargeId)}/capture`, 'POST', amount ? { amount } : undefined)
  },
})

const refundChargeAction = createAction({
  name: 'refund_charge',
  displayName: 'Refund Charge',
  description: 'Refund a LawPay charge.',
  requireAuth: true,
  props: {
    chargeId: Property.ShortText({ displayName: 'Charge ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: false }),
  },
  async run(context) {
    const { chargeId, amount, reference } = context.propsValue as unknown as { chargeId: string; amount?: number; reference?: string }
    return lawpayGatewayRequest(context.auth, `/v1/charges/${encodeURIComponent(chargeId)}/refund`, 'POST', compact({ amount, reference }))
  },
})

const voidTransactionAction = createAction({
  name: 'void_transaction',
  displayName: 'Void Transaction',
  description: 'Void an unsettled LawPay transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return lawpayGatewayRequest(context.auth, `/v1/transactions/${encodeURIComponent(transactionId)}/void`, 'POST')
  },
})

const createCreditAction = createAction({
  name: 'create_credit',
  displayName: 'Create Credit',
  description: 'Create a LawPay outbound credit.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Credit Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return lawpayGatewayRequest(context.auth, '/v1/credits', 'POST', body)
  },
})

const searchTransactionsAction = createAction({
  name: 'search_transactions',
  displayName: 'Search Transactions',
  description: 'Search LawPay gateway transactions.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query?: Record<string, unknown> }
    return lawpayGatewayRequest(context.auth, `/v1/transactions${queryString(query ?? {})}`)
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get a LawPay transaction by ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return lawpayGatewayRequest(context.auth, `/v1/transactions/${encodeURIComponent(transactionId)}`)
  },
})

const createRecurringChargeAction = createAction({
  name: 'create_recurring_charge',
  displayName: 'Create Recurring Charge',
  description: 'Create a LawPay recurring charge.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Recurring Charge Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return lawpayGatewayRequest(context.auth, '/v1/recurring/charges', 'POST', body)
  },
})

const updateRecurringChargeAction = createAction({
  name: 'update_recurring_charge',
  displayName: 'Update Recurring Charge',
  description: 'Patch a LawPay recurring charge.',
  requireAuth: true,
  props: {
    recurringChargeId: Property.ShortText({ displayName: 'Recurring Charge ID', required: true }),
    body: Property.Json({ displayName: 'Recurring Charge Patch Body', required: true }),
  },
  async run(context) {
    const { recurringChargeId, body } = context.propsValue as unknown as { recurringChargeId: string; body: Record<string, unknown> }
    return lawpayGatewayRequest(context.auth, `/v1/recurring/charges/${encodeURIComponent(recurringChargeId)}`, 'PATCH', body)
  },
})

const cancelRecurringChargeAction = createAction({
  name: 'cancel_recurring_charge',
  displayName: 'Cancel Recurring Charge',
  description: 'Cancel a LawPay recurring charge.',
  requireAuth: true,
  props: {
    recurringChargeId: Property.ShortText({ displayName: 'Recurring Charge ID', required: true }),
  },
  async run(context) {
    const { recurringChargeId } = context.propsValue as unknown as { recurringChargeId: string }
    return lawpayGatewayRequest(context.auth, `/v1/recurring/charges/${encodeURIComponent(recurringChargeId)}/cancel`, 'POST')
  },
})

const deleteRecurringChargeAction = createAction({
  name: 'delete_recurring_charge',
  displayName: 'Delete Recurring Charge',
  description: 'Delete a LawPay recurring charge.',
  requireAuth: true,
  props: {
    recurringChargeId: Property.ShortText({ displayName: 'Recurring Charge ID', required: true }),
  },
  async run(context) {
    const { recurringChargeId } = context.propsValue as unknown as { recurringChargeId: string }
    return lawpayGatewayRequest(context.auth, `/v1/recurring/charges/${encodeURIComponent(recurringChargeId)}`, 'DELETE')
  },
})

const payRecurringOccurrenceAction = createAction({
  name: 'pay_recurring_occurrence',
  displayName: 'Pay Recurring Occurrence',
  description: 'Pay a LawPay recurring charge occurrence.',
  requireAuth: true,
  props: {
    recurringChargeId: Property.ShortText({ displayName: 'Recurring Charge ID', required: true }),
    occurrenceId: Property.ShortText({ displayName: 'Occurrence ID', required: true }),
    body: Property.Json({ displayName: 'Payment Body', required: false }),
  },
  async run(context) {
    const { recurringChargeId, occurrenceId, body } = context.propsValue as unknown as { recurringChargeId: string; occurrenceId: string; body?: Record<string, unknown> }
    return lawpayGatewayRequest(context.auth, `/v1/recurring/charges/${encodeURIComponent(recurringChargeId)}/occurrences/${encodeURIComponent(occurrenceId)}/pay`, 'POST', body)
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive LawPay event notification payloads from webhooks configured in the LawPay/8am web application.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    setupNote: Property.MarkDown({
      value: 'Configure the webhook URL in LawPay/8am developer settings. LawPay event webhooks are configured in the web application rather than through a public webhook-management API.',
    }),
  },
  sampleData: {
    type: 'transaction.authorized',
    data: { id: 'txn_123', status: 'AUTHORIZED' },
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { eventType?: string }
    const body = context.payload.body as Record<string, unknown>
    if (props.eventType && body?.type !== props.eventType) return []
    return [body]
  },
})

export const lawpay = createPiece({
  displayName: 'LawPay',
  description: 'Accept legal payments, manage contacts, payment methods, invoices, refunds, voids, and LawPay event callbacks.',
  logoUrl: 'https://weavz.io/integrations/lawpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: [lawpayOAuth, lawpayGatewayAuth],
  actions: [
    getGatewayCredentialsAction,
    getCurrentMerchantAction,
    updateMerchantAction,
    searchContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    createPaymentMethodAction,
    deletePaymentMethodAction,
    makeContactPaymentAction,
    getBankAccountsAction,
    searchInvoicesAction,
    createInvoiceAction,
    updateInvoiceAction,
    deleteInvoiceAction,
    sendInvoiceMessageAction,
    createChargeAction,
    captureChargeAction,
    refundChargeAction,
    voidTransactionAction,
    createCreditAction,
    searchTransactionsAction,
    getTransactionAction,
    createRecurringChargeAction,
    updateRecurringChargeAction,
    cancelRecurringChargeAction,
    deleteRecurringChargeAction,
    payRecurringOccurrenceAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
