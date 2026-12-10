import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function outlineRequest(auth: { baseUrl: string; apiKey: string }, path: string, method = 'POST', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Outline API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List all published documents and drafts belonging to the current user',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', description: 'Filter by collection', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By', required: false, defaultValue: 'updatedAt',
      options: { options: [
        { label: 'Updated At', value: 'updatedAt' },
        { label: 'Created At', value: 'createdAt' },
        { label: 'Title', value: 'title' },
      ] },
    }),
    direction: Property.StaticDropdown({
      displayName: 'Direction', required: false, defaultValue: 'DESC',
      options: { options: [
        { label: 'Ascending', value: 'ASC' },
        { label: 'Descending', value: 'DESC' },
      ] },
    }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { collectionId, sort, direction, offset, limit } = context.propsValue as unknown as {
      collectionId?: string; sort?: string; direction?: string; offset?: number; limit?: number
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const body: Record<string, unknown> = {}
    if (collectionId) body.collectionId = collectionId
    if (sort) body.sort = sort
    if (direction) body.direction = direction
    if (offset !== undefined) body.offset = offset
    if (limit !== undefined) body.limit = limit
    return outlineRequest(auth, '/api/documents.list', 'POST', body)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get a document by its ID or URL ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Document ID', description: 'UUID or URL ID of the document', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return outlineRequest(auth, '/api/documents.info', 'POST', { id })
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a new document in Outline',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    text: Property.LongText({ displayName: 'Content (Markdown)', description: 'Document content in Markdown format', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', description: 'Collection to place the document in', required: true }),
    parentDocumentId: Property.ShortText({ displayName: 'Parent Document ID', description: 'Optional parent document for nesting', required: false }),
    publish: Property.Checkbox({ displayName: 'Publish', description: 'Publish the document immediately', required: false, defaultValue: true }),
  },
  async run(context) {
    const { title, text, collectionId, parentDocumentId, publish } = context.propsValue as unknown as {
      title: string; text: string; collectionId: string; parentDocumentId?: string; publish?: boolean
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const body: Record<string, unknown> = { title, text, collectionId, publish: publish !== false }
    if (parentDocumentId) body.parentDocumentId = parentDocumentId
    return outlineRequest(auth, '/api/documents.create', 'POST', body)
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search Documents',
  description: 'Search documents by keyword across the workspace',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', description: 'Filter search to a specific collection', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { query, collectionId, limit, offset } = context.propsValue as unknown as { query: string; collectionId?: string; limit?: number; offset?: number }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const body: Record<string, unknown> = { query }
    if (collectionId) body.collectionId = collectionId
    if (limit !== undefined) body.limit = limit
    if (offset !== undefined) body.offset = offset
    return outlineRequest(auth, '/api/documents.search', 'POST', body)
  },
})

const documentUpdatedTrigger = createTrigger({
  name: 'document_updated',
  displayName: 'Document Updated',
  description: 'Triggers when a document is updated in Outline via webhook subscription',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'evt_abc123',
    actorId: 'user_abc123',
    webhookSubscriptionId: 'sub_abc123',
    createdAt: '2025-01-01T00:00:00.000Z',
    event: 'documents.update',
    payload: {
      id: 'doc_abc123',
      model: {
        id: 'doc_abc123',
        title: 'Updated Document',
        text: '# Content here',
        collectionId: 'col_abc123',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T12:00:00.000Z',
      },
    },
  },
  async onEnable(context) {
    // User must manually create a webhook subscription in Outline settings
    // pointing to context.webhookUrl and selecting the documents.update event
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Outline API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /api/documents.list)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return outlineRequest(auth, path, method, body ?? undefined)
  },
})

export const outline = createPiece({
  displayName: 'Outline',
  description: 'Open-source team knowledge base and wiki with real-time collaboration',
  logoUrl: 'https://weavz.io/integrations/outline.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Outline instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Outline instance URL (default: https://app.getoutline.com)', required: true, defaultValue: 'https://app.getoutline.com' }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Outline API key (Settings > API Keys)', required: true }),
    },
  }),
  actions: [listDocumentsAction, getDocumentAction, createDocumentAction, searchAction, customApiCallAction],
  triggers: [documentUpdatedTrigger],
})
