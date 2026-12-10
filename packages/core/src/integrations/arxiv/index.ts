import { XMLParser } from 'fast-xml-parser'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://export.arxiv.org/api/query'
const USER_AGENT = 'weavz-integration/1.0 (https://weavz.io)'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | undefined

const atomParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
})

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(Math.trunc(number), min), max)
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function textValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).replace(/\s+/g, ' ').trim()
  const text = asObject(value)['#text']
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : undefined
}

function numberValue(value: unknown): number {
  const number = Number(textValue(value) ?? 0)
  return Number.isFinite(number) ? number : 0
}

function entryId(idUrl: string | undefined): string | undefined {
  if (!idUrl) return undefined
  const marker = '/abs/'
  const index = idUrl.indexOf(marker)
  return index >= 0 ? idUrl.slice(index + marker.length) : idUrl
}

function parseEntry(entryValue: unknown): Record<string, unknown> {
  const entry = asObject(entryValue)
  const links = asArray(entry.link).map(link => asObject(link))
  const categories = asArray(entry.category).map(category => textValue(asObject(category).term)).filter(Boolean)
  const primaryCategory = textValue(asObject(entry.primary_category).term)
  const id = textValue(entry.id)
  const pdfLink = textValue(links.find(link => link.title === 'pdf' || link.type === 'application/pdf')?.href)
  const htmlLink = textValue(links.find(link => link.rel === 'alternate')?.href) ?? id
  return {
    id: entryId(id),
    idUrl: id,
    title: textValue(entry.title),
    summary: textValue(entry.summary),
    published: textValue(entry.published),
    updated: textValue(entry.updated),
    authors: asArray(entry.author).map(author => textValue(asObject(author).name)).filter(Boolean),
    categories,
    primaryCategory,
    doi: textValue(entry.doi),
    journalRef: textValue(entry.journal_ref),
    comment: textValue(entry.comment),
    links,
    pdfUrl: pdfLink,
    htmlUrl: htmlLink,
  }
}

function parseFeed(xml: string): Record<string, unknown> {
  const parsed = asObject(atomParser.parse(xml))
  const feed = asObject(parsed.feed)
  return {
    title: textValue(feed.title),
    totalResults: numberValue(feed.totalResults),
    startIndex: numberValue(feed.startIndex),
    itemsPerPage: numberValue(feed.itemsPerPage),
    entries: asArray(feed.entry).map(parseEntry),
  }
}

function appendParams(params: URLSearchParams, values: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
}

async function arxivRequest(values: Record<string, QueryValue>): Promise<Record<string, unknown>> {
  const params = new URLSearchParams()
  appendParams(params, values)
  const response = await fetch(`${BASE_URL}?${params.toString()}`, {
    headers: {
      Accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
      'User-Agent': USER_AGENT,
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`arXiv API error (${response.status}): ${text}`)
  return parseFeed(text)
}

function searchQuery(field: string | undefined, query: string): string {
  if (!field || field === 'raw') return query
  return `${field}:${query}`
}

const searchPapersAction = createAction({
  name: 'search_papers',
  displayName: 'Search Papers',
  description: 'Search arXiv paper metadata. Keep page sizes modest to respect arXiv API usage limits.',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', description: 'Search terms or raw arXiv search_query syntax.', required: true }),
    searchField: Property.StaticDropdown({
      displayName: 'Search Field',
      required: false,
      defaultValue: 'all',
      options: {
        options: [
          { label: 'All', value: 'all' },
          { label: 'Title', value: 'ti' },
          { label: 'Author', value: 'au' },
          { label: 'Abstract', value: 'abs' },
          { label: 'Category', value: 'cat' },
          { label: 'Raw search_query', value: 'raw' },
        ],
      },
    }),
    start: Property.Number({ displayName: 'Start', description: 'Zero-based result offset.', required: false, defaultValue: 0 }),
    maxResults: Property.Number({ displayName: 'Max Results', description: 'arXiv supports up to 2000 per slice; smaller pages are recommended.', required: false, defaultValue: 10 }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'relevance',
      options: {
        options: [
          { label: 'Relevance', value: 'relevance' },
          { label: 'Last Updated Date', value: 'lastUpdatedDate' },
          { label: 'Submitted Date', value: 'submittedDate' },
        ],
      },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'descending',
      options: {
        options: [
          { label: 'Descending', value: 'descending' },
          { label: 'Ascending', value: 'ascending' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      searchField?: string
      start?: number
      maxResults?: number
      sortBy?: string
      sortOrder?: string
    }
    return arxivRequest({
      search_query: searchQuery(props.searchField, props.query),
      start: clampInt(props.start, 0, 0, 30000),
      max_results: clampInt(props.maxResults, 10, 1, 2000),
      sortBy: props.sortBy || 'relevance',
      sortOrder: props.sortOrder || 'descending',
    })
  },
})

const getPapersByIdAction = createAction({
  name: 'get_papers_by_id',
  displayName: 'Get Papers by ID',
  description: 'Fetch one or more arXiv records by arXiv ID.',
  requireAuth: false,
  props: {
    ids: Property.LongText({
      displayName: 'arXiv IDs',
      description: 'Comma- or newline-separated arXiv IDs, such as 2201.04234 or cs/0112017.',
      required: true,
    }),
  },
  async run(context) {
    const { ids } = context.propsValue as unknown as { ids: string }
    const idList = ids.split(/[\n,]/).map(id => id.trim()).filter(Boolean).join(',')
    if (!idList) throw new Error('At least one arXiv ID is required.')
    return arxivRequest({ id_list: idList })
  },
})

export const arxiv = createPiece({
  displayName: 'arXiv',
  description: 'Search and retrieve open scholarly paper metadata from arXiv.',
  logoUrl: 'https://info.arxiv.org/brand/index.html',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchPapersAction, getPapersByIdAction],
  triggers: [],
})
