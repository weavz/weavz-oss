import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.skyslope.com/v1'

async function skyslopeRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`SkySlope API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get a transaction by ID from SkySlope',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return skyslopeRequest(context.auth as unknown as string, `/transactions/${transactionId}`)
  },
})

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create a new transaction in SkySlope',
  requireAuth: true,
  props: {
    address: Property.ShortText({ displayName: 'Address', required: true }),
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type', required: true,
      options: { options: [
        { label: 'Listing', value: 'Listing' },
        { label: 'Buying', value: 'Buying' },
      ]},
    }),
    price: Property.Number({ displayName: 'Price', required: false }),
    agentId: Property.ShortText({ displayName: 'Agent ID', required: false }),
  },
  async run(context) {
    const { address, transactionType, price, agentId } = context.propsValue as unknown as {
      address: string; transactionType: string; price?: number; agentId?: string
    }
    const body: Record<string, unknown> = { address, transactionType }
    if (price !== undefined) body.price = price
    if (agentId) body.agentId = agentId
    return skyslopeRequest(context.auth as unknown as string, '/transactions', 'POST', body)
  },
})

const uploadDocumentAction = createAction({
  name: 'upload_document',
  displayName: 'Upload Document',
  description: 'Upload a document to a transaction in SkySlope',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    file_url: Property.ShortText({ displayName: 'File URL', required: true }),
  },
  async run(context) {
    const { transactionId, name, file_url } = context.propsValue as unknown as {
      transactionId: string; name: string; file_url: string
    }
    return skyslopeRequest(context.auth as unknown as string, `/transactions/${transactionId}/documents`, 'POST', {
      name, file_url,
    })
  },
})

const getAgentsAction = createAction({
  name: 'get_agents',
  displayName: 'Get Agents',
  description: 'List agents from SkySlope',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return skyslopeRequest(context.auth as unknown as string, `/agents?limit=${limit ?? 25}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the SkySlope API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /transactions)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return skyslopeRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const transactionCreatedTrigger = createTrigger({
  name: 'transaction_created',
  displayName: 'Transaction Created',
  description: 'Triggers when a new transaction is created in SkySlope',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', address: '123 Main St' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await skyslopeRequest(context.auth as unknown as string, '/transactions?sort=-createdDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.createdDate || r.created_at) > new Date(lastPoll))
  },
})

const documentUploadedTrigger = createTrigger({
  name: 'document_uploaded',
  displayName: 'Document Uploaded',
  description: 'Triggers when a new document is uploaded in SkySlope',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'contract.pdf' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await skyslopeRequest(context.auth as unknown as string, '/documents?sort=-uploadedDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.uploadedDate || r.created_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const skyslope = createPiece({
  displayName: 'SkySlope',
  description: 'Real estate transaction management and compliance platform',
  logoUrl: 'https://weavz.io/integrations/skyslope.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your SkySlope API key',
    required: true,
  }),
  actions: [getTransactionAction, createTransactionAction, uploadDocumentAction, getAgentsAction, customApiCallAction],
  triggers: [transactionCreatedTrigger, documentUploadedTrigger],
})
