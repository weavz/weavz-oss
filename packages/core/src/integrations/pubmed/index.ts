import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
const TOOL = 'weavz'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function params(values: JsonObject): URLSearchParams {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  query.set('tool', TOOL)
  return query
}

async function ncbiJson(path: string, values: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}/${path}?${params({ ...values, retmode: 'json' })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NCBI E-utilities error (${response.status}): ${text || response.statusText}`)
  return data
}

async function ncbiText(path: string, values: JsonObject): Promise<string> {
  const response = await fetch(`${BASE_URL}/${path}?${params(values)}`, {
    headers: { Accept: 'text/plain, application/xml, application/json' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`NCBI E-utilities error (${response.status}): ${text || response.statusText}`)
  return text
}

function idList(data: unknown): string[] {
  const object = data && typeof data === 'object' ? data as JsonObject : {}
  const result = object.esearchresult && typeof object.esearchresult === 'object' ? object.esearchresult as JsonObject : {}
  return Array.isArray(result.idlist) ? result.idlist.map(String) : []
}

const databaseProp = Property.StaticDropdown({
  displayName: 'Database',
  required: false,
  defaultValue: 'pubmed',
  options: {
    options: [
      { label: 'PubMed', value: 'pubmed' },
      { label: 'PubMed Central', value: 'pmc' },
    ],
  },
})

const searchArticlesAction = createAction({
  name: 'search_articles',
  displayName: 'Search Articles',
  description: 'Search PubMed or PubMed Central with NCBI ESearch and return matching IDs plus counts.',
  requireAuth: false,
  props: {
    database: databaseProp,
    term: Property.LongText({ displayName: 'Search Term', description: 'NCBI Entrez query, such as cancer immunotherapy[Title].', required: true }),
    retmax: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    retstart: Property.Number({ displayName: 'Start Offset', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Optional PubMed sort such as pub_date, relevance, or most_recent.', required: false }),
    datetype: Property.ShortText({ displayName: 'Date Type', description: 'Optional date type such as pdat, edat, or crdt.', required: false }),
    mindate: Property.ShortText({ displayName: 'Min Date', description: 'YYYY/MM/DD, YYYY/MM, or YYYY.', required: false }),
    maxdate: Property.ShortText({ displayName: 'Max Date', required: false }),
    email: Property.ShortText({ displayName: 'Contact Email', description: 'Optional NCBI contact email.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ncbiJson('esearch.fcgi', {
      db: props.database || 'pubmed',
      term: props.term,
      retmax: props.retmax ?? 20,
      retstart: props.retstart,
      sort: props.sort,
      datetype: props.datetype,
      mindate: props.mindate,
      maxdate: props.maxdate,
      email: props.email,
    })
  },
})

const getSummariesAction = createAction({
  name: 'get_summaries',
  displayName: 'Get Summaries',
  description: 'Retrieve PubMed or PMC document summaries with NCBI ESummary.',
  requireAuth: false,
  props: {
    database: databaseProp,
    ids: Property.LongText({ displayName: 'IDs', description: 'Comma- or newline-separated PubMed/PMC IDs.', required: true }),
    email: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ncbiJson('esummary.fcgi', {
      db: props.database || 'pubmed',
      id: String(props.ids).split(/[\s,]+/).map(id => id.trim()).filter(Boolean).join(','),
      email: props.email,
    })
  },
})

const fetchRecordsAction = createAction({
  name: 'fetch_records',
  displayName: 'Fetch Records',
  description: 'Fetch PubMed or PMC records as abstract text, MEDLINE text, or XML with NCBI EFetch.',
  requireAuth: false,
  props: {
    database: databaseProp,
    ids: Property.LongText({ displayName: 'IDs', required: true }),
    rettype: Property.StaticDropdown({
      displayName: 'Return Type',
      required: false,
      defaultValue: 'abstract',
      options: { options: [{ label: 'Abstract', value: 'abstract' }, { label: 'MEDLINE', value: 'medline' }, { label: 'Full XML', value: 'xml' }] },
    }),
    retmode: Property.StaticDropdown({
      displayName: 'Return Mode',
      required: false,
      defaultValue: 'text',
      options: { options: [{ label: 'Text', value: 'text' }, { label: 'XML', value: 'xml' }] },
    }),
    email: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ncbiText('efetch.fcgi', {
      db: props.database || 'pubmed',
      id: String(props.ids).split(/[\s,]+/).map(id => id.trim()).filter(Boolean).join(','),
      rettype: props.rettype || 'abstract',
      retmode: props.retmode || 'text',
      email: props.email,
    })
  },
})

const findRelatedAction = createAction({
  name: 'find_related_articles',
  displayName: 'Find Related Articles',
  description: 'Find PubMed related articles for one or more PubMed IDs with NCBI ELink.',
  requireAuth: false,
  props: {
    ids: Property.LongText({ displayName: 'PubMed IDs', required: true }),
    email: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ncbiJson('elink.fcgi', {
      dbfrom: 'pubmed',
      db: 'pubmed',
      cmd: 'neighbor_score',
      id: String(props.ids).split(/[\s,]+/).map(id => id.trim()).filter(Boolean).join(','),
      email: props.email,
    })
  },
})

const newArticlesTrigger = createTrigger({
  name: 'new_articles',
  displayName: 'New Articles',
  description: 'Poll PubMed for newly seen IDs matching an Entrez query after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    term: Property.LongText({ displayName: 'Search Term', required: true }),
    datetype: Property.StaticDropdown({
      displayName: 'Date Type',
      required: false,
      defaultValue: 'edat',
      options: { options: [{ label: 'Entrez Date', value: 'edat' }, { label: 'Publication Date', value: 'pdat' }, { label: 'Create Date', value: 'crdt' }] },
    }),
    mindate: Property.ShortText({ displayName: 'Min Date', description: 'YYYY/MM/DD. Defaults to today on enable.', required: false }),
    retmax: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    email: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  sampleData: { id: '12345678' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const mindate = typeof props.mindate === 'string' && props.mindate ? props.mindate : new Date().toISOString().slice(0, 10).replace(/-/g, '/')
    const data = await ncbiJson('esearch.fcgi', { db: 'pubmed', term: props.term, datetype: props.datetype || 'edat', mindate, retmax: props.retmax ?? 25, sort: 'pub_date', email: props.email })
    await context.store.put('seenIds', idList(data))
    await context.store.put('mindate', mindate)
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const mindate = (await context.store.get('mindate') as string | undefined) || new Date().toISOString().slice(0, 10).replace(/-/g, '/')
    const data = await ncbiJson('esearch.fcgi', { db: 'pubmed', term: props.term, datetype: props.datetype || 'edat', mindate, retmax: props.retmax ?? 25, sort: 'pub_date', email: props.email })
    const ids = idList(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', ids)
    return ids.filter(id => !seen.has(id)).map(id => ({ id }))
  },
})

export const pubmed = createPiece({
  displayName: 'PubMed / NCBI E-utilities',
  description: 'Search PubMed and PMC, retrieve summaries and article records, and monitor new biomedical literature with NCBI E-utilities.',
  logoUrl: 'https://weavz.io/integrations/pubmed.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.None(),
  actions: [searchArticlesAction, getSummariesAction, fetchRecordsAction, findRelatedAction],
  triggers: [newArticlesTrigger],
})
