import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type TrolleyAuth = {
  accessKey: string
  secretKey: string
}

function trolleyAuth(auth: unknown): TrolleyAuth {
  const value = customAuthProps<TrolleyAuth>(auth, 'Trolley authentication')
  if (!value.accessKey || !value.secretKey) throw new Error('Trolley access key and secret key are required.')
  return value
}

function add(params: URLSearchParams, key: string, value: unknown): void {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(signature)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function trolleyRequest(authValue: TrolleyAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const payload = body && method !== 'GET' ? JSON.stringify(body) : ''
  const signature = await hmacHex(authValue.secretKey, [method.toUpperCase(), path, timestamp, payload].join('\n'))
  const response = await fetch(`https://api.trolley.com/v1${path}`, {
    method,
    headers: {
      Authorization: `prsign ${authValue.accessKey}:${signature}`,
      'X-PR-Timestamp': timestamp,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(payload ? { body: payload } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Trolley API error (${response.status}): ${text}`)
  return data
}

const listRecipients = createAction({
  name: 'list_recipients',
  displayName: 'List Recipients',
  description: 'Search or list Trolley recipients with page pagination.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: '1-100 records.', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'search', props.search)
    add(params, 'email', props.email)
    add(params, 'referenceId', props.referenceId)
    add(params, 'page', props.page ?? 1)
    add(params, 'pageSize', Math.min(Math.max(Math.floor(Number(props.pageSize ?? 20)), 1), 100))
    return trolleyRequest(trolleyAuth(context.auth), `/recipients${query(params)}`)
  },
})

const getRecipient = createAction({
  name: 'get_recipient',
  displayName: 'Get Recipient',
  description: 'Get a Trolley recipient by recipient ID.',
  requireAuth: true,
  props: { recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }) },
  async run(context) {
    const { recipientId } = context.propsValue as { recipientId: string }
    return trolleyRequest(trolleyAuth(context.auth), `/recipients/${encodeURIComponent(recipientId)}`)
  },
})

const createRecipient = createAction({
  name: 'create_recipient',
  displayName: 'Create Recipient',
  description: 'Create a Trolley payout recipient.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'individual',
      options: { options: [{ label: 'Individual', value: 'individual' }, { label: 'Business', value: 'business' }] },
    }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    name: Property.ShortText({ displayName: 'Business or Display Name', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return trolleyRequest(trolleyAuth(context.auth), '/recipients', 'POST', {
      type: props.type,
      email: props.email,
      firstName: props.firstName,
      lastName: props.lastName,
      name: props.name,
      referenceId: props.referenceId,
    })
  },
})

const updateRecipient = createAction({
  name: 'update_recipient',
  displayName: 'Update Recipient',
  description: 'Update selected Trolley recipient fields by ID.',
  requireAuth: true,
  props: {
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    name: Property.ShortText({ displayName: 'Business or Display Name', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const { recipientId, ...body } = context.propsValue as Record<string, unknown> & { recipientId: string }
    return trolleyRequest(trolleyAuth(context.auth), `/recipients/${encodeURIComponent(recipientId)}`, 'PATCH', body)
  },
})

const listBatches = createAction({
  name: 'list_batches',
  displayName: 'List Batches',
  description: 'List Trolley payout batches with optional status filter.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    add(params, 'status', props.status)
    add(params, 'page', props.page ?? 1)
    add(params, 'pageSize', Math.min(Math.max(Math.floor(Number(props.pageSize ?? 20)), 1), 100))
    return trolleyRequest(trolleyAuth(context.auth), `/batches${query(params)}`)
  },
})

const createBatch = createAction({
  name: 'create_batch',
  displayName: 'Create Batch',
  description: 'Create a Trolley payout batch, optionally with explicit payment objects.',
  requireAuth: true,
  props: {
    description: Property.ShortText({ displayName: 'Description', required: false }),
    payments: Property.Json({ displayName: 'Payments', description: 'Optional array of payment objects containing recipientId, amount, and currency.', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional array of batch tags.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return trolleyRequest(trolleyAuth(context.auth), '/batches', 'POST', {
      description: props.description,
      payments: props.payments,
      tags: props.tags,
    })
  },
})

const createPaymentInBatch = createAction({
  name: 'create_payment_in_batch',
  displayName: 'Create Payment In Batch',
  description: 'Add one payout payment to a draft Trolley batch.',
  requireAuth: true,
  props: {
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Decimal amount as a string.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true }),
    memo: Property.ShortText({ displayName: 'Memo', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const { batchId, recipientId, amount, currency, memo, externalId } = context.propsValue as Record<string, string>
    return trolleyRequest(trolleyAuth(context.auth), `/batches/${encodeURIComponent(batchId)}/payments`, 'POST', {
      recipient: { id: recipientId },
      amount,
      currency,
      memo,
      externalId,
    })
  },
})

const startBatchProcessing = createAction({
  name: 'start_batch_processing',
  displayName: 'Start Batch Processing',
  description: 'Submit a Trolley batch for payout processing. The batch cannot be edited after processing starts.',
  requireAuth: true,
  props: { batchId: Property.ShortText({ displayName: 'Batch ID', required: true }) },
  async run(context) {
    const { batchId } = context.propsValue as { batchId: string }
    return trolleyRequest(trolleyAuth(context.auth), `/batches/${encodeURIComponent(batchId)}/start-processing`, 'POST')
  },
})

const getPayment = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get a Trolley payout payment by ID.',
  requireAuth: true,
  props: { paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }) },
  async run(context) {
    const { paymentId } = context.propsValue as { paymentId: string }
    return trolleyRequest(trolleyAuth(context.auth), `/payments/${encodeURIComponent(paymentId)}`)
  },
})

export const trolley = createPiece({
  displayName: 'Trolley',
  description: 'Global payouts, recipient management, payout batches, and payment operations.',
  logoUrl: 'https://weavz.io/integrations/trolley.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Trolley API Keys',
    description: 'Trolley API access key and secret key used for signed API requests.',
    required: true,
    props: {
      accessKey: PieceAuth.SecretText({ displayName: 'Access Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [listRecipients, getRecipient, createRecipient, updateRecipient, listBatches, createBatch, createPaymentInBatch, startBatchProcessing, getPayment],
  triggers: [],
})
