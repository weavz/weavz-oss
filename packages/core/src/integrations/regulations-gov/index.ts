import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.regulations.gov/v4'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Regulations.gov API key from api.data.gov. Sent with the X-Api-Key header.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

async function regulationsRequest(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      'X-Api-Key': secretTextValue(authValue, 'Regulations.gov API key'),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Regulations.gov API error (${response.status}): ${text || response.statusText}`)
  return data
}

function dataRows(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).data
  return Array.isArray(value) ? value as JsonObject[] : []
}

function rowKey(row: JsonObject): string {
  return String(row.id ?? '')
}

const searchDocumentsAction = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Search Regulations.gov documents using v4 document filters.',
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    agencyId: Property.ShortText({ displayName: 'Agency ID', required: false }),
    docketId: Property.ShortText({ displayName: 'Docket ID', required: false }),
    documentType: Property.ShortText({ displayName: 'Document Type', required: false }),
    postedDateFrom: Property.ShortText({ displayName: 'Posted Date From', description: 'YYYY-MM-DD.', required: false }),
    postedDateTo: Property.ShortText({ displayName: 'Posted Date To', description: 'YYYY-MM-DD.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: '-postedDate' }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return regulationsRequest(context.auth, '/documents', clean({
      'filter[searchTerm]': props.searchTerm,
      'filter[agencyId]': props.agencyId,
      'filter[docketId]': props.docketId,
      'filter[documentType]': props.documentType,
      'filter[postedDate][ge]': props.postedDateFrom,
      'filter[postedDate][le]': props.postedDateTo,
      sort: props.sort ?? '-postedDate',
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber ?? 1,
    }))
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get one Regulations.gov document by ID.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    include: Property.ShortText({ displayName: 'Include', description: 'Optional related resources to include, such as attachments.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return regulationsRequest(context.auth, `/documents/${encodeURIComponent(String(props.documentId))}`, clean({ include: props.include }))
  },
})

const searchDocketsAction = createAction({
  name: 'search_dockets',
  displayName: 'Search Dockets',
  description: 'Search Regulations.gov dockets by term, agency, or docket type.',
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    agencyId: Property.ShortText({ displayName: 'Agency ID', required: false }),
    docketType: Property.ShortText({ displayName: 'Docket Type', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return regulationsRequest(context.auth, '/dockets', clean({
      'filter[searchTerm]': props.searchTerm,
      'filter[agencyId]': props.agencyId,
      'filter[docketType]': props.docketType,
      sort: props.sort,
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber ?? 1,
    }))
  },
})

const getDocketAction = createAction({
  name: 'get_docket',
  displayName: 'Get Docket',
  description: 'Get one Regulations.gov docket by ID.',
  requireAuth: true,
  props: {
    docketId: Property.ShortText({ displayName: 'Docket ID', required: true }),
  },
  async run(context) {
    return regulationsRequest(context.auth, `/dockets/${encodeURIComponent(String((context.propsValue as JsonObject).docketId))}`)
  },
})

const searchCommentsAction = createAction({
  name: 'search_comments',
  displayName: 'Search Comments',
  description: 'Search Regulations.gov public comments by docket, document, agency, or posted date.',
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    agencyId: Property.ShortText({ displayName: 'Agency ID', required: false }),
    docketId: Property.ShortText({ displayName: 'Docket ID', required: false }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: false }),
    postedDateFrom: Property.ShortText({ displayName: 'Posted Date From', description: 'YYYY-MM-DD.', required: false }),
    postedDateTo: Property.ShortText({ displayName: 'Posted Date To', description: 'YYYY-MM-DD.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return regulationsRequest(context.auth, '/comments', clean({
      'filter[searchTerm]': props.searchTerm,
      'filter[agencyId]': props.agencyId,
      'filter[docketId]': props.docketId,
      'filter[documentId]': props.documentId,
      'filter[postedDate][ge]': props.postedDateFrom,
      'filter[postedDate][le]': props.postedDateTo,
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber ?? 1,
    }))
  },
})

const newDocumentTrigger = createTrigger({
  name: 'new_document',
  displayName: 'New Document',
  description: 'Triggers when a new Regulations.gov document ID appears for a configured search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    agencyId: Property.ShortText({ displayName: 'Agency ID', required: false }),
    docketId: Property.ShortText({ displayName: 'Docket ID', required: false }),
    documentType: Property.ShortText({ displayName: 'Document Type', required: false }),
    postedDateFrom: Property.ShortText({ displayName: 'Posted Date From', description: 'YYYY-MM-DD.', required: false }),
  },
  sampleData: { id: 'EPA-HQ-OAR-2026-0001-0001', type: 'documents' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await regulationsRequest(context.auth, '/documents', clean({
      'filter[searchTerm]': props.searchTerm,
      'filter[agencyId]': props.agencyId,
      'filter[docketId]': props.docketId,
      'filter[documentType]': props.documentType,
      'filter[postedDate][ge]': props.postedDateFrom,
      sort: '-postedDate',
      'page[size]': 100,
    }))
    await context.store.put('seenIds', dataRows(data).map(rowKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await regulationsRequest(context.auth, '/documents', clean({
      'filter[searchTerm]': props.searchTerm,
      'filter[agencyId]': props.agencyId,
      'filter[docketId]': props.docketId,
      'filter[documentType]': props.documentType,
      'filter[postedDate][ge]': props.postedDateFrom,
      sort: '-postedDate',
      'page[size]': 100,
    }))
    const rows = dataRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = rows.map(rowKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return rows.filter(row => !seen.has(rowKey(row)))
  },
})

export const regulationsGov = createPiece({
  displayName: 'Regulations.gov',
  description: 'Search Regulations.gov rulemaking documents, dockets, and public comments.',
  logoUrl: 'https://weavz.io/integrations/regulations-gov.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchDocumentsAction, getDocumentAction, searchDocketsAction, getDocketAction, searchCommentsAction],
  triggers: [newDocumentTrigger],
})
