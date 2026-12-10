import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://newsdata.io/api/1'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'NewsData.io API key.',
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

async function newsDataRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { ...params, apikey: secretTextValue(authValue, 'NewsData.io API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NewsData.io API error (${response.status}): ${text || response.statusText}`)
  return data
}

function resultItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const results = (data as JsonObject).results
  return Array.isArray(results) ? results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function itemKey(item: JsonObject): string {
  return String(item.article_id ?? item.link ?? item.title ?? '')
}

const latestNewsAction = createAction({
  name: 'latest_news',
  displayName: 'Latest News',
  description: 'Search NewsData.io latest news with keyword, country, category, language, and domain filters.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: false }),
    country: Property.ShortText({ displayName: 'Country', description: 'Comma-separated country codes.', required: false }),
    category: Property.ShortText({ displayName: 'Category', description: 'Comma-separated categories.', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Comma-separated language codes.', required: false }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    excludedomain: Property.ShortText({ displayName: 'Exclude Domain', required: false }),
    timeframe: Property.Number({ displayName: 'Timeframe Hours', required: false }),
    fullContent: Property.Checkbox({ displayName: 'Full Content', description: 'Request full content when enabled for the account.', required: false, defaultValue: false }),
    image: Property.Checkbox({ displayName: 'Require Image', required: false, defaultValue: false }),
    video: Property.Checkbox({ displayName: 'Require Video', required: false, defaultValue: false }),
    prioritydomain: Property.ShortText({ displayName: 'Priority Domain', required: false }),
    page: Property.ShortText({ displayName: 'Page Token', required: false }),
    size: Property.Number({ displayName: 'Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return newsDataRequest(context.auth, '/latest', {
      q: props.query,
      country: props.country,
      category: props.category,
      language: props.language,
      domain: props.domain,
      excludedomain: props.excludedomain,
      timeframe: props.timeframe,
      full_content: props.fullContent ? 1 : undefined,
      image: props.image ? 1 : undefined,
      video: props.video ? 1 : undefined,
      prioritydomain: props.prioritydomain,
      page: props.page,
      size: props.size,
    })
  },
})

const archiveNewsAction = createAction({
  name: 'archive_news',
  displayName: 'Archive News',
  description: 'Search NewsData.io archive endpoint for a historical date range available to the account.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    page: Property.ShortText({ displayName: 'Page Token', required: false }),
    size: Property.Number({ displayName: 'Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return newsDataRequest(context.auth, '/archive', {
      q: props.query,
      from_date: props.fromDate,
      to_date: props.toDate,
      country: props.country,
      category: props.category,
      language: props.language,
      page: props.page,
      size: props.size,
    })
  },
})

const newsSourcesAction = createAction({
  name: 'news_sources',
  displayName: 'News Sources',
  description: 'List NewsData.io sources by country, category, language, or domain URL.',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    domainUrl: Property.ShortText({ displayName: 'Domain URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return newsDataRequest(context.auth, '/sources', {
      country: props.country,
      category: props.category,
      language: props.language,
      domainurl: props.domainUrl,
    })
  },
})

const newLatestNewsTrigger = createTrigger({
  name: 'new_latest_news',
  displayName: 'New Latest News',
  description: 'Poll NewsData.io latest news and emit newly seen article IDs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 25 }),
  },
  sampleData: { article_id: 'example', title: 'Example NewsData article', link: 'https://example.com/story' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await newsDataRequest(context.auth, '/latest', {
      q: props.query,
      country: props.country,
      category: props.category,
      language: props.language,
      size: props.size ?? 25,
    })
    await context.store.put('seenIds', resultItems(data).map(itemKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await newsDataRequest(context.auth, '/latest', {
      q: props.query,
      country: props.country,
      category: props.category,
      language: props.language,
      size: props.size ?? 25,
    })
    const items = resultItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(itemKey).filter(Boolean))
    return items.filter(item => !seen.has(itemKey(item)))
  },
})

export const newsdataIo = createPiece({
  displayName: 'NewsData.io',
  description: 'Search latest and archive news plus source metadata from NewsData.io.',
  logoUrl: 'https://weavz.io/integrations/newsdata-io.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth,
  actions: [latestNewsAction, archiveNewsAction, newsSourcesAction],
  triggers: [newLatestNewsTrigger],
})
