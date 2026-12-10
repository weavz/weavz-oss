import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type DocumensoAuth = {
  apiKey?: string
  baseUrl?: string
  props?: {
    apiKey?: string
    baseUrl?: string
  }
}

function getAuth(auth: unknown): { apiKey: string; baseUrl: string } {
  const value = (auth ?? {}) as DocumensoAuth
  const props = value.props ?? value
  const apiKey = props.apiKey?.trim()
  const baseUrl = normalizePublicHttpsServiceUrl(props.baseUrl, 'Documenso API Base URL', 'https://app.documenso.com/api/v2')
  if (!apiKey) throw new Error('Documenso API key is required.')
  return { apiKey, baseUrl }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (!hasValue(value)) return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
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

async function documensoRequest(auth: unknown, path: string, init: RequestInit = {}, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Documenso API path must start with /.')
  const { apiKey, baseUrl } = getAuth(auth)
  const response = await fetch(`${baseUrl}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      Authorization: apiKey,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Documenso API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List documents in Documenso.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const { page, perPage, status } = context.propsValue as { page?: number; perPage?: number; status?: string }
    return documensoRequest(context.auth, '/documents', {}, { page: page ?? 1, perPage: perPage ?? 20, status })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get one Documenso document by ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: number }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a Documenso document using the official API input fields supplied here.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Recipient array accepted by the Documenso Documents API.', required: false }),
    meta: Property.Json({ displayName: 'Metadata', required: false }),
    source: Property.Json({ displayName: 'Source', description: 'Document source/upload object accepted by the API.', required: false }),
  },
  async run(context) {
    const { title, recipients, meta, source } = context.propsValue as JsonObject
    return documensoRequest(context.auth, '/documents', {
      method: 'POST',
      body: JSON.stringify(compactObject({ title, recipients, meta, source })),
    })
  },
})

const sendDocumentAction = createAction({
  name: 'send_document',
  displayName: 'Send Document',
  description: 'Send a Documenso document for signature.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
    subject: Property.ShortText({ displayName: 'Email Subject', required: false }),
    message: Property.LongText({ displayName: 'Email Message', required: false }),
  },
  async run(context) {
    const { documentId, subject, message } = context.propsValue as { documentId: number; subject?: string; message?: string }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/send`, {
      method: 'POST',
      body: JSON.stringify(compactObject({ subject, message })),
    })
  },
})

const updateDocumentAction = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Update a Documenso document by ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Documenso document fields to update.', required: true }),
  },
  async run(context) {
    const { documentId, body } = context.propsValue as { documentId: number; body: JsonObject }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
  },
})

const downloadDocumentAction = createAction({
  name: 'download_document',
  displayName: 'Download Document',
  description: 'Download or retrieve the completed Documenso document PDF response explicitly by document ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: number }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/download`)
  },
})

const deleteDocumentAction = createAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete a Documenso document by ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: number }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}`, { method: 'DELETE' })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Documenso templates.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as { page?: number; perPage?: number }
    return documensoRequest(context.auth, '/templates', {}, { page: page ?? 1, perPage: perPage ?? 20 })
  },
})

const listRecipientsAction = createAction({
  name: 'list_recipients',
  displayName: 'List Recipients',
  description: 'List Documenso recipients for one document.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: number }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/recipients`)
  },
})

const createRecipientAction = createAction({
  name: 'create_recipient',
  displayName: 'Create Recipient',
  description: 'Create a Documenso recipient for one document.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Documenso recipient payload.', required: true }),
  },
  async run(context) {
    const { documentId, body } = context.propsValue as { documentId: number; body: JsonObject }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/recipients`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
})

const updateRecipientAction = createAction({
  name: 'update_recipient',
  displayName: 'Update Recipient',
  description: 'Update a Documenso document recipient by ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
    recipientId: Property.Number({ displayName: 'Recipient ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Documenso recipient fields to update.', required: true }),
  },
  async run(context) {
    const { documentId, recipientId, body } = context.propsValue as { documentId: number; recipientId: number; body: JsonObject }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/recipients/${encodeURIComponent(String(recipientId))}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
  },
})

const deleteRecipientAction = createAction({
  name: 'delete_recipient',
  displayName: 'Delete Recipient',
  description: 'Delete a Documenso document recipient by ID.',
  requireAuth: true,
  props: {
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
    recipientId: Property.Number({ displayName: 'Recipient ID', required: true }),
  },
  async run(context) {
    const { documentId, recipientId } = context.propsValue as { documentId: number; recipientId: number }
    return documensoRequest(context.auth, `/documents/${encodeURIComponent(String(documentId))}/recipients/${encodeURIComponent(String(recipientId))}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Documenso REST API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /, relative to /api/v2.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return documensoRequest(context.auth, path, {
      method,
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  },
})

const documentEventTrigger = createTrigger({
  name: 'document_event',
  displayName: 'Document Event',
  description: 'Receive Documenso document lifecycle webhook events after configuring this Weavz webhook URL in Documenso.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    event: 'DOCUMENT_COMPLETED',
    payload: { id: 123, title: 'Contract', status: 'COMPLETED' },
    createdAt: '2024-01-15T10:30:00.000Z',
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const documenso = createPiece({
  displayName: 'Documenso',
  description: 'Open document signing infrastructure with REST API and lifecycle webhooks',
  logoUrl: 'https://weavz.io/integrations/documenso.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Documenso API Key',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Documenso API key. The API expects this value in the Authorization header.',
        required: true,
      }),
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Use https://app.documenso.com/api/v2 for hosted Documenso or your self-hosted /api/v2 URL.',
        required: false,
        defaultValue: 'https://app.documenso.com/api/v2',
      }),
    },
  }),
  actions: [
    listDocumentsAction,
    getDocumentAction,
    createDocumentAction,
    updateDocumentAction,
    sendDocumentAction,
    downloadDocumentAction,
    deleteDocumentAction,
    listRecipientsAction,
    createRecipientAction,
    updateRecipientAction,
    deleteRecipientAction,
    listTemplatesAction,
    customApiCallAction,
  ],
  triggers: [documentEventTrigger],
})
