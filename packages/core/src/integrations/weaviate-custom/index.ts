import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function weaviateCustomRequest(auth: { url: string; apiKey: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.url.replace(/\/$/, '')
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

const createClassAction = createAction({
  name: 'create_class',
  displayName: 'Create Class',
  description: 'Create a new collection (class) in the Weaviate schema',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Class Name', description: 'Name for the new collection (must start with uppercase)', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    properties: Property.Json({
      displayName: 'Properties',
      description: 'Array of property definitions: [{name: "title", dataType: ["text"]}, ...]',
      required: false,
    }),
    vectorizer: Property.ShortText({ displayName: 'Vectorizer', description: 'Module name (e.g., text2vec-openai)', required: false }),
  },
  async run(context) {
    const { className, description, properties, vectorizer } = context.propsValue as unknown as {
      className: string; description?: string; properties?: unknown; vectorizer?: string
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return weaviateCustomRequest(auth, '/schema', 'POST', {
      class: className,
      ...(description != null ? { description } : {}),
      ...(properties != null ? { properties } : {}),
      ...(vectorizer != null ? { vectorizer } : {}),
    })
  },
})

const addObjectsAction = createAction({
  name: 'add_objects',
  displayName: 'Add Objects',
  description: 'Add data objects to a Weaviate collection',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Class Name', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'Object properties as JSON', required: true }),
    vector: Property.Json({ displayName: 'Vector', description: 'Optional vector embedding as array of floats', required: false }),
    id: Property.ShortText({ displayName: 'ID', description: 'Optional UUID for the object', required: false }),
  },
  async run(context) {
    const { className, properties, vector, id } = context.propsValue as unknown as {
      className: string; properties: unknown; vector?: unknown; id?: string
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return weaviateCustomRequest(auth, '/objects', 'POST', {
      class: className,
      properties,
      ...(vector != null ? { vector } : {}),
      ...(id != null ? { id } : {}),
    })
  },
})

const searchObjectsAction = createAction({
  name: 'search_objects',
  displayName: 'Search Objects',
  description: 'Search objects using a GraphQL query via the Weaviate GraphQL endpoint',
  requireAuth: true,
  props: {
    className: Property.ShortText({ displayName: 'Class Name', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated property fields to return', required: true }),
    nearVector: Property.Json({ displayName: 'Near Vector', description: 'Query vector as array of floats (for vector search)', required: false }),
    nearText: Property.Json({ displayName: 'Near Text', description: 'Text concepts for semantic search: {"concepts": ["example"]}', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    where: Property.Json({ displayName: 'Where Filter', description: 'Filter object as JSON', required: false }),
  },
  async run(context) {
    const { className, fields, nearVector, nearText, limit, where } = context.propsValue as unknown as {
      className: string; fields: string; nearVector?: unknown; nearText?: Record<string, unknown>; limit?: number; where?: Record<string, unknown>
    }
    const auth = context.auth as unknown as { url: string; apiKey: string }
    const fieldList = fields.split(',').map(f => f.trim()).join(' ')
    const parts: string[] = []
    if (nearVector) {
      parts.push(`nearVector: { vector: ${JSON.stringify(nearVector)} }`)
    }
    if (nearText) {
      const concepts = (nearText.concepts as string[]) || []
      parts.push(`nearText: { concepts: ${JSON.stringify(concepts)} }`)
    }
    if (where) {
      parts.push(`where: ${JSON.stringify(where).replace(/"([^"]+)":/g, '$1:')}`)
    }
    parts.push(`limit: ${limit ?? 10}`)
    const query = `{ Get { ${className}(${parts.join(', ')}) { ${fieldList} _additional { id distance certainty } } } }`
    const baseUrl = auth.url.replace(/\/$/, '')
    const response = await fetch(`${baseUrl}/v1/graphql`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${auth.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Weaviate API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List all collections (classes) in the Weaviate schema',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { url: string; apiKey: string }
    return weaviateCustomRequest(auth, '/schema')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Weaviate REST API',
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
    return weaviateCustomRequest(auth, path, method, body ?? undefined)
  },
})

export const weaviateCustom = createPiece({
  displayName: 'Weaviate (Custom)',
  description: 'Open-source vector database for AI-native applications with custom instance support',
  logoUrl: 'https://weavz.io/integrations/weaviate-custom.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Weaviate instance credentials',
    required: true,
    props: {
      url: Property.ShortText({ displayName: 'URL', description: 'Your Weaviate instance URL (e.g., https://my-cluster.weaviate.network)', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Weaviate API key', required: true }),
    },
  }),
  actions: [createClassAction, addObjectsAction, searchObjectsAction, listClassesAction, customApiCallAction],
  triggers: [],
})
