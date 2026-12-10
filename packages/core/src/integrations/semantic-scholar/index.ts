import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.semanticscholar.org/graph/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function semanticScholarRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Semantic Scholar API error (${response.status}): ${text || response.statusText}`)
  return data
}

const paperFields = 'paperId,externalIds,url,title,abstract,venue,year,publicationDate,authors,citationCount,referenceCount,influentialCitationCount,isOpenAccess,openAccessPdf,fieldsOfStudy'
const authorFields = 'authorId,name,url,affiliations,paperCount,citationCount,hIndex'

const searchPapersAction = createAction({
  name: 'search_papers',
  displayName: 'Search Papers',
  description: 'Search Semantic Scholar Academic Graph papers by relevance.',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    fields: Property.LongText({ displayName: 'Fields', description: 'Comma-separated Semantic Scholar paper fields.', required: false, defaultValue: paperFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return semanticScholarRequest('/paper/search', {
      query: props.query,
      fields: props.fields || paperFields,
      limit: props.limit ?? 10,
      offset: props.offset,
    })
  },
})

const bulkSearchPapersAction = createAction({
  name: 'bulk_search_papers',
  displayName: 'Bulk Search Papers',
  description: 'Use Semantic Scholar bulk paper search for larger result windows and publication-date sorting.',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: paperFields }),
    publicationDateOrYear: Property.ShortText({ displayName: 'Publication Date or Year Filter', description: 'Optional Semantic Scholar filter such as 2024 or 2024-01-01:2024-12-31.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: publicationDate:desc or citationCount:desc.', required: false, defaultValue: 'publicationDate:desc' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    token: Property.ShortText({ displayName: 'Continuation Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return semanticScholarRequest('/paper/search/bulk', {
      query: props.query,
      fields: props.fields || paperFields,
      publicationDateOrYear: props.publicationDateOrYear,
      sort: props.sort || 'publicationDate:desc',
      limit: props.limit ?? 25,
      token: props.token,
    })
  },
})

const getPaperAction = createAction({
  name: 'get_paper',
  displayName: 'Get Paper',
  description: 'Get one Semantic Scholar paper by paper ID, DOI, Corpus ID, arXiv ID, PubMed ID, or URL.',
  requireAuth: false,
  props: {
    paperId: Property.ShortText({ displayName: 'Paper ID', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: paperFields }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return semanticScholarRequest(`/paper/${encodeURIComponent(String(props.paperId))}`, { fields: props.fields || paperFields })
  },
})

const searchAuthorsAction = createAction({
  name: 'search_authors',
  displayName: 'Search Authors',
  description: 'Search Semantic Scholar author profiles.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: authorFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return semanticScholarRequest('/author/search', { query: props.query, fields: props.fields || authorFields, limit: props.limit ?? 10, offset: props.offset })
  },
})

const getAuthorAction = createAction({
  name: 'get_author',
  displayName: 'Get Author',
  description: 'Get one Semantic Scholar author profile and selected papers.',
  requireAuth: false,
  props: {
    authorId: Property.ShortText({ displayName: 'Author ID', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: `${authorFields},papers.paperId,papers.title,papers.year,papers.citationCount` }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return semanticScholarRequest(`/author/${encodeURIComponent(String(props.authorId))}`, { fields: props.fields || `${authorFields},papers.paperId,papers.title,papers.year,papers.citationCount` })
  },
})

function paperEdgeAction(edge: 'citations' | 'references', displayName: string) {
  return createAction({
    name: `get_paper_${edge}`,
    displayName,
    description: `List Semantic Scholar paper ${edge}.`,
    requireAuth: false,
    props: {
      paperId: Property.ShortText({ displayName: 'Paper ID', required: true }),
      fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: `contexts,intents,isInfluential,${edge === 'citations' ? 'citingPaper' : 'citedPaper'}.paperId,${edge === 'citations' ? 'citingPaper' : 'citedPaper'}.title,${edge === 'citations' ? 'citingPaper' : 'citedPaper'}.year` }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      offset: Property.Number({ displayName: 'Offset', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return semanticScholarRequest(`/paper/${encodeURIComponent(String(props.paperId))}/${edge}`, { fields: props.fields, limit: props.limit ?? 50, offset: props.offset })
    },
  })
}

export const semanticScholar = createPiece({
  displayName: 'Semantic Scholar',
  description: 'Search Semantic Scholar Academic Graph papers, authors, citations, and references.',
  logoUrl: 'https://weavz.io/integrations/semantic-scholar.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [
    searchPapersAction,
    bulkSearchPapersAction,
    getPaperAction,
    searchAuthorsAction,
    getAuthorAction,
    paperEdgeAction('citations', 'Get Paper Citations'),
    paperEdgeAction('references', 'Get Paper References'),
  ],
  triggers: [],
})
