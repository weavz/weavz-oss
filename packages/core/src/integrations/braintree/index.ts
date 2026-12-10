import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type BraintreeAuth = {
  publicKey: string
  privateKey: string
  environment?: 'production' | 'sandbox'
  version?: string
}

function encodeBase64(value: string): string {
  if (typeof btoa === 'function') return btoa(value)
  const bytes = new TextEncoder().encode(value)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    output += chars[a >> 2]
    output += chars[((a & 3) << 4) | ((b ?? 0) >> 4)]
    output += i + 1 < bytes.length ? chars[((b & 15) << 2) | ((c ?? 0) >> 6)] : '='
    output += i + 2 < bytes.length ? chars[(c ?? 0) & 63] : '='
  }
  return output
}

function getBaseUrl(environment?: string) {
  return environment === 'production'
    ? 'https://payments.braintree-api.com/graphql'
    : 'https://payments.sandbox.braintree-api.com/graphql'
}

async function braintreeGraphql(auth: BraintreeAuth, gql: string, variables?: Record<string, unknown>) {
  const response = await fetch(getBaseUrl(auth.environment), {
    method: 'POST',
    headers: {
      Authorization: `Basic ${encodeBase64(`${auth.publicKey}:${auth.privateKey}`)}`,
      'Braintree-Version': auth.version || '2020-05-07',
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query: gql, variables }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok || data.errors) throw new Error(`Braintree GraphQL error (${response.status}): ${text}`)
  return data
}

function getAuth(auth: unknown): BraintreeAuth {
  const props = customAuthProps<BraintreeAuth>(auth, 'Braintree authentication')
  if (!props.publicKey || !props.privateKey) throw new Error('Braintree public key and private key are required.')
  return props
}

const paymentFields = `
  id
  legacyId
  status
  orderId
  createdAt
  amount { value currencyCode }
`

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get a Braintree transaction or refund by GraphQL node ID.',
  requireAuth: true,
  props: { paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    const { paymentId } = context.propsValue as { paymentId: string }
    return braintreeGraphql(getAuth(context.auth), `query GetPayment($id: ID!) {
      node(id: $id) {
        ... on Transaction { ${paymentFields} }
        ... on Refund { ${paymentFields} }
      }
    }`, { id: paymentId })
  },
})

const captureTransactionAction = createAction({
  name: 'capture_transaction',
  displayName: 'Capture Transaction',
  description: 'Capture a previously authorized Braintree transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Optional decimal amount for partial capture.', required: false }),
    clientMutationId: Property.ShortText({ displayName: 'Client Mutation ID', required: false }),
  },
  async run(context) {
    const { transactionId, amount, clientMutationId } = context.propsValue as { transactionId: string; amount?: string; clientMutationId?: string }
    return braintreeGraphql(getAuth(context.auth), `mutation CaptureTransaction($input: CaptureTransactionInput!) {
      captureTransaction(input: $input) {
        transaction { ${paymentFields} }
        clientMutationId
      }
    }`, { input: { transactionId, ...(amount ? { amount } : {}), clientMutationId } })
  },
})

const reverseTransactionAction = createAction({
  name: 'reverse_transaction',
  displayName: 'Reverse Transaction',
  description: 'Reverse a Braintree transaction, voiding if unsettled or refunding if settled.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    clientMutationId: Property.ShortText({ displayName: 'Client Mutation ID', required: false }),
  },
  async run(context) {
    const { transactionId, clientMutationId } = context.propsValue as { transactionId: string; clientMutationId?: string }
    return braintreeGraphql(getAuth(context.auth), `mutation ReverseTransaction($input: ReverseTransactionInput!) {
      reverseTransaction(input: $input) {
        reversal { ... on Transaction { ${paymentFields} } ... on Refund { ${paymentFields} } }
        clientMutationId
      }
    }`, { input: { transactionId, clientMutationId } })
  },
})

const refundTransactionAction = createAction({
  name: 'refund_transaction',
  displayName: 'Refund Transaction',
  description: 'Refund a settled or settling Braintree transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Optional decimal amount for partial refunds.', required: false }),
    orderId: Property.ShortText({ displayName: 'Refund Order ID', required: false }),
    clientMutationId: Property.ShortText({ displayName: 'Client Mutation ID', required: false }),
  },
  async run(context) {
    const { transactionId, amount, orderId, clientMutationId } = context.propsValue as {
      transactionId: string
      amount?: string
      orderId?: string
      clientMutationId?: string
    }
    return braintreeGraphql(getAuth(context.auth), `mutation RefundTransaction($input: RefundTransactionInput!) {
      refundTransaction(input: $input) {
        refund { ${paymentFields} refundedTransaction { ${paymentFields} } }
        clientMutationId
      }
    }`, { input: { transactionId, amount, orderId, clientMutationId } })
  },
})

const voidTransactionAction = createAction({
  name: 'void_transaction',
  displayName: 'Void Transaction',
  description: 'Void a Braintree transaction before it settles.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    clientMutationId: Property.ShortText({ displayName: 'Client Mutation ID', required: false }),
  },
  async run(context) {
    const { transactionId, clientMutationId } = context.propsValue as { transactionId: string; clientMutationId?: string }
    return braintreeGraphql(getAuth(context.auth), `mutation VoidTransaction($input: VoidTransactionInput!) {
      voidTransaction(input: $input) {
        transaction { ${paymentFields} }
        clientMutationId
        errors { field message code }
      }
    }`, { input: { transactionId, clientMutationId } })
  },
})

export const braintree = createPiece({
  displayName: 'Braintree',
  description: 'Braintree GraphQL payments for transaction lookup, capture, voids, reversals, and refunds.',
  logoUrl: 'https://weavz.io/integrations/braintree.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Braintree API Keys',
    description: 'Braintree GraphQL API public/private key credentials.',
    required: true,
    props: {
      publicKey: Property.ShortText({ displayName: 'Public Key', required: true }),
      privateKey: PieceAuth.SecretText({ displayName: 'Private Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
      version: Property.ShortText({ displayName: 'Braintree Version', required: false, defaultValue: '2020-05-07' }),
    },
  }),
  actions: [getPaymentAction, captureTransactionAction, reverseTransactionAction, refundTransactionAction, voidTransactionAction],
  triggers: [],
})
