import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://newsapi.org/v2'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'NewsAPI.org API key.',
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

async function newsApiRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json', 'X-Api-Key': secretTextValue(authValue, 'NewsAPI.org API key') },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NewsAPI.org API error (${response.status}): ${text || response.statusText}`)
  return data
}

function articleItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const articles = (data as JsonObject).articles
  return Array.isArray(articles) ? articles.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function articleKey(article: JsonObject): string {
  return String(article.url ?? `${article.title ?? ''}:${article.publishedAt ?? ''}`)
}

const searchEverythingAction = createAction({
  name: 'search_everything',
  displayName: 'Search Everything',
  description: 'Search NewsAPI.org /v2/everything articles across sources, domains, languages, and dates.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', description: 'NewsAPI q syntax supports phrases and AND/OR/NOT.', required: true }),
    searchIn: Property.ShortText({ displayName: 'Search In', description: 'Comma-separated title,description,content.', required: false }),
    sources: Property.ShortText({ displayName: 'Sources', description: 'Comma-separated source IDs.', required: false }),
    domains: Property.ShortText({ displayName: 'Domains', required: false }),
    excludeDomains: Property.ShortText({ displayName: 'Exclude Domains', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'ISO 8601 date or timestamp.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO 8601 date or timestamp.', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Two-letter language code.', required: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'publishedAt',
      options: { options: [
        { label: 'Published At', value: 'publishedAt' },
        { label: 'Relevancy', value: 'relevancy' },
        { label: 'Popularity', value: 'popularity' },
      ] },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return newsApiRequest(context.auth, '/everything', {
      q: props.query,
      searchIn: props.searchIn,
      sources: props.sources,
      domains: props.domains,
      excludeDomains: props.excludeDomains,
      from: props.from,
      to: props.to,
      language: props.language,
      sortBy: props.sortBy ?? 'publishedAt',
      pageSize: props.pageSize ?? 50,
      page: props.page ?? 1,
    })
  },
})

const topHeadlinesAction = createAction({
  name: 'top_headlines',
  displayName: 'Top Headlines',
  description: 'Get live top and breaking headlines from NewsAPI.org.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code.', required: false }),
    category: Property.ShortText({ displayName: 'Category', description: 'business, entertainment, general, health, science, sports, or technology.', required: false }),
    sources: Property.ShortText({ displayName: 'Sources', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return newsApiRequest(context.auth, '/top-headlines', {
      q: props.query,
      country: props.country,
      category: props.category,
      sources: props.sources,
      pageSize: props.pageSize ?? 50,
      page: props.page ?? 1,
    })
  },
})

const listSourcesAction = createAction({
  name: 'list_sources',
  displayName: 'List Sources',
  description: 'List sources available to NewsAPI.org top headlines.',
  requireAuth: true,
  props: {
    category: Property.ShortText({ displayName: 'Category', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
  },
  async run(context) {
    return newsApiRequest(context.auth, '/top-headlines/sources', context.propsValue as JsonObject)
  },
})

const newEverythingArticlesTrigger = createTrigger({
  name: 'new_everything_articles',
  displayName: 'New Everything Articles',
  description: 'Poll /v2/everything sorted by publish time and emit newly seen article URLs.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    sources: Property.ShortText({ displayName: 'Sources', required: false }),
    domains: Property.ShortText({ displayName: 'Domains', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  sampleData: { title: 'Example article', url: 'https://example.com/story', publishedAt: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await newsApiRequest(context.auth, '/everything', {
      q: props.query,
      language: props.language,
      sources: props.sources,
      domains: props.domains,
      sortBy: 'publishedAt',
      pageSize: props.pageSize ?? 50,
      page: 1,
    })
    await context.store.put('seenIds', articleItems(data).map(articleKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await newsApiRequest(context.auth, '/everything', {
      q: props.query,
      language: props.language,
      sources: props.sources,
      domains: props.domains,
      sortBy: 'publishedAt',
      pageSize: props.pageSize ?? 50,
      page: 1,
    })
    const items = articleItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(articleKey).filter(Boolean))
    return items.filter(item => !seen.has(articleKey(item)))
  },
})

export const newsapiOrg = createPiece({
  displayName: 'NewsAPI.org',
  description: 'Search global news articles, top headlines, and source metadata from NewsAPI.org.',
  logoUrl: 'https://weavz.io/integrations/newsapi-org.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth,
  actions: [searchEverythingAction, topHeadlinesAction, listSourcesAction],
  triggers: [newEverythingArticlesTrigger],
})
