import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://eventregistry.org/api/v1'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Event Registry / NewsAPI.ai API key.',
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

async function eventRegistryRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { ...params, apiKey: secretTextValue(authValue, 'Event Registry API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Event Registry API error (${response.status}): ${text || response.statusText}`)
  return data
}

function articleItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const articles = (data as JsonObject).articles
  if (articles && typeof articles === 'object' && !Array.isArray(articles)) {
    const results = (articles as JsonObject).results
    if (Array.isArray(results)) return results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  const results = (data as JsonObject).results
  return Array.isArray(results) ? results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function eventItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const events = (data as JsonObject).events
  if (events && typeof events === 'object' && !Array.isArray(events)) {
    const results = (events as JsonObject).results
    if (Array.isArray(results)) return results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

function itemKey(item: JsonObject): string {
  return String(item.uri ?? item.url ?? item.title ?? '')
}

const searchArticlesAction = createAction({
  name: 'search_articles',
  displayName: 'Search Articles',
  description: 'Search Event Registry articles by keyword, language, date, source, and sentiment filters.',
  requireAuth: true,
  props: {
    keyword: Property.LongText({ displayName: 'Keyword', required: false }),
    lang: Property.ShortText({ displayName: 'Language', description: 'Event Registry language code such as eng.', required: false }),
    sourceUri: Property.ShortText({ displayName: 'Source URI', required: false }),
    sourceLocationUri: Property.ShortText({ displayName: 'Source Location URI', required: false }),
    dateStart: Property.ShortText({ displayName: 'Date Start', description: 'YYYY-MM-DD.', required: false }),
    dateEnd: Property.ShortText({ displayName: 'Date End', description: 'YYYY-MM-DD.', required: false }),
    minSentiment: Property.Number({ displayName: 'Minimum Sentiment', required: false }),
    maxSentiment: Property.Number({ displayName: 'Maximum Sentiment', required: false }),
    articlesSortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'date',
      options: { options: [
        { label: 'Date', value: 'date' },
        { label: 'Relevance', value: 'rel' },
        { label: 'Social Score', value: 'socialScore' },
      ] },
    }),
    articlesCount: Property.Number({ displayName: 'Articles Count', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return eventRegistryRequest(context.auth, '/article/getArticles', {
      action: 'getArticles',
      resultType: 'articles',
      keyword: props.keyword,
      lang: props.lang,
      sourceUri: props.sourceUri,
      sourceLocationUri: props.sourceLocationUri,
      dateStart: props.dateStart,
      dateEnd: props.dateEnd,
      minSentiment: props.minSentiment,
      maxSentiment: props.maxSentiment,
      articlesSortBy: props.articlesSortBy ?? 'date',
      articlesCount: props.articlesCount ?? 25,
    })
  },
})

const searchEventsAction = createAction({
  name: 'search_events',
  displayName: 'Search Events',
  description: 'Search Event Registry clustered events by keyword, language, date, and source filters.',
  requireAuth: true,
  props: {
    keyword: Property.LongText({ displayName: 'Keyword', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    sourceUri: Property.ShortText({ displayName: 'Source URI', required: false }),
    dateStart: Property.ShortText({ displayName: 'Date Start', required: false }),
    dateEnd: Property.ShortText({ displayName: 'Date End', required: false }),
    eventsSortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'date',
      options: { options: [
        { label: 'Date', value: 'date' },
        { label: 'Relevance', value: 'rel' },
        { label: 'Size', value: 'size' },
      ] },
    }),
    eventsCount: Property.Number({ displayName: 'Events Count', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return eventRegistryRequest(context.auth, '/event/getEvents', {
      action: 'getEvents',
      resultType: 'events',
      keyword: props.keyword,
      lang: props.lang,
      sourceUri: props.sourceUri,
      dateStart: props.dateStart,
      dateEnd: props.dateEnd,
      eventsSortBy: props.eventsSortBy ?? 'date',
      eventsCount: props.eventsCount ?? 25,
    })
  },
})

const getArticleAction = createAction({
  name: 'get_article',
  displayName: 'Get Article',
  description: 'Get an Event Registry article by URI.',
  requireAuth: true,
  props: {
    articleUri: Property.ShortText({ displayName: 'Article URI', required: true }),
  },
  async run(context) {
    const { articleUri } = context.propsValue as { articleUri: string }
    return eventRegistryRequest(context.auth, '/article/getArticle', { action: 'getArticle', articleUri })
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get an Event Registry event by URI.',
  requireAuth: true,
  props: {
    eventUri: Property.ShortText({ displayName: 'Event URI', required: true }),
  },
  async run(context) {
    const { eventUri } = context.propsValue as { eventUri: string }
    return eventRegistryRequest(context.auth, '/event/getEvent', { action: 'getEvent', eventUri })
  },
})

const newArticlesTrigger = createTrigger({
  name: 'new_articles',
  displayName: 'New Articles',
  description: 'Poll Event Registry articles and emit newly seen article URIs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    keyword: Property.LongText({ displayName: 'Keyword', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    sourceUri: Property.ShortText({ displayName: 'Source URI', required: false }),
    articlesCount: Property.Number({ displayName: 'Articles Count', required: false, defaultValue: 25 }),
  },
  sampleData: { uri: 'example-article-uri', title: 'Example Event Registry article' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await eventRegistryRequest(context.auth, '/article/getArticles', {
      action: 'getArticles',
      resultType: 'articles',
      keyword: props.keyword,
      lang: props.lang,
      sourceUri: props.sourceUri,
      articlesSortBy: 'date',
      articlesCount: props.articlesCount ?? 25,
    })
    await context.store.put('seenIds', articleItems(data).map(itemKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await eventRegistryRequest(context.auth, '/article/getArticles', {
      action: 'getArticles',
      resultType: 'articles',
      keyword: props.keyword,
      lang: props.lang,
      sourceUri: props.sourceUri,
      articlesSortBy: 'date',
      articlesCount: props.articlesCount ?? 25,
    })
    const items = articleItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(itemKey).filter(Boolean))
    return items.filter(item => !seen.has(itemKey(item)))
  },
})

const newEventsTrigger = createTrigger({
  name: 'new_events',
  displayName: 'New Events',
  description: 'Poll Event Registry event clusters and emit newly seen event URIs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    keyword: Property.LongText({ displayName: 'Keyword', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    eventsCount: Property.Number({ displayName: 'Events Count', required: false, defaultValue: 25 }),
  },
  sampleData: { uri: 'example-event-uri', title: 'Example Event Registry event' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await eventRegistryRequest(context.auth, '/event/getEvents', {
      action: 'getEvents',
      resultType: 'events',
      keyword: props.keyword,
      lang: props.lang,
      eventsSortBy: 'date',
      eventsCount: props.eventsCount ?? 25,
    })
    await context.store.put('seenIds', eventItems(data).map(itemKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await eventRegistryRequest(context.auth, '/event/getEvents', {
      action: 'getEvents',
      resultType: 'events',
      keyword: props.keyword,
      lang: props.lang,
      eventsSortBy: 'date',
      eventsCount: props.eventsCount ?? 25,
    })
    const items = eventItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(itemKey).filter(Boolean))
    return items.filter(item => !seen.has(itemKey(item)))
  },
})

export const eventRegistry = createPiece({
  displayName: 'Event Registry',
  description: 'Search Event Registry / NewsAPI.ai articles, clustered events, and media monitoring signals.',
  logoUrl: 'https://weavz.io/integrations/event-registry.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchArticlesAction, searchEventsAction, getArticleAction, getEventAction],
  triggers: [newArticlesTrigger, newEventsTrigger],
})
