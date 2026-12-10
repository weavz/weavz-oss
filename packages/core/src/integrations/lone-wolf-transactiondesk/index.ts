import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.pre.transactiondesk.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function tdRequest(auth: unknown, path: string, init: RequestInit = {}, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('TransactionDesk API path must start with /.')
  const token = oauthAccessToken(auth, 'Lone Wolf TransactionDesk OAuth access token')
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`TransactionDesk API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function encodeId(value: unknown, label: string): string {
  const id = String(value ?? '').trim()
  if (!id) throw new Error(`${label} is required.`)
  return encodeURIComponent(id)
}

function boundedLimit(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 25
  return Math.max(1, Math.min(100, Math.trunc(parsed)))
}

function jsonPayloadAction(name: string, displayName: string, description: string, method: string, pathBuilder: (props: JsonObject) => string, idProps: Record<string, ReturnType<typeof Property.ShortText>> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...idProps,
      body: Property.Json({ displayName: 'Body', description: 'TransactionDesk API payload.', required: !['DELETE', 'GET'].includes(method) }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return tdRequest(context.auth, pathBuilder(props), {
        method,
        ...(method !== 'GET' && method !== 'DELETE' ? { body: JSON.stringify(props.body ?? {}) } : {}),
      })
    },
  })
}

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List TransactionDesk transactions with narrow pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    statusId: Property.ShortText({ displayName: 'Status ID', required: false }),
    transactionTypeId: Property.ShortText({ displayName: 'Transaction Type ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tdRequest(context.auth, '/v2/transactions', {}, compactObject({
      page: Math.max(1, Math.trunc(Number(props.page ?? 1))),
      limit: boundedLimit(props.limit),
      statusId: props.statusId,
      transactionTypeId: props.transactionTypeId,
    }))
  },
})

const getTransactionAction = jsonPayloadAction(
  'get_transaction',
  'Get Transaction',
  'Get one TransactionDesk transaction by ID.',
  'GET',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)

const createTransactionAction = jsonPayloadAction('create_transaction', 'Create Transaction', 'Create a TransactionDesk transaction.', 'POST', () => '/v2/transactions')
const updateTransactionAction = jsonPayloadAction(
  'update_transaction',
  'Update Transaction',
  'Update a TransactionDesk transaction by ID.',
  'PATCH',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)
const deleteTransactionAction = jsonPayloadAction(
  'delete_transaction',
  'Delete Transaction',
  'Delete a TransactionDesk transaction by ID.',
  'DELETE',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)

const getTransactionDetailsAction = jsonPayloadAction(
  'get_transaction_details',
  'Get Transaction Details',
  'Get detailed TransactionDesk transaction fields.',
  'GET',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/details`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)
const updateTransactionDetailsAction = jsonPayloadAction(
  'update_transaction_details',
  'Update Transaction Details',
  'Update detailed TransactionDesk transaction fields such as property, offer, financing, and closing fields.',
  'PATCH',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/details`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List TransactionDesk document metadata for one transaction. This action does not download document bodies.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as { transactionId: string }
    return tdRequest(context.auth, `/v2/transactions/${encodeId(transactionId, 'Transaction ID')}/documents`)
  },
})

const uploadDocumentAction = jsonPayloadAction(
  'upload_document',
  'Upload Document',
  'Upload or attach a document to a TransactionDesk transaction using the official document payload.',
  'POST',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/documents`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)
const getDocumentAction = jsonPayloadAction(
  'get_document',
  'Get Document',
  'Get one TransactionDesk transaction document by ID.',
  'GET',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/documents/${encodeId(props.documentId, 'Document ID')}`,
  {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
)
const updateDocumentAction = jsonPayloadAction(
  'update_document',
  'Update Document',
  'Update TransactionDesk document metadata by ID.',
  'PATCH',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/documents/${encodeId(props.documentId, 'Document ID')}`,
  {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
)
const deleteDocumentAction = jsonPayloadAction(
  'delete_document',
  'Delete Document',
  'Delete a TransactionDesk transaction document by ID.',
  'DELETE',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/documents/${encodeId(props.documentId, 'Document ID')}`,
  {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
)

function transactionSubresourceActions(resource: string, singular: string, label: string) {
  const idName = `${singular}Id`
  const base = (props: JsonObject) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/${resource}`
  const item = (props: JsonObject) => `${base(props)}/${encodeId(props[idName], `${label} ID`)}`
  return [
    createAction({
      name: `list_${resource.replace(/-/g, '_')}`,
      displayName: `List ${label}s`,
      description: `List TransactionDesk ${label.toLowerCase()} records for one transaction.`,
      requireAuth: true,
      props: { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
      async run(context) { return tdRequest(context.auth, base(context.propsValue as JsonObject)) },
    }),
    jsonPayloadAction(`create_${singular}`, `Create ${label}`, `Create a TransactionDesk ${label.toLowerCase()} record.`, 'POST', base, {
      transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    }),
    jsonPayloadAction(`update_${singular}`, `Update ${label}`, `Update a TransactionDesk ${label.toLowerCase()} by ID.`, 'PATCH', item, {
      transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
      [idName]: Property.ShortText({ displayName: `${label} ID`, required: true }),
    }),
    jsonPayloadAction(`delete_${singular}`, `Delete ${label}`, `Delete a TransactionDesk ${label.toLowerCase()} by ID.`, 'DELETE', item, {
      transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
      [idName]: Property.ShortText({ displayName: `${label} ID`, required: true }),
    }),
  ]
}

const [listContactsAction, createContactAction, updateContactAction, deleteContactAction] = transactionSubresourceActions('contacts', 'contact', 'Contact')

const listReferenceAction = (name: string, displayName: string, path: string, description: string) => createAction({
  name,
  displayName,
  description,
  requireAuth: true,
  props: {},
  async run(context) {
    return tdRequest(context.auth, path)
  },
})

const listUsersAction = listReferenceAction('list_users', 'List Users', '/v2/users', 'List TransactionDesk users visible to the authenticated user.')
const listLibrariesAction = listReferenceAction('list_libraries', 'List Libraries', '/v2/libraries', 'List TransactionDesk form/document libraries.')
const listTransactionTypesAction = listReferenceAction('list_transaction_types', 'List Transaction Types', '/v2/transactions/types', 'List TransactionDesk transaction types.')
const listTransactionStatusesAction = listReferenceAction('list_transaction_statuses', 'List Transaction Statuses', '/v2/transactions/statuses', 'List TransactionDesk transaction statuses.')
const listContactTypesAction = listReferenceAction('list_contact_types', 'List Contact Types', '/v2/transactions/contacts/types', 'List TransactionDesk contact types.')

const addFormToTransactionAction = jsonPayloadAction(
  'add_form_to_transaction',
  'Add Form To Transaction',
  'Add a library form to a TransactionDesk transaction.',
  'POST',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/forms`,
  { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
)
const deleteFormFromTransactionAction = jsonPayloadAction(
  'delete_form_from_transaction',
  'Delete Form From Transaction',
  'Delete a form from a TransactionDesk transaction.',
  'DELETE',
  (props) => `/v2/transactions/${encodeId(props.transactionId, 'Transaction ID')}/forms/${encodeId(props.formId, 'Form ID')}`,
  {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
)

const transactionUpdatedTrigger = createTrigger({
  name: 'transaction_updated',
  displayName: 'Transaction Updated',
  description: 'Poll TransactionDesk transactions and emit records whose updated timestamp advanced after the first-run baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'transaction-guid', updatedDate: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('transactiondesk:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('transactiondesk:lastPoll')
  },
  async run(context) {
    const lastPoll = await context.store.get<string>('transactiondesk:lastPoll') || new Date(0).toISOString()
    const result = await tdRequest(context.auth, '/v2/transactions', {}, { limit: 100 }) as JsonObject
    const nextPoll = new Date().toISOString()
    await context.store.put('transactiondesk:lastPoll', nextPoll)
    const items = Array.isArray(result) ? result : (result.items as unknown[] | undefined) ?? (result.data as unknown[] | undefined) ?? []
    return items.filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as JsonObject
      const updated = record.updatedDate ?? record.updatedAt ?? record.modifiedDate ?? record.lastModifiedDate
      return typeof updated === 'string' && new Date(updated) > new Date(lastPoll)
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the TransactionDesk Partner API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return tdRequest(context.auth, path, {
      method,
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  },
})

export const loneWolfTransactionDesk = createPiece({
  displayName: 'Lone Wolf TransactionDesk',
  description: 'Real estate transaction coordination for transactions, details, contacts, documents, forms, and status references.',
  logoUrl: 'https://weavz.io/integrations/lone-wolf-transactiondesk.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect Lone Wolf TransactionDesk with OAuth2 authorization code flow.',
    required: true,
    authUrl: 'https://api.pre.transactiondesk.com/oauth/authorize',
    tokenUrl: 'https://api.pre.transactiondesk.com/oauth/token',
    scope: [],
  }),
  actions: [
    listTransactionsAction,
    getTransactionAction,
    createTransactionAction,
    updateTransactionAction,
    deleteTransactionAction,
    getTransactionDetailsAction,
    updateTransactionDetailsAction,
    listDocumentsAction,
    uploadDocumentAction,
    getDocumentAction,
    updateDocumentAction,
    deleteDocumentAction,
    listContactsAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listUsersAction,
    listLibrariesAction,
    listTransactionTypesAction,
    listTransactionStatusesAction,
    listContactTypesAction,
    addFormToTransactionAction,
    deleteFormFromTransactionAction,
    customApiCallAction,
  ],
  triggers: [transactionUpdatedTrigger],
})
