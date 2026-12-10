import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type FirebaseAuth = { projectId: string; apiKey: string }

function getFirestoreBaseUrl(projectId: string) {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`
}

async function firestoreRequest(auth: FirebaseAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = `${getFirestoreBaseUrl(auth.projectId)}${path}${path.includes('?') ? '&' : '?'}key=${auth.apiKey}`
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Firestore API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List documents in a Firestore collection',
  requireAuth: true,
  props: {
    collectionPath: Property.ShortText({
      displayName: 'Collection Path',
      description: 'Path to the collection (e.g., "users" or "users/uid123/orders")',
      required: true,
    }),
    pageSize: Property.Number({
      displayName: 'Page Size',
      description: 'Maximum number of documents to return',
      required: false,
      defaultValue: 20,
    }),
    pageToken: Property.ShortText({
      displayName: 'Page Token',
      description: 'Token for pagination (from previous response)',
      required: false,
    }),
    orderBy: Property.ShortText({
      displayName: 'Order By',
      description: 'Field path to order results by',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as FirebaseAuth
    const { collectionPath, pageSize, pageToken, orderBy } = context.propsValue as unknown as {
      collectionPath: string; pageSize?: number; pageToken?: string; orderBy?: string
    }
    const parts = collectionPath.split('/')
    const collectionId = parts.pop()!
    const parentPath = parts.length > 0 ? `/${parts.join('/')}` : ''
    const params = new URLSearchParams()
    if (pageSize) params.set('pageSize', String(pageSize))
    if (pageToken) params.set('pageToken', pageToken)
    if (orderBy) params.set('orderBy', orderBy)
    const queryStr = params.toString() ? `?${params}` : ''
    return firestoreRequest(auth, `${parentPath}/${collectionId}${queryStr}`)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get a specific document by its path',
  requireAuth: true,
  props: {
    documentPath: Property.ShortText({
      displayName: 'Document Path',
      description: 'Full path to the document (e.g., "users/uid123")',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as FirebaseAuth
    const { documentPath } = context.propsValue as unknown as { documentPath: string }
    return firestoreRequest(auth, `/${documentPath}`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a new document in a Firestore collection',
  requireAuth: true,
  props: {
    collectionPath: Property.ShortText({
      displayName: 'Collection Path',
      description: 'Path to the collection (e.g., "users" or "users/uid123/orders")',
      required: true,
    }),
    documentId: Property.ShortText({
      displayName: 'Document ID',
      description: 'Optional custom document ID. If not provided, Firestore auto-generates one',
      required: false,
    }),
    fields: Property.Object({
      displayName: 'Fields',
      description: 'Document fields in Firestore value format (e.g., {"name": {"stringValue": "John"}, "age": {"integerValue": "30"}})',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as FirebaseAuth
    const { collectionPath, documentId, fields } = context.propsValue as unknown as {
      collectionPath: string; documentId?: string; fields: Record<string, unknown>
    }
    const parts = collectionPath.split('/')
    const collectionId = parts.pop()!
    const parentPath = parts.length > 0 ? `/${parts.join('/')}` : ''
    const docIdParam = documentId ? `?documentId=${encodeURIComponent(documentId)}` : ''
    return firestoreRequest(auth, `${parentPath}/${collectionId}${docIdParam}`, 'POST', { fields })
  },
})

const runQueryAction = createAction({
  name: 'run_query',
  displayName: 'Run Query',
  description: 'Run a structured query against a Firestore collection',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({
      displayName: 'Collection ID',
      description: 'The collection to query (e.g., "users")',
      required: true,
    }),
    parentPath: Property.ShortText({
      displayName: 'Parent Document Path',
      description: 'Parent document path for subcollections (leave empty for root collections)',
      required: false,
    }),
    where: Property.Object({
      displayName: 'Where Filter',
      description: 'Structured query filter (e.g., {"fieldFilter": {"field": {"fieldPath": "status"}, "op": "EQUAL", "value": {"stringValue": "active"}}})',
      required: false,
    }),
    orderBy: Property.Array({
      displayName: 'Order By',
      description: 'Array of ordering objects (e.g., [{"field": {"fieldPath": "createdAt"}, "direction": "DESCENDING"}])',
      required: false,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum number of results to return',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as FirebaseAuth
    const { collectionId, parentPath, where, orderBy, limit } = context.propsValue as unknown as {
      collectionId: string; parentPath?: string; where?: Record<string, unknown>; orderBy?: unknown[]; limit?: number
    }
    const basePath = parentPath ? `/${parentPath}` : ''
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId }],
    }
    if (where) structuredQuery.where = where
    if (orderBy && orderBy.length > 0) structuredQuery.orderBy = orderBy
    if (limit) structuredQuery.limit = limit

    const url = `${getFirestoreBaseUrl(auth.projectId)}${basePath}:runQuery?key=${auth.apiKey}`
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Firestore API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

const deleteDocumentAction = createAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete a document from Firestore',
  requireAuth: true,
  props: {
    documentPath: Property.ShortText({
      displayName: 'Document Path',
      description: 'Full path to the document (e.g., "users/uid123")',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as FirebaseAuth
    const { documentPath } = context.propsValue as unknown as { documentPath: string }
    const url = `${getFirestoreBaseUrl(auth.projectId)}/${documentPath}?key=${auth.apiKey}`
    const response = await fetch(url, { method: 'DELETE' })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Firestore API error (${response.status}): ${error}`)
    }
    return { success: true, deletedDocument: documentPath }
  },
})

export const firebase = createPiece({
  displayName: 'Firebase',
  description: 'Google cloud platform for building web and mobile applications with Firestore database',
  logoUrl: 'https://cdn.activepieces.com/pieces/firebase.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Firebase project credentials',
    required: true,
    props: {
      projectId: Property.ShortText({
        displayName: 'Project ID',
        description: 'Your Firebase project ID (found in Project Settings)',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Your Firebase Web API key (found in Project Settings > General)',
        required: true,
      }),
    },
  }),
  actions: [listDocumentsAction, getDocumentAction, createDocumentAction, runQueryAction, deleteDocumentAction],
  triggers: [],
})
