import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function chromaRequest(auth: { baseUrl: string; apiKey?: string }, path: string, method: string, body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (auth.apiKey) {
    headers['X-Chroma-Token'] = auth.apiKey
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ChromaDB API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List all collections in the ChromaDB instance',
  requireAuth: true,
  props: {
    tenant: Property.ShortText({ displayName: 'Tenant', required: false, defaultValue: 'default_tenant' }),
    database: Property.ShortText({ displayName: 'Database', required: false, defaultValue: 'default_database' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { tenant, database, limit } = context.propsValue as unknown as { tenant?: string; database?: string; limit?: number }
    const auth = context.auth as unknown as { baseUrl: string; apiKey?: string }
    const t = tenant || 'default_tenant'
    const d = database || 'default_database'
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    return chromaRequest(auth, `/api/v2/tenants/${t}/databases/${d}/collections?${params}`, 'GET')
  },
})

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a new collection in ChromaDB',
  requireAuth: true,
  props: {
    tenant: Property.ShortText({ displayName: 'Tenant', required: false, defaultValue: 'default_tenant' }),
    database: Property.ShortText({ displayName: 'Database', required: false, defaultValue: 'default_database' }),
    name: Property.ShortText({ displayName: 'Collection Name', required: true }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional collection metadata as JSON', required: false }),
  },
  async run(context) {
    const { tenant, database, name, metadata } = context.propsValue as unknown as {
      tenant?: string; database?: string; name: string; metadata?: unknown
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey?: string }
    const t = tenant || 'default_tenant'
    const d = database || 'default_database'
    return chromaRequest(auth, `/api/v2/tenants/${t}/databases/${d}/collections`, 'POST', {
      name,
      ...(metadata != null ? { metadata } : {}),
    })
  },
})

const addDocumentsAction = createAction({
  name: 'add_documents',
  displayName: 'Add Documents',
  description: 'Add documents and embeddings to a ChromaDB collection',
  requireAuth: true,
  props: {
    tenant: Property.ShortText({ displayName: 'Tenant', required: false, defaultValue: 'default_tenant' }),
    database: Property.ShortText({ displayName: 'Database', required: false, defaultValue: 'default_database' }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', description: 'The UUID of the collection', required: true }),
    ids: Property.Json({ displayName: 'IDs', description: 'Array of unique string IDs for each document', required: true }),
    documents: Property.Json({ displayName: 'Documents', description: 'Array of document strings', required: false }),
    embeddings: Property.Json({ displayName: 'Embeddings', description: 'Array of embedding vectors', required: false }),
    metadatas: Property.Json({ displayName: 'Metadatas', description: 'Array of metadata objects for each document', required: false }),
  },
  async run(context) {
    const { tenant, database, collectionId, ids, documents, embeddings, metadatas } = context.propsValue as unknown as {
      tenant?: string; database?: string; collectionId: string; ids: unknown; documents?: unknown; embeddings?: unknown; metadatas?: unknown
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey?: string }
    const t = tenant || 'default_tenant'
    const d = database || 'default_database'
    return chromaRequest(auth, `/api/v2/tenants/${t}/databases/${d}/collections/${collectionId}/add`, 'POST', {
      ids,
      ...(documents != null ? { documents } : {}),
      ...(embeddings != null ? { embeddings } : {}),
      ...(metadatas != null ? { metadatas } : {}),
    })
  },
})

const queryCollectionAction = createAction({
  name: 'query_collection',
  displayName: 'Query Collection',
  description: 'Query a ChromaDB collection by embeddings or documents for nearest neighbors',
  requireAuth: true,
  props: {
    tenant: Property.ShortText({ displayName: 'Tenant', required: false, defaultValue: 'default_tenant' }),
    database: Property.ShortText({ displayName: 'Database', required: false, defaultValue: 'default_database' }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', description: 'The UUID of the collection', required: true }),
    queryEmbeddings: Property.Json({ displayName: 'Query Embeddings', description: 'Array of query embedding vectors', required: true }),
    nResults: Property.Number({ displayName: 'Number of Results', required: false, defaultValue: 10 }),
    where: Property.Json({ displayName: 'Where Filter', description: 'Optional metadata filter as JSON', required: false }),
    include: Property.Json({ displayName: 'Include', description: 'Array of fields to include: ["documents", "metadatas", "distances", "embeddings"]', required: false }),
  },
  async run(context) {
    const { tenant, database, collectionId, queryEmbeddings, nResults, where, include } = context.propsValue as unknown as {
      tenant?: string; database?: string; collectionId: string; queryEmbeddings: unknown; nResults?: number; where?: unknown; include?: unknown
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey?: string }
    const t = tenant || 'default_tenant'
    const d = database || 'default_database'
    return chromaRequest(auth, `/api/v2/tenants/${t}/databases/${d}/collections/${collectionId}/query`, 'POST', {
      query_embeddings: queryEmbeddings,
      n_results: nResults ?? 10,
      ...(where != null ? { where } : {}),
      ...(include != null ? { include } : {}),
    })
  },
})

export const chromadb = createPiece({
  displayName: 'ChromaDB',
  description: 'Open-source AI-native embedding database for building AI applications',
  logoUrl: 'https://cdn.activepieces.com/pieces/chromadb.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your ChromaDB instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your ChromaDB server URL (e.g., http://localhost:8000)', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Optional API key (X-Chroma-Token header)', required: false }),
    },
  }),
  actions: [listCollectionsAction, createCollectionAction, addDocumentsAction, queryCollectionAction],
  triggers: [],
})
