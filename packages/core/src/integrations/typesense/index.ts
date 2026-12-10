import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type TypesenseAuth = {
  host: string
  apiKey: string
  props?: TypesenseAuth
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
}

function getAuth(auth: unknown): { host: string; apiKey: string } {
  const value = ((auth as TypesenseAuth | undefined)?.props ?? auth) as TypesenseAuth | undefined
  const host = value?.host?.trim().replace(/\/+$/, '')
  const apiKey = value?.apiKey?.trim()
  if (!host || !apiKey) {
    throw new Error('Typesense host and API key are required.')
  }
  return { host: host.startsWith('http://') || host.startsWith('https://') ? host : `https://${host}`, apiKey }
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${path}${path.includes('?') ? '&' : '?'}${queryString}` : path
}

function parseJsonObject(value: unknown, fieldName: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as Record<string, unknown>
}

function boundedNumber(value: number | undefined, fallback: number, max: number): number {
  const candidate = Number.isFinite(value) ? Number(value) : fallback
  return Math.max(0, Math.min(candidate, max))
}

async function typesenseRequest(authValue: unknown, path: string, options: RequestOptions = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.host}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-TYPESENSE-API-KEY': auth.apiKey,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    throw new Error(`Typesense API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Typesense collections visible to the API key.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    excludeFields: Property.ShortText({
      displayName: 'Exclude Fields',
      description: 'Comma-separated fields to exclude, such as fields.',
      required: false,
    }),
  },
  async run(context) {
    const { limit, offset, excludeFields } = context.propsValue as { limit?: number; offset?: number; excludeFields?: string }
    return typesenseRequest(context.auth, '/collections', {
      query: {
        limit: boundedNumber(limit, 100, 1000),
        offset: boundedNumber(offset, 0, 100000),
        exclude_fields: excludeFields,
      },
    })
  },
})

const searchDocumentsAction = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Search documents in a Typesense collection.',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    q: Property.ShortText({ displayName: 'Query', required: true, defaultValue: '*' }),
    queryBy: Property.ShortText({
      displayName: 'Query By',
      description: 'Comma-separated fields to query, for example title,description.',
      required: true,
    }),
    filterBy: Property.LongText({ displayName: 'Filter By', description: 'Typesense filter_by expression.', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', description: 'Typesense sort_by expression.', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    includeFields: Property.ShortText({ displayName: 'Include Fields', description: 'Comma-separated fields to include.', required: false }),
    excludeFields: Property.ShortText({ displayName: 'Exclude Fields', description: 'Comma-separated fields to exclude.', required: false }),
    facetBy: Property.ShortText({ displayName: 'Facet By', description: 'Comma-separated facet fields.', required: false }),
    vectorQuery: Property.LongText({
      displayName: 'Vector Query',
      description: 'Optional Typesense vector_query expression for vector or hybrid search.',
      required: false,
    }),
  },
  async run(context) {
    const {
      collectionName,
      q,
      queryBy,
      filterBy,
      sortBy,
      perPage,
      page,
      includeFields,
      excludeFields,
      facetBy,
      vectorQuery,
    } = context.propsValue as {
      collectionName: string
      q: string
      queryBy: string
      filterBy?: string
      sortBy?: string
      perPage?: number
      page?: number
      includeFields?: string
      excludeFields?: string
      facetBy?: string
      vectorQuery?: string
    }
    return typesenseRequest(context.auth, `/collections/${encodeURIComponent(collectionName)}/documents/search`, {
      query: {
        q,
        query_by: queryBy,
        filter_by: filterBy,
        sort_by: sortBy,
        per_page: boundedNumber(perPage, 10, 250),
        page: Math.max(1, boundedNumber(page, 1, 100000)),
        include_fields: includeFields,
        exclude_fields: excludeFields,
        facet_by: facetBy,
        vector_query: vectorQuery,
      },
    })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Retrieve a single Typesense document by ID.',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    includeFields: Property.ShortText({ displayName: 'Include Fields', description: 'Comma-separated fields to include.', required: false }),
    excludeFields: Property.ShortText({ displayName: 'Exclude Fields', description: 'Comma-separated fields to exclude.', required: false }),
  },
  async run(context) {
    const { collectionName, documentId, includeFields, excludeFields } = context.propsValue as {
      collectionName: string
      documentId: string
      includeFields?: string
      excludeFields?: string
    }
    return typesenseRequest(context.auth, `/collections/${encodeURIComponent(collectionName)}/documents/${encodeURIComponent(documentId)}`, {
      query: {
        include_fields: includeFields,
        exclude_fields: excludeFields,
      },
    })
  },
})

const upsertDocumentAction = createAction({
  name: 'upsert_document',
  displayName: 'Upsert Document',
  description: 'Create or replace one Typesense document using the document id in the JSON body.',
  requireAuth: true,
  props: {
    collectionName: Property.ShortText({ displayName: 'Collection Name', required: true }),
    document: Property.Json({ displayName: 'Document', description: 'Document JSON object. Include id to control the document ID.', required: true }),
    dirtyValues: Property.StaticDropdown({
      displayName: 'Dirty Values',
      description: 'How Typesense should handle fields that do not match the schema.',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'Reject', value: 'reject' },
          { label: 'Coerce or reject', value: 'coerce_or_reject' },
          { label: 'Coerce or drop', value: 'coerce_or_drop' },
          { label: 'Drop', value: 'drop' },
        ],
      },
      defaultValue: '',
    }),
  },
  async run(context) {
    const { collectionName, document, dirtyValues } = context.propsValue as {
      collectionName: string
      document: unknown
      dirtyValues?: string
    }
    return typesenseRequest(context.auth, `/collections/${encodeURIComponent(collectionName)}/documents`, {
      method: 'POST',
      query: {
        action: 'upsert',
        dirty_values: dirtyValues,
      },
      body: parseJsonObject(document, 'Document'),
    })
  },
})

export const typesense = createPiece({
  displayName: 'Typesense',
  description: 'Open-source search engine for fast keyword, vector, and hybrid search.',
  logoUrl: 'https://weavz.io/integrations/typesense.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Typesense Authentication',
    description: 'Use a Typesense host URL and API key. Search-only keys can search; admin-scoped keys are needed for writes.',
    required: true,
    props: {
      host: Property.ShortText({
        displayName: 'Host',
        description: 'Typesense host URL, for example https://cluster-id.a1.typesense.net.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Typesense API key sent as X-TYPESENSE-API-KEY.',
        required: true,
      }),
    },
  }),
  actions: [listCollectionsAction, searchDocumentsAction, getDocumentAction, upsertDocumentAction],
  triggers: [],
})
