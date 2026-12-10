import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AlgoliaAuth = {
  applicationId: string
  apiKey: string
  props?: AlgoliaAuth
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
}

function getAuth(auth: unknown): { applicationId: string; apiKey: string } {
  const value = ((auth as AlgoliaAuth | undefined)?.props ?? auth) as AlgoliaAuth | undefined
  const applicationId = value?.applicationId?.trim()
  const apiKey = value?.apiKey?.trim()
  if (!applicationId || !apiKey) {
    throw new Error('Algolia application ID and API key are required.')
  }
  return { applicationId, apiKey }
}

function addQuery(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    addQuery(params, key, value)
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

function parseJsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON array.`)
  }
  return parsed
}

function csv(value: string | undefined): string[] | undefined {
  const items = value?.split(',').map(item => item.trim()).filter(Boolean)
  return items && items.length > 0 ? items : undefined
}

function boundedNumber(value: number | undefined, fallback: number, max: number): number {
  const candidate = Number.isFinite(value) ? Number(value) : fallback
  return Math.max(0, Math.min(candidate, max))
}

async function algoliaRequest(authValue: unknown, path: string, options: RequestOptions = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`https://${auth.applicationId}.algolia.net${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-algolia-application-id': auth.applicationId,
      'x-algolia-api-key': auth.apiKey,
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
    throw new Error(`Algolia API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listIndexesAction = createAction({
  name: 'list_indexes',
  displayName: 'List Indexes',
  description: 'List Algolia indexes visible to the API key.',
  requireAuth: true,
  props: {
    hitsPerPage: Property.Number({
      displayName: 'Hits Per Page',
      description: 'Maximum indexes to return per page.',
      required: false,
      defaultValue: 100,
    }),
    page: Property.Number({
      displayName: 'Page',
      description: 'Zero-based page number.',
      required: false,
      defaultValue: 0,
    }),
  },
  async run(context) {
    const { hitsPerPage, page } = context.propsValue as { hitsPerPage?: number; page?: number }
    return algoliaRequest(context.auth, '/1/indexes', {
      query: {
        hitsPerPage: boundedNumber(hitsPerPage, 100, 1000),
        page: boundedNumber(page, 0, 100000),
      },
    })
  },
})

const searchIndexAction = createAction({
  name: 'search_index',
  displayName: 'Search Index',
  description: 'Search a single Algolia index and return matching hits.',
  requireAuth: true,
  props: {
    indexName: Property.ShortText({ displayName: 'Index Name', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    hitsPerPage: Property.Number({ displayName: 'Hits Per Page', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    filters: Property.LongText({ displayName: 'Filters', description: 'Algolia filter expression.', required: false }),
    attributesToRetrieve: Property.ShortText({
      displayName: 'Attributes To Retrieve',
      description: 'Comma-separated attributes to include.',
      required: false,
    }),
    facets: Property.ShortText({ displayName: 'Facets', description: 'Comma-separated facet attributes.', required: false }),
    facetFilters: Property.Json({ displayName: 'Facet Filters', description: 'Optional Algolia facetFilters array.', required: false }),
    searchParameters: Property.Json({
      displayName: 'Additional Search Parameters',
      description: 'Optional extra Search API parameters as a JSON object.',
      required: false,
    }),
  },
  async run(context) {
    const {
      indexName,
      query,
      hitsPerPage,
      page,
      filters,
      attributesToRetrieve,
      facets,
      facetFilters,
      searchParameters,
    } = context.propsValue as {
      indexName: string
      query?: string
      hitsPerPage?: number
      page?: number
      filters?: string
      attributesToRetrieve?: string
      facets?: string
      facetFilters?: unknown
      searchParameters?: unknown
    }
    const body: Record<string, unknown> = {
      ...parseJsonObject(searchParameters, 'Additional Search Parameters'),
      query: query ?? '',
      hitsPerPage: boundedNumber(hitsPerPage, 10, 1000),
      page: boundedNumber(page, 0, 100000),
    }
    if (filters) body.filters = filters
    const attributes = csv(attributesToRetrieve)
    if (attributes) body.attributesToRetrieve = attributes
    const facetNames = csv(facets)
    if (facetNames) body.facets = facetNames
    const parsedFacetFilters = parseJsonArray(facetFilters, 'Facet Filters')
    if (parsedFacetFilters) body.facetFilters = parsedFacetFilters
    return algoliaRequest(context.auth, `/1/indexes/${encodeURIComponent(indexName)}/query`, {
      method: 'POST',
      body,
    })
  },
})

const browseRecordsAction = createAction({
  name: 'browse_records',
  displayName: 'Browse Records',
  description: 'Browse matching Algolia records with a cursor for export-style pagination.',
  requireAuth: true,
  props: {
    indexName: Property.ShortText({ displayName: 'Index Name', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    hitsPerPage: Property.Number({ displayName: 'Hits Per Page', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from a previous browse response.', required: false }),
    filters: Property.LongText({ displayName: 'Filters', description: 'Algolia filter expression.', required: false }),
    attributesToRetrieve: Property.ShortText({
      displayName: 'Attributes To Retrieve',
      description: 'Comma-separated attributes to include.',
      required: false,
    }),
  },
  async run(context) {
    const { indexName, query, hitsPerPage, cursor, filters, attributesToRetrieve } = context.propsValue as {
      indexName: string
      query?: string
      hitsPerPage?: number
      cursor?: string
      filters?: string
      attributesToRetrieve?: string
    }
    const body: Record<string, unknown> = {
      query: query ?? '',
      hitsPerPage: boundedNumber(hitsPerPage, 100, 1000),
    }
    if (cursor) body.cursor = cursor
    if (filters) body.filters = filters
    const attributes = csv(attributesToRetrieve)
    if (attributes) body.attributesToRetrieve = attributes
    return algoliaRequest(context.auth, `/1/indexes/${encodeURIComponent(indexName)}/browse`, {
      method: 'POST',
      body,
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Retrieve a single Algolia record by object ID.',
  requireAuth: true,
  props: {
    indexName: Property.ShortText({ displayName: 'Index Name', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    attributesToRetrieve: Property.ShortText({
      displayName: 'Attributes To Retrieve',
      description: 'Comma-separated attributes to include.',
      required: false,
    }),
  },
  async run(context) {
    const { indexName, objectId, attributesToRetrieve } = context.propsValue as {
      indexName: string
      objectId: string
      attributesToRetrieve?: string
    }
    const attributes = csv(attributesToRetrieve)
    return algoliaRequest(context.auth, `/1/indexes/${encodeURIComponent(indexName)}/${encodeURIComponent(objectId)}`, {
      query: attributes ? { attributesToRetrieve: attributes.join(',') } : undefined,
    })
  },
})

const saveRecordAction = createAction({
  name: 'save_record',
  displayName: 'Save Record',
  description: 'Add or replace one Algolia record with an explicit object ID.',
  requireAuth: true,
  props: {
    indexName: Property.ShortText({ displayName: 'Index Name', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    record: Property.Json({ displayName: 'Record', description: 'Record JSON object to store.', required: true }),
  },
  async run(context) {
    const { indexName, objectId, record } = context.propsValue as { indexName: string; objectId: string; record: unknown }
    return algoliaRequest(context.auth, `/1/indexes/${encodeURIComponent(indexName)}/${encodeURIComponent(objectId)}`, {
      method: 'PUT',
      body: parseJsonObject(record, 'Record'),
    })
  },
})

export const algolia = createPiece({
  displayName: 'Algolia',
  description: 'Hosted search API for indexes and records.',
  logoUrl: 'https://weavz.io/integrations/algolia.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Algolia Authentication',
    description: 'Use an Algolia application ID and API key with the ACLs required by the actions you enable.',
    required: true,
    props: {
      applicationId: Property.ShortText({
        displayName: 'Application ID',
        description: 'Your Algolia application ID.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Algolia API key with search, listIndexes, and addObject ACLs as needed.',
        required: true,
      }),
    },
  }),
  actions: [listIndexesAction, searchIndexAction, browseRecordsAction, getRecordAction, saveRecordAction],
  triggers: [],
})
