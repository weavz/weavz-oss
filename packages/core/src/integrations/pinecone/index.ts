import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function pineconeRequest(apiKey: string, baseUrl: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Api-Key': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Pinecone API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listIndexesAction = createAction({
  name: 'list_indexes',
  displayName: 'List Indexes',
  description: 'List all indexes in your Pinecone project',
  requireAuth: true,
  props: {},
  async run(context) {
    return pineconeRequest(context.auth as unknown as string, 'https://api.pinecone.io', '/indexes', 'GET')
  },
})

const upsertVectorsAction = createAction({
  name: 'upsert_vectors',
  displayName: 'Upsert Vectors',
  description: 'Upsert vectors into a Pinecone index',
  requireAuth: true,
  props: {
    indexHost: Property.ShortText({
      displayName: 'Index Host',
      description: 'The host URL of the index (e.g., my-index-abc123.svc.us-east1-gcp.pinecone.io)',
      required: true,
    }),
    namespace: Property.ShortText({
      displayName: 'Namespace',
      description: 'The namespace to upsert into',
      required: false,
    }),
    vectors: Property.Json({
      displayName: 'Vectors',
      description: 'Array of vectors to upsert: [{"id": "vec1", "values": [0.1, 0.2, ...], "metadata": {...}}]',
      required: true,
    }),
  },
  async run(context) {
    const { indexHost, namespace, vectors } = context.propsValue as unknown as {
      indexHost: string; namespace?: string; vectors: unknown
    }
    const host = indexHost.startsWith('https://') ? indexHost : `https://${indexHost}`
    return pineconeRequest(context.auth as unknown as string, host, '/vectors/upsert', 'POST', {
      vectors,
      ...(namespace && { namespace }),
    })
  },
})

const queryVectorsAction = createAction({
  name: 'query_vectors',
  displayName: 'Query Vectors',
  description: 'Query vectors from a Pinecone index by similarity',
  requireAuth: true,
  props: {
    indexHost: Property.ShortText({
      displayName: 'Index Host',
      description: 'The host URL of the index',
      required: true,
    }),
    namespace: Property.ShortText({
      displayName: 'Namespace',
      description: 'The namespace to query',
      required: false,
    }),
    vector: Property.Json({
      displayName: 'Query Vector',
      description: 'The query vector as an array of floats: [0.1, 0.2, ...]',
      required: true,
    }),
    topK: Property.Number({
      displayName: 'Top K',
      description: 'Number of results to return',
      required: true,
      defaultValue: 10,
    }),
    includeMetadata: Property.Checkbox({
      displayName: 'Include Metadata',
      description: 'Whether to include metadata in results',
      required: false,
      defaultValue: true,
    }),
  },
  async run(context) {
    const { indexHost, namespace, vector, topK, includeMetadata } = context.propsValue as unknown as {
      indexHost: string; namespace?: string; vector: unknown; topK: number; includeMetadata?: boolean
    }
    const host = indexHost.startsWith('https://') ? indexHost : `https://${indexHost}`
    return pineconeRequest(context.auth as unknown as string, host, '/query', 'POST', {
      vector,
      topK,
      includeMetadata: includeMetadata ?? true,
      ...(namespace && { namespace }),
    })
  },
})

const deleteVectorsAction = createAction({
  name: 'delete_vectors',
  displayName: 'Delete Vectors',
  description: 'Delete vectors from a Pinecone index',
  requireAuth: true,
  props: {
    indexHost: Property.ShortText({
      displayName: 'Index Host',
      description: 'The host URL of the index',
      required: true,
    }),
    namespace: Property.ShortText({
      displayName: 'Namespace',
      description: 'The namespace to delete from',
      required: false,
    }),
    ids: Property.Array({
      displayName: 'Vector IDs',
      description: 'IDs of vectors to delete',
      required: false,
    }),
    deleteAll: Property.Checkbox({
      displayName: 'Delete All',
      description: 'Delete all vectors in the namespace',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { indexHost, namespace, ids, deleteAll } = context.propsValue as unknown as {
      indexHost: string; namespace?: string; ids?: string[]; deleteAll?: boolean
    }
    const host = indexHost.startsWith('https://') ? indexHost : `https://${indexHost}`
    return pineconeRequest(context.auth as unknown as string, host, '/vectors/delete', 'POST', {
      ...(ids && ids.length > 0 && { ids }),
      ...(deleteAll && { deleteAll: true }),
      ...(namespace && { namespace }),
    })
  },
})

export const pinecone = createPiece({
  displayName: 'Pinecone',
  description: 'Vector database for building AI applications with similarity search',
  logoUrl: 'https://cdn.activepieces.com/pieces/pinecone.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Pinecone API key',
    required: true,
  }),
  actions: [listIndexesAction, upsertVectorsAction, queryVectorsAction, deleteVectorsAction],
  triggers: [],
})
