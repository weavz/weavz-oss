import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const API_VERSION = '2017-09-01'

type EscrowComAuth = {
  email: string
  apiKey: string
  environment?: 'production' | 'sandbox'
}

type JsonObject = Record<string, unknown>

function escrowAuth(auth: unknown): Required<EscrowComAuth> {
  const props = customAuthProps<EscrowComAuth>(auth, 'Escrow.com API authentication')
  const email = props.email?.trim()
  const apiKey = props.apiKey?.trim()
  if (!email || !apiKey) throw new Error('Escrow.com account email and API key are required.')
  return {
    email,
    apiKey,
    environment: props.environment === 'production' ? 'production' : 'sandbox',
  }
}

function escrowBaseUrl(auth: unknown) {
  return escrowAuth(auth).environment === 'production'
    ? `https://api.escrow.com/${API_VERSION}`
    : `https://api.escrow-sandbox.com/${API_VERSION}`
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function escrowRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject; query?: Record<string, string | number | boolean | undefined> } = {}) {
  const credentials = escrowAuth(auth)
  const url = new URL(`${escrowBaseUrl(auth)}${path}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${credentials.email}:${credentials.apiKey}`)}`,
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Escrow.com API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create an Escrow.com customer before starting a transaction.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Customer Body', description: 'Escrow.com customer payload.', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: JsonObject }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Customer Body must be a JSON object.')
    return escrowRequest(context.auth, '/customer', { method: 'POST', body })
  },
})

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create an Escrow.com transaction for property, vehicle, domain, service, or other supported escrow workflows.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transaction Body', description: 'Escrow.com transaction payload.', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: JsonObject }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Transaction Body must be a JSON object.')
    return escrowRequest(context.auth, '/transaction', { method: 'POST', body })
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Escrow.com transactions in a paginated form.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
  },
  async run(context) {
    const { page, perPage, sortBy, state } = context.propsValue as { page?: number; perPage?: number; sortBy?: string; state?: string }
    return escrowRequest(context.auth, '/transaction', {
      query: {
        page: page ?? 1,
        per_page: perPage ?? 10,
        sort_by: sortBy,
        state,
      },
    })
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Fetch an Escrow.com transaction by ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as { transactionId: string }
    return escrowRequest(context.auth, `/transaction/${encodeURIComponent(transactionId)}`)
  },
})

function transactionAction(name: string, displayName: string, description: string, action: string, extraBody: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
      ...extraBody,
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      const body: JsonObject = { action }
      if (typeof props.cancellationReason === 'string' && props.cancellationReason.trim()) {
        body.cancel_information = { cancellation_reason: props.cancellationReason.trim() }
      }
      return escrowRequest(context.auth, `/transaction/${encodeURIComponent(String(props.transactionId))}`, { method: 'PATCH', body })
    },
  })
}

const acceptReturnedItemsAction = transactionAction(
  'accept_returned_items',
  'Accept Returned Items',
  'Accept returned items on an eligible Escrow.com transaction.',
  'accept_return',
)

const rejectReturnedItemsAction = transactionAction(
  'reject_returned_items',
  'Reject Returned Items',
  'Reject returned items on an eligible Escrow.com transaction and move it toward arbitration.',
  'reject_return',
)

const cancelTransactionAction = transactionAction(
  'cancel_transaction',
  'Cancel Transaction',
  'Cancel an eligible Escrow.com transaction.',
  'cancel',
  {
    cancellationReason: Property.LongText({ displayName: 'Cancellation Reason', required: false }),
  },
)

const escrowWebhookTrigger = createTrigger({
  name: 'transaction_webhook',
  displayName: 'Transaction Webhook',
  description: 'Receive Escrow.com webhook updates. Escrow.com recommends fetching the transaction before acting on webhook data.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    setupNote: Property.MarkDown({
      value: 'Add this trigger URL as an Escrow.com webhook endpoint. This trigger receives the webhook body but does not verify signatures.',
    }),
  },
  sampleData: {
    event: 'transaction_status_changed',
    transaction_id: 3300003,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const escrowCom = createPiece({
  displayName: 'Escrow.com',
  description: 'Create and manage Escrow.com customers, escrow transactions, cancellation, returned-item decisions, and webhook updates.',
  logoUrl: 'https://weavz.io/integrations/escrow-com.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Escrow.com API Key',
    description: 'Use an Escrow.com account email plus API key. Sandbox is the default environment.',
    required: true,
    props: {
      email: Property.ShortText({ displayName: 'Account Email', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
    },
  }),
  actions: [
    createCustomerAction,
    createTransactionAction,
    listTransactionsAction,
    getTransactionAction,
    acceptReturnedItemsAction,
    rejectReturnedItemsAction,
    cancelTransactionAction,
  ],
  triggers: [escrowWebhookTrigger],
})
