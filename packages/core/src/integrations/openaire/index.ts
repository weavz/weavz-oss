import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.openaire.eu/graph/v2'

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

async function openaireRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OpenAIRE Graph API error (${response.status}): ${text || response.statusText}`)
  return data
}

function results(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).results
  return Array.isArray(value) ? value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

const searchProps = {
  search: Property.ShortText({ displayName: 'Search', required: false }),
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Use * for first cursor page.', required: false }),
  sortBy: Property.ShortText({ displayName: 'Sort By', description: 'Example: relevance DESC or publicationDate DESC.', required: false }),
}

function searchEntityAction(endpoint: string, name: string, displayName: string, extraProps: Record<string, ReturnType<typeof Property.ShortText> | ReturnType<typeof Property.Number> | ReturnType<typeof Property.StaticDropdown>> = {}) {
  return createAction({
    name,
    displayName,
    description: `Search OpenAIRE Graph ${displayName.toLowerCase().replace('search ', '')}.`,
    requireAuth: false,
    props: { ...searchProps, ...extraProps },
    async run(context) {
      const props = context.propsValue as JsonObject
      return openaireRequest(`/${endpoint}`, {
        search: props.search,
        page: props.page ?? 1,
        pageSize: props.pageSize ?? 25,
        cursor: props.cursor,
        sortBy: props.sortBy,
        type: props.type,
        fromPublicationDate: props.fromPublicationDate,
        toPublicationDate: props.toPublicationDate,
        originalId: props.originalId,
        countryCode: props.countryCode,
      })
    },
  })
}

function getEntityAction(endpoint: string, name: string, displayName: string) {
  return createAction({
    name,
    displayName,
    description: `Get one OpenAIRE Graph ${displayName.toLowerCase().replace('get ', '')} by ID.`,
    requireAuth: false,
    props: {
      id: Property.ShortText({ displayName: 'OpenAIRE ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return openaireRequest(`/${endpoint}/${encodeURIComponent(String(props.id))}`)
    },
  })
}

const newResearchProductsTrigger = createTrigger({
  name: 'new_research_products',
  displayName: 'New Research Products',
  description: 'Poll OpenAIRE Graph research products published after a date and emit newly seen IDs after baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'Publication', value: 'publication' },
          { label: 'Dataset', value: 'dataset' },
          { label: 'Software', value: 'software' },
          { label: 'Other', value: 'other' },
        ],
      },
    }),
    fromPublicationDate: Property.ShortText({ displayName: 'From Publication Date', description: 'YYYY-MM-DD. Defaults to today on enable.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  sampleData: { id: 'doi_dedup___::example', type: 'publication', title: 'Example research product' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const fromDate = typeof props.fromPublicationDate === 'string' && props.fromPublicationDate ? props.fromPublicationDate : new Date().toISOString().slice(0, 10)
    const data = await openaireRequest('/researchProducts', {
      search: props.search,
      type: props.type,
      fromPublicationDate: fromDate,
      page: 1,
      pageSize: props.pageSize ?? 25,
      sortBy: 'publicationDate DESC',
    })
    await context.store.put('seenIds', results(data).map(item => String(item.id ?? '')).filter(Boolean))
    await context.store.put('fromDate', fromDate)
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fromDate = (await context.store.get('fromDate') as string | undefined) || new Date().toISOString().slice(0, 10)
    const data = await openaireRequest('/researchProducts', {
      search: props.search,
      type: props.type,
      fromPublicationDate: fromDate,
      page: 1,
      pageSize: props.pageSize ?? 25,
      sortBy: 'publicationDate DESC',
    })
    const found = results(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = found.map(item => String(item.id ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return found.filter(item => !seen.has(String(item.id ?? '')))
  },
})

export const openaire = createPiece({
  displayName: 'OpenAIRE Graph',
  description: 'Search OpenAIRE Graph research products, organizations, data sources, projects, and persons.',
  logoUrl: 'https://weavz.io/integrations/openaire.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.None(),
  actions: [
    searchEntityAction('researchProducts', 'search_research_products', 'Search Research Products', {
      type: Property.StaticDropdown({
        displayName: 'Type',
        required: false,
        options: {
          options: [
            { label: 'Publication', value: 'publication' },
            { label: 'Dataset', value: 'dataset' },
            { label: 'Software', value: 'software' },
            { label: 'Other', value: 'other' },
          ],
        },
      }),
      fromPublicationDate: Property.ShortText({ displayName: 'From Publication Date', required: false }),
      toPublicationDate: Property.ShortText({ displayName: 'To Publication Date', required: false }),
      originalId: Property.ShortText({ displayName: 'Original ID', required: false }),
    }),
    getEntityAction('researchProducts', 'get_research_product', 'Get Research Product'),
    searchEntityAction('organizations', 'search_organizations', 'Search Organizations', {
      countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
    }),
    getEntityAction('organizations', 'get_organization', 'Get Organization'),
    searchEntityAction('dataSources', 'search_data_sources', 'Search Data Sources'),
    getEntityAction('dataSources', 'get_data_source', 'Get Data Source'),
    searchEntityAction('projects', 'search_projects', 'Search Projects'),
    getEntityAction('projects', 'get_project', 'Get Project'),
    getEntityAction('persons', 'get_person', 'Get Person'),
  ],
  triggers: [newResearchProductsTrigger],
})
