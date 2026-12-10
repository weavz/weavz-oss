import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.nytimes.com'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'New York Times developer API key.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

async function nytRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { ...params, 'api-key': secretTextValue(authValue, 'New York Times API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`New York Times API error (${response.status}): ${text || response.statusText}`)
  return data
}

function newsItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const results = (data as JsonObject).results
  if (Array.isArray(results)) return results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  const response = (data as JsonObject).response
  if (response && typeof response === 'object' && !Array.isArray(response)) {
    const docs = (response as JsonObject).docs
    if (Array.isArray(docs)) return docs.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

function itemKey(item: JsonObject): string {
  return String(item.url ?? item.web_url ?? item.uri ?? item.title ?? '')
}

const searchArticlesAction = createAction({
  name: 'search_articles',
  displayName: 'Search Articles',
  description: 'Search New York Times Article Search API metadata.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    filterQuery: Property.LongText({ displayName: 'Filter Query', description: 'NYT fq syntax.', required: false }),
    beginDate: Property.ShortText({ displayName: 'Begin Date', description: 'YYYYMMDD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYYMMDD.', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: [
        { label: 'Newest', value: 'newest' },
        { label: 'Oldest', value: 'oldest' },
        { label: 'Relevance', value: 'relevance' },
      ] },
    }),
    page: Property.Number({ displayName: 'Page', description: 'Zero-based page.', required: false }),
    facetField: Property.ShortText({ displayName: 'Facet Field', required: false }),
    facet: Property.Checkbox({ displayName: 'Return Facets', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nytRequest(context.auth, '/svc/search/v2/articlesearch.json', {
      q: props.query,
      fq: props.filterQuery,
      begin_date: props.beginDate,
      end_date: props.endDate,
      sort: props.sort,
      page: props.page,
      facet_field: props.facetField,
      facet: props.facet,
    })
  },
})

const topStoriesAction = createAction({
  name: 'top_stories',
  displayName: 'Top Stories',
  description: 'Get current New York Times Top Stories for a section.',
  requireAuth: true,
  props: {
    section: Property.ShortText({ displayName: 'Section', description: 'For example home, world, business, technology, science, or arts.', required: false, defaultValue: 'home' }),
  },
  async run(context) {
    const section = String((context.propsValue as JsonObject).section ?? 'home').trim() || 'home'
    return nytRequest(context.auth, `/svc/topstories/v2/${encodeURIComponent(section)}.json`)
  },
})

const timesNewswireAction = createAction({
  name: 'times_newswire',
  displayName: 'Times Newswire',
  description: 'Get recent NYT Newswire articles by source, section, and recent hour window.',
  requireAuth: true,
  props: {
    source: Property.StaticDropdown({
      displayName: 'Source',
      required: false,
      defaultValue: 'all',
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'NYT', value: 'nyt' },
        { label: 'International Herald Tribune', value: 'iht' },
      ] },
    }),
    section: Property.ShortText({ displayName: 'Section', required: false, defaultValue: 'all' }),
    timePeriod: Property.Number({ displayName: 'Time Period Hours', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const source = String(props.source ?? 'all')
    const section = String(props.section ?? 'all')
    const period = hasValue(props.timePeriod) ? `/${props.timePeriod}` : ''
    return nytRequest(context.auth, `/svc/news/v3/content/${encodeURIComponent(source)}/${encodeURIComponent(section)}${period}.json`, {
      limit: props.limit ?? 20,
      offset: props.offset,
    })
  },
})

const archiveMonthAction = createAction({
  name: 'archive_month',
  displayName: 'Archive Month',
  description: 'Get NYT Article Search-format metadata for one archive month.',
  requireAuth: true,
  props: {
    year: Property.Number({ displayName: 'Year', required: true }),
    month: Property.Number({ displayName: 'Month', description: '1-12.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { year: number; month: number }
    return nytRequest(context.auth, `/svc/archive/v1/${props.year}/${props.month}.json`)
  },
})

const newNewswireTrigger = createTrigger({
  name: 'new_newswire_items',
  displayName: 'New Newswire Items',
  description: 'Poll NYT Times Newswire and emit newly seen item URLs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    source: Property.StaticDropdown({
      displayName: 'Source',
      required: false,
      defaultValue: 'all',
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'NYT', value: 'nyt' },
        { label: 'International Herald Tribune', value: 'iht' },
      ] },
    }),
    section: Property.ShortText({ displayName: 'Section', required: false, defaultValue: 'all' }),
    timePeriod: Property.Number({ displayName: 'Time Period Hours', required: false, defaultValue: 24 }),
  },
  sampleData: { title: 'Example NYT story', url: 'https://www.nytimes.com/example' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await nytRequest(context.auth, `/svc/news/v3/content/${String(props.source ?? 'all')}/${String(props.section ?? 'all')}/${props.timePeriod ?? 24}.json`, { limit: 50 })
    await context.store.put('seenIds', newsItems(data).map(itemKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await nytRequest(context.auth, `/svc/news/v3/content/${String(props.source ?? 'all')}/${String(props.section ?? 'all')}/${props.timePeriod ?? 24}.json`, { limit: 50 })
    const items = newsItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(itemKey).filter(Boolean))
    return items.filter(item => !seen.has(itemKey(item)))
  },
})

export const newYorkTimes = createPiece({
  displayName: 'New York Times',
  description: 'Search NYT article metadata, top stories, archive months, and Times Newswire updates.',
  logoUrl: 'https://weavz.io/integrations/new-york-times.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchArticlesAction, topStoriesAction, timesNewswireAction, archiveMonthAction],
  triggers: [newNewswireTrigger],
})
