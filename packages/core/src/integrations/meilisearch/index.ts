import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type MeilisearchAuth = {
  host: string
  apiKey: string
  props?: MeilisearchAuth
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
}

function getAuth(auth: unknown): { host: string; apiKey: string } {
  const value = ((auth as MeilisearchAuth | undefined)?.props ?? auth) as MeilisearchAuth | undefined
  const host = value?.host?.trim().replace(/\/+$/, '')
  const apiKey = value?.apiKey?.trim()
  if (!host || !apiKey) {
    throw new Error('Meilisearch host and API key are required.')
  }
  return { host: host.startsWith('http://') || host.startsWith('https://') ? host : `https://${host}`, apiKey }
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      params.set(key, value.join(','))
    } else {
      params.set(key, String(value))
    }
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

function parseJsonDocuments(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    throw new Error('Documents are required.')
  }
  if (typeof value !== 'string') return value
  return JSON.parse(value)
}

function csv(value: string | undefined): string[] | undefined {
  const items = value?.split(',').map(item => item.trim()).filter(Boolean)
  return items && items.length > 0 ? items : undefined
}

function boundedNumber(value: number | undefined, fallback: number, max: number): number {
  const candidate = Number.isFinite(value) ? Number(value) : fallback
  return Math.max(0, Math.min(candidate, max))
}

async function meilisearchRequest(authValue: unknown, path: string, options: RequestOptions = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.host}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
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
    throw new Error(`Meilisearch API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listIndexesAction = createAction({
  name: 'list_indexes',
  displayName: 'List Indexes',
  description: 'List Meilisearch indexes with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as { limit?: number; offset?: number }
    return meilisearchRequest(context.auth, '/indexes', {
      query: {
        limit: boundedNumber(limit, 20, 1000),
        offset: boundedNumber(offset, 0, 100000),
      },
    })
  },
})

const searchIndexAction = createAction({
  name: 'search_index',
  displayName: 'Search Index',
  description: 'Search documents in a Meilisearch index.',
  requireAuth: true,
  props: {
    indexUid: Property.ShortText({ displayName: 'Index UID', required: true }),
    q: Property.ShortText({ displayName: 'Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    filter: Property.LongText({ displayName: 'Filter', description: 'Meilisearch filter expression or JSON filter array.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Comma-separated sort expressions, for example price:asc.', required: false }),
    attributesToRetrieve: Property.ShortText({
      displayName: 'Attributes To Retrieve',
      description: 'Comma-separated attributes to return.',
      required: false,
    }),
    attributesToHighlight: Property.ShortText({
      displayName: 'Attributes To Highlight',
      description: 'Comma-separated attributes to highlight.',
      required: false,
    }),
    facets: Property.ShortText({ displayName: 'Facets', description: 'Comma-separated facet attributes.', required: false }),
    searchParameters: Property.Json({
      displayName: 'Additional Search Parameters',
      description: 'Optional extra search parameters as a JSON object.',
      required: false,
    }),
  },
  async run(context) {
    const {
      indexUid,
      q,
      limit,
      offset,
      filter,
      sort,
      attributesToRetrieve,
      attributesToHighlight,
      facets,
      searchParameters,
    } = context.propsValue as {
      indexUid: string
      q?: string
      limit?: number
      offset?: number
      filter?: string
      sort?: string
      attributesToRetrieve?: string
      attributesToHighlight?: string
      facets?: string
      searchParameters?: unknown
    }
    const body: Record<string, unknown> = {
      ...parseJsonObject(searchParameters, 'Additional Search Parameters'),
      q: q ?? '',
      limit: boundedNumber(limit, 20, 1000),
      offset: boundedNumber(offset, 0, 100000),
    }
    if (filter) body.filter = filter
    const sortValues = csv(sort)
    if (sortValues) body.sort = sortValues
    const retrieve = csv(attributesToRetrieve)
    if (retrieve) body.attributesToRetrieve = retrieve
    const highlight = csv(attributesToHighlight)
    if (highlight) body.attributesToHighlight = highlight
    const facetValues = csv(facets)
    if (facetValues) body.facets = facetValues
    return meilisearchRequest(context.auth, `/indexes/${encodeURIComponent(indexUid)}/search`, {
      method: 'POST',
      body,
    })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Retrieve one Meilisearch document by ID.',
  requireAuth: true,
  props: {
    indexUid: Property.ShortText({ displayName: 'Index UID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return.', required: false }),
  },
  async run(context) {
    const { indexUid, documentId, fields } = context.propsValue as { indexUid: string; documentId: string; fields?: string }
    return meilisearchRequest(context.auth, `/indexes/${encodeURIComponent(indexUid)}/documents/${encodeURIComponent(documentId)}`, {
      query: {
        fields,
      },
    })
  },
})

const addOrUpdateDocumentsAction = createAction({
  name: 'add_or_update_documents',
  displayName: 'Add Or Update Documents',
  description: 'Add documents or partially update existing Meilisearch documents.',
  requireAuth: true,
  props: {
    indexUid: Property.ShortText({ displayName: 'Index UID', required: true }),
    documents: Property.Json({
      displayName: 'Documents',
      description: 'A document object or an array of document objects.',
      required: true,
    }),
    primaryKey: Property.ShortText({
      displayName: 'Primary Key',
      description: 'Optional primary key. Can only be set the first time documents are added to an index.',
      required: false,
    }),
  },
  async run(context) {
    const { indexUid, documents, primaryKey } = context.propsValue as { indexUid: string; documents: unknown; primaryKey?: string }
    return meilisearchRequest(context.auth, `/indexes/${encodeURIComponent(indexUid)}/documents`, {
      method: 'PUT',
      query: {
        primaryKey,
      },
      body: parseJsonDocuments(documents),
    })
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get the status of an asynchronous Meilisearch task.',
  requireAuth: true,
  props: {
    taskUid: Property.Number({ displayName: 'Task UID', required: true }),
  },
  async run(context) {
    const { taskUid } = context.propsValue as { taskUid: number }
    return meilisearchRequest(context.auth, `/tasks/${encodeURIComponent(String(taskUid))}`)
  },
})

export const meilisearch = createPiece({
  displayName: 'Meilisearch',
  description: 'Fast open-source search API for indexes, documents, and async search tasks.',
  logoUrl: 'https://weavz.io/integrations/meilisearch.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Meilisearch Authentication',
    description: 'Use a Meilisearch host URL and API key. The API key must have permissions for the actions you enable.',
    required: true,
    props: {
      host: Property.ShortText({
        displayName: 'Host',
        description: 'Meilisearch host URL, for example https://your-project.meilisearch.io.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Meilisearch API key sent in the Authorization bearer header.',
        required: true,
      }),
    },
  }),
  actions: [listIndexesAction, searchIndexAction, getDocumentAction, addOrUpdateDocumentsAction, getTaskAction],
  triggers: [],
})
