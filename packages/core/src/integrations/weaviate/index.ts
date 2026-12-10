import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function weaviateRequest(auth: { baseUrl: string; apiKey: string }, path: string, method: string, body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}/v1${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Weaviate API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List all collections (classes) in the Weaviate schema',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return weaviateRequest(auth, '/schema', 'GET')
  },
})

const createObjectAction = createAction({
  name: 'create_object',
  displayName: 'Create Object',
  description: 'Create a new data object in a Weaviate collection',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Collection Name', description: 'The name of the collection (class) to add the object to', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'The object properties as a JSON object', required: true }),
    vector: Property.Json({ displayName: 'Vector', description: 'Optional vector embedding as an array of floats', required: false }),
  },
  async run(context) {
    const { className, properties, vector } = context.propsValue as unknown as {
      className: string; properties: unknown; vector?: unknown
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return weaviateRequest(auth, '/objects', 'POST', {
      class: className,
      properties,
      ...(vector != null ? { vector } : {}),
    })
  },
})

const getObjectAction = createAction({
  name: 'get_object',
  displayName: 'Get Object',
  description: 'Get a specific object by its collection name and UUID',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Collection Name', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', description: 'The UUID of the object', required: true }),
  },
  async run(context) {
    const { className, objectId } = context.propsValue as unknown as { className: string; objectId: string }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    return weaviateRequest(auth, `/objects/${className}/${objectId}`, 'GET')
  },
})

const searchObjectsAction = createAction({
  name: 'search_objects',
  displayName: 'Search Objects',
  description: 'Search objects using a nearVector query via the GraphQL API',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Collection Name', required: true }),
    vector: Property.Json({ displayName: 'Vector', description: 'The query vector as an array of floats', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated list of property fields to return', required: true }),
  },
  async run(context) {
    const { className, vector, limit, fields } = context.propsValue as unknown as {
      className: string; vector: unknown; limit?: number; fields: string
    }
    const auth = context.auth as unknown as { baseUrl: string; apiKey: string }
    const fieldList = fields.split(',').map(f => f.trim()).join(' ')
    const graphql = {
      query: `{ Get { ${className}( nearVector: { vector: ${JSON.stringify(vector)} } limit: ${limit ?? 10} ) { ${fieldList} _additional { id distance } } } }`,
    }
    const baseUrl = auth.baseUrl.replace(/\/$/, '')
    const response = await fetch(`${baseUrl}/v1/graphql`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${auth.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(graphql),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Weaviate API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

export const weaviate = createPiece({
  displayName: 'Weaviate',
  description: 'Open-source vector database for AI-native applications',
  logoUrl: 'https://cdn.activepieces.com/pieces/weaviate.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Weaviate instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Weaviate instance URL (e.g., https://my-cluster.weaviate.network)', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Weaviate API key', required: true }),
    },
  }),
  actions: [listCollectionsAction, createObjectAction, getObjectAction, searchObjectsAction],
  triggers: [],
})
