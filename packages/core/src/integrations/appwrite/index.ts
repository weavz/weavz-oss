import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AppwriteAuth = { endpoint: string; projectId: string; apiKey: string }

function appwriteBaseUrl(endpoint: string) {
  const clean = endpoint.replace(/\/$/, '')
  return clean.endsWith('/v1') ? clean : clean + '/v1'
}

async function appwriteRequest(auth: AppwriteAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${appwriteBaseUrl(auth.endpoint)}${path}`, {
    method,
    headers: {
      'X-Appwrite-Project': auth.projectId,
      'X-Appwrite-Key': auth.apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Appwrite API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List all databases in your Appwrite project',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as AppwriteAuth
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    const query = params.toString() ? `?${params}` : ''
    return appwriteRequest(auth, `/databases${query}`)
  },
})

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List documents in a collection',
  requireAuth: true,
  props: {
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { databaseId, collectionId, limit, offset } = context.propsValue as unknown as {
      databaseId: string; collectionId: string; limit?: number; offset?: number
    }
    const auth = context.auth as unknown as AppwriteAuth
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    const query = params.toString() ? `?${params}` : ''
    return appwriteRequest(auth, `/databases/${databaseId}/collections/${collectionId}/documents${query}`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a new document in a collection',
  requireAuth: true,
  props: {
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', description: 'Custom ID or "unique()" for auto-generated', required: true }),
    data: Property.LongText({ displayName: 'Data (JSON)', description: 'JSON object with document fields', required: true }),
  },
  async run(context) {
    const { databaseId, collectionId, documentId, data } = context.propsValue as unknown as {
      databaseId: string; collectionId: string; documentId: string; data: string
    }
    const auth = context.auth as unknown as AppwriteAuth
    let parsedData: Record<string, unknown>
    try { parsedData = JSON.parse(data) } catch { throw new Error('Invalid JSON in data field') }
    return appwriteRequest(auth, `/databases/${databaseId}/collections/${collectionId}/documents`, 'POST', {
      documentId,
      data: parsedData,
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List all users in your Appwrite project',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search term for filtering users', required: false }),
  },
  async run(context) {
    const { limit, offset, search } = context.propsValue as unknown as { limit?: number; offset?: number; search?: string }
    const auth = context.auth as unknown as AppwriteAuth
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    if (search) params.set('search', search)
    const query = params.toString() ? `?${params}` : ''
    return appwriteRequest(auth, `/users${query}`)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get a specific document by ID',
  requireAuth: true,
  props: {
    databaseId: Property.ShortText({ displayName: 'Database ID', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { databaseId, collectionId, documentId } = context.propsValue as unknown as {
      databaseId: string; collectionId: string; documentId: string
    }
    const auth = context.auth as unknown as AppwriteAuth
    return appwriteRequest(auth, `/databases/${databaseId}/collections/${collectionId}/documents/${documentId}`)
  },
})

export const appwrite = createPiece({
  displayName: 'Appwrite',
  description: 'Open-source backend server for web and mobile applications',
  logoUrl: 'https://cdn.activepieces.com/pieces/appwrite.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Appwrite server-side credentials',
    required: true,
    props: {
      endpoint: Property.ShortText({ displayName: 'Endpoint', description: 'Appwrite API endpoint (e.g., https://cloud.appwrite.io/v1 or your self-hosted URL)', required: true }),
      projectId: Property.ShortText({ displayName: 'Project ID', description: 'Your Appwrite project ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Server-side API key with appropriate scopes', required: true }),
    },
  }),
  actions: [listDatabasesAction, listDocumentsAction, createDocumentAction, getDocumentAction, listUsersAction],
  triggers: [],
})
