import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type AuthorizeNetAuth = {
  apiLoginId: string
  transactionKey: string
  environment?: 'production' | 'sandbox'
}

function baseUrl(environment?: string) {
  return environment === 'production'
    ? 'https://api2.authorize.net/xml/v1/request.api'
    : 'https://apitest.authorize.net/xml/v1/request.api'
}

function getAuth(auth: unknown): AuthorizeNetAuth {
  const props = customAuthProps<AuthorizeNetAuth>(auth, 'Authorize.net authentication')
  if (!props.apiLoginId || !props.transactionKey) throw new Error('Authorize.net API Login ID and Transaction Key are required.')
  return props
}

async function authorizeNetRequest(auth: AuthorizeNetAuth, requestName: string, payload: Record<string, unknown>) {
  const response = await fetch(baseUrl(auth.environment), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      [requestName]: {
        merchantAuthentication: {
          name: auth.apiLoginId,
          transactionKey: auth.transactionKey,
        },
        ...payload,
      },
    }),
  })
  const text = await response.text()
  const normalized = text.replace(/^\uFEFF/, '')
  const data = normalized ? JSON.parse(normalized) : {}
  if (!response.ok) throw new Error(`Authorize.net API error (${response.status}): ${normalized}`)
  return data
}

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create an Authorize.net payment transaction using opaque payment data or a customer payment profile.',
  requireAuth: true,
  props: {
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'authCaptureTransaction',
      options: { options: [
        { label: 'Authorize and Capture', value: 'authCaptureTransaction' },
        { label: 'Authorize Only', value: 'authOnlyTransaction' },
      ] },
    }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Decimal amount, for example 10.00.', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'Authorize.net payment object, for example opaqueData.', required: false }),
    profile: Property.Json({ displayName: 'Customer Profile Payment', description: 'Optional profile object with customerProfileId/paymentProfile.', required: false }),
    order: Property.Json({ displayName: 'Order', required: false }),
    customer: Property.Json({ displayName: 'Customer', required: false }),
    billTo: Property.Json({ displayName: 'Bill To', required: false }),
    lineItems: Property.Json({ displayName: 'Line Items', required: false }),
    refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const { refId, transactionType, ...rest } = context.propsValue as Record<string, unknown>
    return authorizeNetRequest(getAuth(context.auth), 'createTransactionRequest', {
      refId,
      transactionRequest: {
        transactionType,
        amount: rest.amount,
        payment: rest.payment,
        profile: rest.profile,
        order: rest.order,
        customer: rest.customer,
        billTo: rest.billTo,
        lineItems: rest.lineItems,
      },
    })
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get Authorize.net transaction details by transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const { transactionId, refId } = context.propsValue as { transactionId: string; refId?: string }
    return authorizeNetRequest(getAuth(context.auth), 'getTransactionDetailsRequest', { refId, transId: transactionId })
  },
})

const refundTransactionAction = createAction({
  name: 'refund_transaction',
  displayName: 'Refund Transaction',
  description: 'Refund a settled Authorize.net transaction. Requires card last four and expiration date per API rules.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Original Transaction ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    cardLastFour: Property.ShortText({ displayName: 'Card Last Four', required: true }),
    expirationDate: Property.ShortText({ displayName: 'Expiration Date', description: 'Use XXXX for opaque refund profile flows when allowed.', required: false, defaultValue: 'XXXX' }),
    refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const { transactionId, amount, cardLastFour, expirationDate, refId } = context.propsValue as Record<string, string>
    return authorizeNetRequest(getAuth(context.auth), 'createTransactionRequest', {
      refId,
      transactionRequest: {
        transactionType: 'refundTransaction',
        amount,
        refTransId: transactionId,
        payment: { creditCard: { cardNumber: cardLastFour, expirationDate: expirationDate || 'XXXX' } },
      },
    })
  },
})

const voidTransactionAction = createAction({
  name: 'void_transaction',
  displayName: 'Void Transaction',
  description: 'Void an unsettled Authorize.net transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const { transactionId, refId } = context.propsValue as { transactionId: string; refId?: string }
    return authorizeNetRequest(getAuth(context.auth), 'createTransactionRequest', {
      refId,
      transactionRequest: { transactionType: 'voidTransaction', refTransId: transactionId },
    })
  },
})

const createCustomerProfileAction = createAction({
  name: 'create_customer_profile',
  displayName: 'Create Customer Profile',
  description: 'Create an Authorize.net customer profile with optional payment and shipping profiles.',
  requireAuth: true,
  props: {
    merchantCustomerId: Property.ShortText({ displayName: 'Merchant Customer ID', required: false }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    paymentProfiles: Property.Json({ displayName: 'Payment Profiles', required: false }),
    shipToList: Property.Json({ displayName: 'Ship To List', required: false }),
    validationMode: Property.StaticDropdown({
      displayName: 'Validation Mode',
      required: false,
      defaultValue: 'none',
      options: { options: [{ label: 'None', value: 'none' }, { label: 'Test Mode', value: 'testMode' }, { label: 'Live Mode', value: 'liveMode' }] },
    }),
    refId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return authorizeNetRequest(getAuth(context.auth), 'createCustomerProfileRequest', {
      refId: props.refId,
      profile: {
        merchantCustomerId: props.merchantCustomerId,
        description: props.description,
        email: props.email,
        paymentProfiles: props.paymentProfiles,
        shipToList: props.shipToList,
      },
      validationMode: props.validationMode || 'none',
    })
  },
})

export const authorizeNet = createPiece({
  displayName: 'Authorize.net',
  description: 'Authorize.net payment transactions, customer profiles, voids, and refunds.',
  logoUrl: 'https://weavz.io/integrations/authorize-net.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authorize.net API Credentials',
    description: 'API Login ID and Transaction Key from Authorize.net.',
    required: true,
    props: {
      apiLoginId: Property.ShortText({ displayName: 'API Login ID', required: true }),
      transactionKey: PieceAuth.SecretText({ displayName: 'Transaction Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  actions: [createTransactionAction, getTransactionAction, refundTransactionAction, voidTransactionAction, createCustomerProfileAction],
  triggers: [],
})
