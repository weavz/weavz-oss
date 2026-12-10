import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type MongoDBAuth = {
  appId: string
  apiKey: string
  clusterName: string
  databaseName: string
}

function getBaseUrl(appId: string): string {
  return `https://data.mongodb-api.com/app/${appId}/endpoint/data/v1`
}

async function mongoRequest(auth: MongoDBAuth, action: string, body: Record<string, unknown>) {
  const response = await fetch(`${getBaseUrl(auth.appId)}/action/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': auth.apiKey,
    },
    body: JSON.stringify({
      dataSource: auth.clusterName,
      database: auth.databaseName,
      ...body,
    }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`MongoDB Data API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function parseJson(value: unknown, fieldName: string): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${fieldName} must be valid JSON`)
    }
  }
  return value ?? {}
}

const findDocumentsAction = createAction({
  name: 'find_documents',
  displayName: 'Find Documents',
  description: 'Find multiple documents matching a filter in a collection',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'MongoDB query filter (e.g., {"status": "active"})', required: false }),
    projection: Property.Json({ displayName: 'Projection', description: 'Fields to include/exclude (e.g., {"name": 1})', required: false }),
    sort: Property.Json({ displayName: 'Sort', description: 'Sort order (e.g., {"createdAt": -1})', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum documents to return', required: false }),
    skip: Property.Number({ displayName: 'Skip', description: 'Number of documents to skip', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter, projection, sort, limit, skip } = context.propsValue as unknown as {
      collection: string; database?: string; filter?: unknown; projection?: unknown; sort?: unknown; limit?: number; skip?: number
    }
    const body: Record<string, unknown> = { collection }
    if (database) body.database = database
    if (filter) body.filter = parseJson(filter, 'Filter')
    if (projection) body.projection = parseJson(projection, 'Projection')
    if (sort) body.sort = parseJson(sort, 'Sort')
    if (limit) body.limit = limit
    if (skip) body.skip = skip
    return mongoRequest(auth, 'find', body)
  },
})

const findOneAction = createAction({
  name: 'find_one',
  displayName: 'Find One Document',
  description: 'Find a single document matching a filter in a collection',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'MongoDB query filter (e.g., {"email": "test@example.com"})', required: true }),
    projection: Property.Json({ displayName: 'Projection', description: 'Fields to include/exclude', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter, projection } = context.propsValue as unknown as {
      collection: string; database?: string; filter: unknown; projection?: unknown
    }
    const body: Record<string, unknown> = { collection, filter: parseJson(filter, 'Filter') }
    if (database) body.database = database
    if (projection) body.projection = parseJson(projection, 'Projection')
    return mongoRequest(auth, 'findOne', body)
  },
})

const insertOneAction = createAction({
  name: 'insert_one',
  displayName: 'Insert One Document',
  description: 'Insert a single document into a collection',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    document: Property.Json({ displayName: 'Document', description: 'The document to insert as JSON', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, document } = context.propsValue as unknown as {
      collection: string; database?: string; document: unknown
    }
    const body: Record<string, unknown> = { collection, document: parseJson(document, 'Document') }
    if (database) body.database = database
    return mongoRequest(auth, 'insertOne', body)
  },
})

const insertManyAction = createAction({
  name: 'insert_many',
  displayName: 'Insert Many Documents',
  description: 'Insert multiple documents into a collection',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    documents: Property.Json({ displayName: 'Documents', description: 'Array of documents to insert', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, documents } = context.propsValue as unknown as {
      collection: string; database?: string; documents: unknown
    }
    const body: Record<string, unknown> = { collection, documents: parseJson(documents, 'Documents') }
    if (database) body.database = database
    return mongoRequest(auth, 'insertMany', body)
  },
})

const updateOneAction = createAction({
  name: 'update_one',
  displayName: 'Update One Document',
  description: 'Update a single document matching a filter',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Query filter to match the document', required: true }),
    update: Property.Json({ displayName: 'Update', description: 'Update operations (e.g., {"$set": {"name": "new"}})', required: true }),
    upsert: Property.Checkbox({ displayName: 'Upsert', description: 'Insert if no document matches', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter, update, upsert } = context.propsValue as unknown as {
      collection: string; database?: string; filter: unknown; update: unknown; upsert?: boolean
    }
    const body: Record<string, unknown> = {
      collection,
      filter: parseJson(filter, 'Filter'),
      update: parseJson(update, 'Update'),
    }
    if (database) body.database = database
    if (upsert) body.upsert = true
    return mongoRequest(auth, 'updateOne', body)
  },
})

const updateManyAction = createAction({
  name: 'update_many',
  displayName: 'Update Many Documents',
  description: 'Update all documents matching a filter',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Query filter to match documents', required: true }),
    update: Property.Json({ displayName: 'Update', description: 'Update operations (e.g., {"$set": {"status": "archived"}})', required: true }),
    upsert: Property.Checkbox({ displayName: 'Upsert', description: 'Insert if no documents match', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter, update, upsert } = context.propsValue as unknown as {
      collection: string; database?: string; filter: unknown; update: unknown; upsert?: boolean
    }
    const body: Record<string, unknown> = {
      collection,
      filter: parseJson(filter, 'Filter'),
      update: parseJson(update, 'Update'),
    }
    if (database) body.database = database
    if (upsert) body.upsert = true
    return mongoRequest(auth, 'updateMany', body)
  },
})

const deleteOneAction = createAction({
  name: 'delete_one',
  displayName: 'Delete One Document',
  description: 'Delete a single document matching a filter',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Query filter to match the document to delete', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter } = context.propsValue as unknown as {
      collection: string; database?: string; filter: unknown
    }
    const body: Record<string, unknown> = { collection, filter: parseJson(filter, 'Filter') }
    if (database) body.database = database
    return mongoRequest(auth, 'deleteOne', body)
  },
})

const deleteManyAction = createAction({
  name: 'delete_many',
  displayName: 'Delete Many Documents',
  description: 'Delete all documents matching a filter',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    filter: Property.Json({ displayName: 'Filter', description: 'Query filter to match documents to delete', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, filter } = context.propsValue as unknown as {
      collection: string; database?: string; filter: unknown
    }
    const body: Record<string, unknown> = { collection, filter: parseJson(filter, 'Filter') }
    if (database) body.database = database
    return mongoRequest(auth, 'deleteMany', body)
  },
})

const aggregateAction = createAction({
  name: 'aggregate',
  displayName: 'Aggregate',
  description: 'Run an aggregation pipeline on a collection',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    pipeline: Property.Json({ displayName: 'Pipeline', description: 'Aggregation pipeline as JSON array (e.g., [{"$match": {"status": "active"}}, {"$group": {"_id": "$category"}}])', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { collection, database, pipeline } = context.propsValue as unknown as {
      collection: string; database?: string; pipeline: unknown
    }
    const body: Record<string, unknown> = { collection, pipeline: parseJson(pipeline, 'Pipeline') }
    if (database) body.database = database
    return mongoRequest(auth, 'aggregate', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the MongoDB Atlas Data API',
  requireAuth: true,
  props: {
    action: Property.ShortText({ displayName: 'Action', description: 'The Data API action name (e.g., findOne, insertOne)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body as JSON (collection, filter, etc.)', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as MongoDBAuth
    const { action, body } = context.propsValue as unknown as { action: string; body: unknown }
    return mongoRequest(auth, action, parseJson(body, 'Body') as Record<string, unknown>)
  },
})

export const mongodb = createPiece({
  displayName: 'MongoDB',
  description: 'NoSQL document database — query, insert, update, and delete documents via the Atlas Data API',
  logoUrl: 'https://weavz.io/integrations/mongodb.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your MongoDB Atlas Data API credentials',
    required: true,
    props: {
      appId: Property.ShortText({
        displayName: 'App ID',
        description: 'Atlas App Services App ID (found in App Services > App Settings)',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Data API key for authentication',
        required: true,
      }),
      clusterName: Property.ShortText({
        displayName: 'Cluster Name',
        description: 'MongoDB cluster name (e.g., Cluster0)',
        required: true,
      }),
      databaseName: Property.ShortText({
        displayName: 'Database Name',
        description: 'Default database name',
        required: true,
      }),
    },
  }),
  actions: [
    findDocumentsAction,
    findOneAction,
    insertOneAction,
    insertManyAction,
    updateOneAction,
    updateManyAction,
    deleteOneAction,
    deleteManyAction,
    aggregateAction,
    customApiCallAction,
  ],
  triggers: [],
})
