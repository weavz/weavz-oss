import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QdrantAuthValue = {
  serverAddress?: string
  key?: string
  url?: string
  apiKey?: string
  props?: QdrantAuthValue
}

type QdrantRequestOptions = {
  method?: string
  body?: unknown
  wait?: boolean
}

const qdrantConnectionDescription = `
### Using Qdrant cloud
1. Connect to your [Qdrant cloud account](https://cloud.qdrant.io)
2. Create a new cluster if it's the first time you use Qdrant
3. Go to Data Access Control and create a new API key and copy it
4. Go to clusters, click on the arrow \`>\` and copy the Cluster URL.

### Using self-hosted Qdrant
Try to create your own Qdrant instance using the [documentation guides](https://qdrant.tech/documentation/guides/)
`

export const qdrantAuth = PieceAuth.CustomAuth({
  description: qdrantConnectionDescription,
  props: {
    serverAddress: Property.ShortText({
      displayName: 'Server Address',
      required: true,
      description: 'The URL of the Qdrant instance.',
    }),
    key: PieceAuth.SecretText({
      displayName: 'API KEY',
      required: true,
      description: 'Enter the API key of your Qdrant account',
    }),
  },
  required: true,
})

const collectionName = Property.ShortText({
  displayName: 'Collection Name',
  description: 'The name of the collection needed for this action',
  required: true,
})

const filteringProps = {
  must: Property.Object({
    displayName: 'Must Have',
    description: 'If the point has this property in its payload it will be selected',
    required: false,
  }),
  must_not: Property.Object({
    displayName: 'Must Not Have',
    description: 'If the point has this property in its payload it will not be selected',
    required: false,
  }),
}

const selectPointsProps = {
  getPointsBy: Property.StaticDropdown({
    displayName: 'Choose Points By',
    description: 'The method to use to get the points',
    options: {
      options: [
        { label: 'Ids', value: 'Ids' },
        { label: 'Filtering', value: 'Filtering' },
      ],
    },
    defaultValue: 'Ids',
    required: true,
  }),
  infosToGetPoint: Property.DynamicProperties({
    auth: qdrantAuth,
    displayName: 'By ids or filtering',
    description: 'The infos to select points',
    refreshers: ['getPointsBy'],
    props: async (propsValue) => {
      const { getPointsBy } = propsValue as { getPointsBy?: string }
      if (getPointsBy === 'Ids') {
        return {
          ids: Property.ShortText({
            displayName: 'Ids',
            description: 'The ids of the points to choose',
            required: true,
          }),
        }
      }
      return filteringProps
    },
    required: true,
  }),
}

function normalizeAuth(auth: unknown): { url: string; apiKey?: string } {
  const value = ((auth as QdrantAuthValue | undefined)?.props ?? auth) as QdrantAuthValue | undefined
  const url = value?.serverAddress ?? value?.url
  if (!url) {
    throw new Error('Qdrant server address is required')
  }
  return {
    url: url.replace(/\/$/, ''),
    apiKey: value?.key ?? value?.apiKey,
  }
}

async function qdrantRequest(auth: unknown, path: string, options: QdrantRequestOptions = {}) {
  const { url, apiKey } = normalizeAuth(auth)
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (apiKey) {
    headers['api-key'] = apiKey
  }

  const requestPath = path.startsWith('/') ? path : `/${path}`
  const separator = requestPath.includes('?') ? '&' : '?'
  const waitParam = options.wait ? `${separator}wait=true` : ''
  const response = await fetch(`${url}${requestPath}${waitParam}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })

  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Qdrant API error (${response.status}): ${text}`)
  }
  return payload
}

function unwrapResult<T = unknown>(response: unknown): T {
  if (response && typeof response === 'object' && 'result' in response) {
    return (response as { result: T }).result
  }
  return response as T
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof ArrayBuffer) return new TextDecoder().decode(value)
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
  }
  if (value && typeof value === 'object' && 'data' in value) {
    return toText((value as { data: unknown }).data)
  }
  return JSON.stringify(value)
}

function parseJsonIfPossible(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return trimmed
  if (!['[', '{', '"'].includes(trimmed[0]) && !/^-?\d/.test(trimmed)) {
    return value
  }
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function base64ToBytes(value: string): Uint8Array {
  if (typeof atob !== 'function') {
    throw new Error('Base64 decoding is unavailable in this runtime')
  }
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function decodeEmbeddingString(value: string): number[] {
  const bytes = base64ToBytes(value)
  const view = new Float32Array(bytes.buffer)
  return Array.from(view)
}

function normalizeNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new Error('Embedding must be an array of numbers')
  }
  const numbers = value.map((entry) => Number(entry))
  if (numbers.some((entry) => !Number.isFinite(entry))) {
    throw new Error('Embedding must contain only numbers')
  }
  return numbers
}

function decodeEmbeddings(input: unknown): number[][] {
  let embeddings = parseJsonIfPossible(toText(input))
  embeddings = parseJsonIfPossible(embeddings)

  if (typeof embeddings === 'string') {
    return [decodeEmbeddingString(embeddings)]
  }
  if (!Array.isArray(embeddings) || embeddings.length === 0) {
    throw new Error('Embeddings must contain one element minimum')
  }
  if (typeof embeddings[0] === 'number') {
    return [normalizeNumberArray(embeddings)]
  }
  if (typeof embeddings[0] === 'string') {
    const stringValues = embeddings as string[]
    const numericValues = stringValues.map((entry) => Number(entry))
    if (numericValues.every((entry) => Number.isFinite(entry))) {
      return [numericValues]
    }
    return stringValues.map((entry) => decodeEmbeddingString(entry))
  }
  return embeddings.map((embedding) => normalizeNumberArray(embedding))
}

function parseIds(value: unknown): Array<string | number> {
  const parsed = parseJsonIfPossible(parseJsonIfPossible(value))
  const ids = Array.isArray(parsed) ? parsed : [parsed]
  return ids.filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
}

function filterGroupToConditions(group: unknown): unknown[] {
  if (!group || typeof group !== 'object') return []
  const conditions: unknown[] = []
  for (const [key, rawValue] of Object.entries(group as Record<string, unknown>)) {
    let value = parseJsonIfPossible(rawValue)
    if (typeof value === 'string') {
      value = parseJsonIfPossible(value)
    }
    if (key.toLowerCase() === 'id' || key.toLowerCase() === 'ids') {
      conditions.push({ has_id: Array.isArray(value) ? value : [value] })
    } else if (Array.isArray(value)) {
      conditions.push({ key, match: { any: value } })
    } else {
      conditions.push({ key, match: { value } })
    }
  }
  return conditions
}

function convertToFilter(infosToGetPoint: unknown) {
  const value = infosToGetPoint as { must?: unknown; must_not?: unknown } | undefined
  const must = filterGroupToConditions(value?.must)
  const mustNot = filterGroupToConditions(value?.must_not)
  if (must.length === 0 && mustNot.length === 0) return undefined
  return {
    ...(must.length > 0 ? { must } : {}),
    ...(mustNot.length > 0 ? { must_not: mustNot } : {}),
  }
}

async function collectionExists(auth: unknown, name: string): Promise<boolean> {
  const response = unwrapResult<{ collections?: Array<{ name: string }> }>(
    await qdrantRequest(auth, '/collections')
  )
  return Boolean(response.collections?.some((collection) => collection.name === name))
}

const addPointsToCollection = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'add_points_to_collection',
  displayName: 'Add points to collection',
  description: 'Insert a point (= embedding or vector + other infos) to a specific collection, if the collection does not exist it will be created',
  props: {
    collectionName,
    embeddings: Property.File({
      displayName: 'Embeddings',
      description: 'Embeddings (= vectors) for the points',
      required: true,
    }),
    embeddingsIds: Property.Array({
      displayName: 'Embeddings Ids',
      description: 'The ids of the embeddings for the points. If not provided, the ids will be generated automatically',
      required: false,
    }),
    distance: Property.StaticDropdown({
      displayName: 'Calculation Method of distance',
      description: "The calculation method helps to rank vectors when you want to find the closest points, the method to use depends on the model that's created the embeddings.",
      defaultValue: 'Cosine',
      options: {
        options: [
          { label: 'Cosine', value: 'Cosine' },
          { label: 'Euclidean', value: 'Euclid' },
          { label: 'Dot', value: 'Dot' },
        ],
      },
      required: true,
    }),
    payload: Property.Json({
      displayName: 'Additional Payload',
      description: 'Additional payload to store with every point.',
      required: false,
    }),
    storage: Property.StaticDropdown({
      displayName: 'Storage',
      description: 'Define where points will be stored',
      options: {
        options: [
          { label: 'on Disk', value: 'Disk' },
          { label: 'On Memory', value: 'Memory' },
        ],
      },
      defaultValue: 'Disk',
      required: false,
    }),
  },
  async run({ auth, propsValue }) {
    const embeddings = decodeEmbeddings((propsValue.embeddings as { data: unknown }).data)
    const vectorSize = embeddings[0]?.length
    if (!vectorSize) {
      throw new Error('Embeddings must contain one element minimum')
    }
    for (const embedding of embeddings) {
      if (embedding.length !== vectorSize) {
        throw new Error('Embeddings must have the same length (=number of dimensions)')
      }
    }

    const ids = ((propsValue.embeddingsIds ?? []) as unknown[]).filter((value) => value !== undefined && value !== '')
    if (ids.length > 0 && ids.length !== embeddings.length) {
      throw new Error('The number of embeddings Ids and the number of embeddings must be the same')
    }

    if (!(await collectionExists(auth, propsValue.collectionName))) {
      await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}`, {
        method: 'PUT',
        body: {
          vectors: {
            size: vectorSize,
            distance: propsValue.distance,
            on_disk: propsValue.storage === 'Disk',
          },
          on_disk_payload: propsValue.storage === 'Disk',
        },
      })
    }

    const payload = propsValue.payload ?? {}
    const points = embeddings.map((embedding, index) => ({
      id: ids.length > 0 ? ids[index] : crypto.randomUUID(),
      payload: { ...(payload as Record<string, unknown>) },
      vector: embedding,
    }))

    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points`, {
      method: 'PUT',
      wait: true,
      body: { points },
    }))
  },
})

const collectionList = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'collection_list',
  displayName: 'Get Collection List',
  description: 'Get the list of all the collections of your database',
  props: {},
  async run({ auth }) {
    return unwrapResult(await qdrantRequest(auth, '/collections'))
  },
})

const collectionInfos = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'collection_infos',
  displayName: 'Get Collection Infos',
  description: 'Get all the infos of a specific collection',
  props: { collectionName },
  async run({ auth, propsValue }) {
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}`))
  },
})

const deleteCollection = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'delete_collection',
  displayName: 'Delete Collection',
  description: 'Delete a collection of your database',
  props: { collectionName },
  async run({ auth, propsValue }) {
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}`, {
      method: 'DELETE',
    }))
  },
})

const deletePoints = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'delete_points',
  displayName: 'Delete Points',
  description: 'Delete points of a specific collection',
  props: {
    collectionName,
    ...selectPointsProps,
  },
  async run({ auth, propsValue }) {
    const body = propsValue.getPointsBy === 'Ids'
      ? { points: parseIds((propsValue.infosToGetPoint as Record<string, unknown>).ids) }
      : { filter: convertToFilter(propsValue.infosToGetPoint) }
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points/delete`, {
      method: 'POST',
      wait: true,
      body,
    }))
  },
})

const getPoints = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'get_points',
  displayName: 'Get Points',
  description: 'Get the points of a specific collection',
  props: {
    collectionName,
    ...selectPointsProps,
  },
  async run({ auth, propsValue }) {
    if (propsValue.getPointsBy === 'Ids') {
      return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points`, {
        method: 'POST',
        body: { ids: parseIds((propsValue.infosToGetPoint as Record<string, unknown>).ids) },
      }))
    }
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points/scroll`, {
      method: 'POST',
      body: { filter: convertToFilter(propsValue.infosToGetPoint) },
    }))
  },
})

const searchPoints = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'search_points',
  displayName: 'Search Points',
  description: 'Search for points closest to your given vector (= embedding)',
  props: {
    collectionName,
    vector: Property.File({
      displayName: 'Embedding',
      required: true,
      description: 'The vector (= embedding) you want to search for.',
    }),
    ...filteringProps,
    negativeVector: Property.File({
      displayName: 'Negative Vector',
      required: false,
      description: 'The vector (= embedding) you want to be the farthest.',
    }),
    limitResult: Property.Number({
      displayName: 'Limit Result',
      required: false,
      description: 'The max number of results you want to get.',
      defaultValue: 20,
    }),
  },
  async run({ auth, propsValue }) {
    const vector = decodeEmbeddings((propsValue.vector as { data: unknown }).data)[0]
    const negativeVector = propsValue.negativeVector
      ? decodeEmbeddings((propsValue.negativeVector as { data: unknown }).data)[0]
      : undefined
    if (negativeVector && negativeVector.length !== vector.length) {
      throw new Error('Negative vector must have the same length as the search vector')
    }
    const searchVector = negativeVector
      ? vector.map((value, index) => value * 2 + negativeVector[index])
      : vector
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points/search`, {
      method: 'POST',
      body: {
        vector: searchVector,
        filter: convertToFilter({ must: propsValue.must, must_not: propsValue.must_not }),
        limit: propsValue.limitResult ?? 20,
        with_payload: true,
      },
    }))
  },
})

const createCollectionAction = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a new vector collection in Qdrant',
  props: {
    collectionName,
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
  async run({ auth, propsValue }) {
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}`, {
      method: 'PUT',
      body: {
        vectors: {
          size: propsValue.vectorSize,
          distance: propsValue.distance || 'Cosine',
        },
      },
    }))
  },
})

const upsertPointsAction = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'upsert_points',
  displayName: 'Upsert Points',
  description: 'Insert or update points (vectors with payloads) in a Qdrant collection',
  props: {
    collectionName,
    points: Property.Json({
      displayName: 'Points',
      description: 'Array of points: [{id: 1, vector: [0.1, ...], payload: {...}}, ...]',
      required: true,
    }),
    wait: Property.Checkbox({ displayName: 'Wait', description: 'Wait for the operation to be applied', required: false }),
  },
  async run({ auth, propsValue }) {
    return unwrapResult(await qdrantRequest(auth, `/collections/${encodeURIComponent(propsValue.collectionName)}/points`, {
      method: 'PUT',
      wait: propsValue.wait,
      body: { points: propsValue.points },
    }))
  },
})

const listCollectionsAction = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List all collections in the Qdrant instance',
  props: {},
  async run({ auth }) {
    return unwrapResult(await qdrantRequest(auth, '/collections'))
  },
})

const customApiCallAction = createAction({
  auth: qdrantAuth,
  requireAuth: true,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Qdrant API',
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
  async run({ auth, propsValue }) {
    return qdrantRequest(auth, propsValue.path, {
      method: propsValue.method,
      body: propsValue.body ?? undefined,
    })
  },
})

export const qdrant = createPiece({
  displayName: 'Qdrant',
  description: 'Make any action on your Qdrant vector database',
  auth: qdrantAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/qdrant.png',
  authors: ['ArmanGiau3', 'kishanprmr', 'abuaboud'],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  actions: [
    addPointsToCollection,
    collectionList,
    collectionInfos,
    deleteCollection,
    deletePoints,
    getPoints,
    searchPoints,
    createCollectionAction,
    upsertPointsAction,
    listCollectionsAction,
    customApiCallAction,
  ],
  triggers: [],
})
