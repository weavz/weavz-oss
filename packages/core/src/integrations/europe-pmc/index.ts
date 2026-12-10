import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const ARTICLES_BASE_URL = 'https://www.ebi.ac.uk/europepmc/webservices/rest'
const ANNOTATIONS_BASE_URL = 'https://www.ebi.ac.uk/europepmc/annotations_api/annotationsByArticleIds'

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

async function europePmcRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${ARTICLES_BASE_URL}${appendQuery(path, { format: 'json', ...params })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Europe PMC API error (${response.status}): ${text || response.statusText}`)
  return data
}

async function europePmcText(path: string, params?: JsonObject): Promise<string> {
  const response = await fetch(`${ARTICLES_BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/xml, text/plain' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Europe PMC API error (${response.status}): ${text || response.statusText}`)
  return text
}

async function annotationsRequest(params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${ANNOTATIONS_BASE_URL}${appendQuery('', params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Europe PMC Annotations API error (${response.status}): ${text || response.statusText}`)
  return data
}

function results(data: unknown): JsonObject[] {
  const object = data && typeof data === 'object' ? data as JsonObject : {}
  const resultList = object.resultList && typeof object.resultList === 'object' ? object.resultList as JsonObject : {}
  return Array.isArray(resultList.result) ? resultList.result.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

const searchPublicationsAction = createAction({
  name: 'search_publications',
  displayName: 'Search Publications',
  description: 'Search Europe PMC life-science publications, preprints, books, patents, and related records.',
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', description: 'Europe PMC query syntax.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    cursorMark: Property.ShortText({ displayName: 'Cursor Mark', description: 'Use * for first cursor page.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: FIRST_PDATE desc or CITED desc.', required: false }),
    resultType: Property.StaticDropdown({
      displayName: 'Result Type',
      required: false,
      options: { options: [{ label: 'Lite', value: 'lite' }, { label: 'Core', value: 'core' }, { label: 'ID List', value: 'idlist' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return europePmcRequest('/search', {
      query: props.query,
      pageSize: props.pageSize ?? 25,
      cursorMark: props.cursorMark,
      sort: props.sort,
      resultType: props.resultType,
    })
  },
})

const getPublicationAction = createAction({
  name: 'get_publication',
  displayName: 'Get Publication',
  description: 'Retrieve one Europe PMC record by source and external ID.',
  requireAuth: false,
  props: {
    source: Property.ShortText({ displayName: 'Source', description: 'Source such as MED, PMC, PPR, AGR, PAT, or NBK.', required: true }),
    id: Property.ShortText({ displayName: 'External ID', required: true }),
    resultType: Property.StaticDropdown({
      displayName: 'Result Type',
      required: false,
      defaultValue: 'core',
      options: { options: [{ label: 'Core', value: 'core' }, { label: 'Lite', value: 'lite' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = `EXT_ID:${String(props.id).trim()} AND SRC:${String(props.source).trim()}`
    return europePmcRequest('/search', { query, pageSize: 1, resultType: props.resultType || 'core' })
  },
})

function relationAction(name: 'citations' | 'references' | 'databaseLinks', actionName: string, displayName: string, description: string) {
  return createAction({
    name: actionName,
    displayName,
    description,
    requireAuth: false,
    props: {
      source: Property.ShortText({ displayName: 'Source', required: true }),
      id: Property.ShortText({ displayName: 'External ID', required: true }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return europePmcRequest(`/${name}/${encodeURIComponent(String(props.source))}/${encodeURIComponent(String(props.id))}`, {
        page: props.page ?? 1,
        pageSize: props.pageSize ?? 25,
      })
    },
  })
}

const getFullTextXmlAction = createAction({
  name: 'get_full_text_xml',
  displayName: 'Get Full Text XML',
  description: 'Retrieve open-access full text XML by PMCID when available.',
  requireAuth: false,
  props: {
    pmcid: Property.ShortText({ displayName: 'PMCID', description: 'Example: PMC1234567.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return europePmcText(`/fullTextXML/${encodeURIComponent(String(props.pmcid))}`)
  },
})

const getAnnotationsAction = createAction({
  name: 'get_annotations',
  displayName: 'Get Annotations',
  description: 'Retrieve Europe PMC text-mined annotations for article IDs.',
  requireAuth: false,
  props: {
    articleIds: Property.LongText({ displayName: 'Article IDs', description: 'Comma-separated IDs such as MED:123456,PMC:PMC1234567.', required: true }),
    type: Property.ShortText({ displayName: 'Annotation Type', description: 'Optional annotation type filter such as Gene_Proteins or Diseases.', required: false }),
    section: Property.ShortText({ displayName: 'Section', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return annotationsRequest({
      articleIds: props.articleIds,
      type: props.type,
      section: props.section,
      page: props.page,
      format: 'json',
    })
  },
})

const newPublicationsTrigger = createTrigger({
  name: 'new_publications',
  displayName: 'New Publications',
  description: 'Poll Europe PMC for newly seen publications matching a query and first-publication-date window.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    fromFirstPublicationDate: Property.ShortText({ displayName: 'From First Publication Date', description: 'YYYY-MM-DD. Defaults to today on enable.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  sampleData: { id: '12345678', source: 'MED', title: 'Example publication' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const fromDate = typeof props.fromFirstPublicationDate === 'string' && props.fromFirstPublicationDate ? props.fromFirstPublicationDate : new Date().toISOString().slice(0, 10)
    const data = await europePmcRequest('/search', {
      query: `(${props.query}) AND FIRST_PDATE:[${fromDate} TO *]`,
      pageSize: props.pageSize ?? 25,
      sort: 'FIRST_PDATE desc',
      resultType: 'core',
    })
    await context.store.put('seenIds', results(data).map(item => `${item.source}:${item.id}`).filter(Boolean))
    await context.store.put('fromDate', fromDate)
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fromDate = (await context.store.get('fromDate') as string | undefined) || new Date().toISOString().slice(0, 10)
    const data = await europePmcRequest('/search', {
      query: `(${props.query}) AND FIRST_PDATE:[${fromDate} TO *]`,
      pageSize: props.pageSize ?? 25,
      sort: 'FIRST_PDATE desc',
      resultType: 'core',
    })
    const found = results(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = found.map(item => `${item.source}:${item.id}`).filter(Boolean)
    await context.store.put('seenIds', ids)
    return found.filter(item => !seen.has(`${item.source}:${item.id}`))
  },
})

export const europePmc = createPiece({
  displayName: 'Europe PMC',
  description: 'Search Europe PMC life-science literature, patents, citations, references, full text XML, and annotations.',
  logoUrl: 'https://weavz.io/integrations/europe-pmc.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.None(),
  actions: [
    searchPublicationsAction,
    getPublicationAction,
    relationAction('citations', 'get_citations', 'Get Citations', 'List Europe PMC citations for one record.'),
    relationAction('references', 'get_references', 'Get References', 'List Europe PMC references for one record.'),
    relationAction('databaseLinks', 'get_database_links', 'Get Database Links', 'List Europe PMC database links for one record.'),
    getFullTextXmlAction,
    getAnnotationsAction,
  ],
  triggers: [newPublicationsTrigger],
})
