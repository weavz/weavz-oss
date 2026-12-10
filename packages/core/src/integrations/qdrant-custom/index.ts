import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function qdrantRequest(auth: { url: string; apiKey: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.url.replace(/\/$/, '')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (auth.apiKey) {
    headers['api-key'] = auth.apiKey
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Qdrant API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a new vector collection in Qdrant',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    vectorSize: Property.Number({ displayName: 'Vector Size', description: 'Dimension of the vectors', required: true }),
    distance: Property.StaticDropdown({
      displayName: 'Distance Metric',
      required: false,
      defaultValue: 'Cosine',
      options: {
        options: [
          { label: 'Cosine', value: 'Cosine' },
          { label: 'Euclidean', value: 'Euclid' },
          { label: 'Dot Product', value: 'Dot' },
          { label: 'Manhattan', value: 'Manhattan' },
        ],
      },
    }),
  },
  async run(context) {
    const { collectionName, vectorSize, distance } = context.propsValue as unknown as {
      collectionName: string; vectorSize: number; distance?: string
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return qdrantRequest(auth, `/collections/${collectionName}`, 'PUT', {
      vectors: {
        size: vectorSize,
        distance: distance || 'Cosine',
      },
    })
  },
})

const upsertPointsAction = createAction({
  name: 'upsert_points',
  displayName: 'Upsert Points',
  description: 'Insert or update points (vectors with payloads) in a Qdrant collection',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    points: Property.Json({
      displayName: 'Points',
      description: 'Array of points: [{id: 1, vector: [0.1, ...], payload: {...}}, ...]',
      required: true,
    }),
    wait: Property.Checkbox({ displayName: 'Wait', description: 'Wait for the operation to be applied', required: false }),
  },
  async run(context) {
    const { collectionName, points, wait } = context.propsValue as unknown as {
      collectionName: string; points: unknown; wait?: boolean
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    const params = wait ? '?wait=true' : ''
    return qdrantRequest(auth, `/collections/${collectionName}/points${params}`, 'PUT', {
      points,
    })
  },
})

const searchPointsAction = createAction({
  name: 'search_points',
  displayName: 'Search Points',
  description: 'Search for nearest neighbor vectors in a Qdrant collection',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    vector: Property.Json({ displayName: 'Query Vector', description: 'The query vector as an array of floats', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    filter: Property.Json({ displayName: 'Filter', description: 'Optional payload filter as JSON', required: false }),
    withPayload: Property.Checkbox({ displayName: 'With Payload', description: 'Include payload in results', required: false }),
    withVector: Property.Checkbox({ displayName: 'With Vector', description: 'Include vectors in results', required: false }),
    scoreThreshold: Property.Number({ displayName: 'Score Threshold', description: 'Minimum score threshold', required: false }),
  },
  async run(context) {
    const { collectionName, vector, limit, filter, withPayload, withVector, scoreThreshold } = context.propsValue as unknown as {
      collectionName: string; vector: unknown; limit?: number; filter?: Record<string, unknown>; withPayload?: boolean; withVector?: boolean; scoreThreshold?: number
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return qdrantRequest(auth, `/collections/${collectionName}/points/query`, 'POST', {
      query: vector,
      limit: limit ?? 10,
      ...(filter && { filter }),
      with_payload: withPayload ?? true,
      ...(withVector !== undefined && { with_vector: withVector }),
      ...(scoreThreshold !== undefined && { score_threshold: scoreThreshold }),
    })
  },
})

const deletePointsAction = createAction({
  name: 'delete_points',
  displayName: 'Delete Points',
  description: 'Delete points from a Qdrant collection by IDs or filter',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    pointIds: Property.Json({ displayName: 'Point IDs', description: 'Array of point IDs to delete', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Payload filter to select points for deletion', required: false }),
    wait: Property.Checkbox({ displayName: 'Wait', description: 'Wait for the operation to be applied', required: false }),
  },
  async run(context) {
    const { collectionName, pointIds, filter, wait } = context.propsValue as unknown as {
      collectionName: string; pointIds?: unknown; filter?: Record<string, unknown>; wait?: boolean
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    const params = wait ? '?wait=true' : ''
    const body: Record<string, unknown> = {}
    if (pointIds) {
      body.points = pointIds
    } else if (filter) {
      body.filter = filter
    }
    return qdrantRequest(auth, `/collections/${collectionName}/points/delete${params}`, 'POST', body)
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List all collections in the Qdrant instance',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return qdrantRequest(auth, '/collections')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Qdrant API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return qdrantRequest(auth, path, method, body ?? undefined)
  },
})

export const qdrantCustom = createPiece({
  displayName: 'Qdrant',
  description: 'Open-source vector similarity search engine for AI applications',
  logoUrl: 'https://weavz.io/integrations/qdrant-custom.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Qdrant instance credentials',
    required: true,
    props: {
      url: Property.ShortText({ displayName: 'URL', description: 'Your Qdrant instance URL (e.g., https://my-cluster.qdrant.io:6333)', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Qdrant API key', required: true }),
    },
  }),
  actions: [createCollectionAction, upsertPointsAction, searchPointsAction, deletePointsAction, listCollectionsAction, customApiCallAction],
  triggers: [],
})
