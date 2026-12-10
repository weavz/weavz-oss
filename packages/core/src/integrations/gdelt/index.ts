import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.gdeltproject.org/api/v2'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, params: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

async function gdeltRequest(path: string, params: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`GDELT API error (${response.status}): ${text || response.statusText}`)
  return data
}

function articles(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).articles
  return Array.isArray(value) ? value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function articleKey(item: JsonObject): string {
  return String(item.url ?? item.title ?? '')
}

const gdeltSearchProps = {
  query: Property.LongText({ displayName: 'Query', description: 'GDELT DOC 2.0 query syntax.', required: true }),
  timespan: Property.ShortText({ displayName: 'Timespan', description: 'Recent window such as 1d, 12h, or 30m.', required: false }),
  startDateTime: Property.ShortText({ displayName: 'Start Date Time', description: 'UTC YYYYMMDDHHMMSS.', required: false }),
  endDateTime: Property.ShortText({ displayName: 'End Date Time', description: 'UTC YYYYMMDDHHMMSS.', required: false }),
  maxRecords: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 50 }),
  sort: Property.StaticDropdown({
    displayName: 'Sort',
    required: false,
    defaultValue: 'HybridRel',
    options: { options: [
      { label: 'Hybrid Relevance', value: 'HybridRel' },
      { label: 'Date Descending', value: 'DateDesc' },
      { label: 'Date Ascending', value: 'DateAsc' },
    ] },
  }),
  sourceLanguage: Property.ShortText({ displayName: 'Source Language', description: 'Optional GDELT source language code.', required: false }),
  sourceCountry: Property.ShortText({ displayName: 'Source Country', description: 'Optional GDELT source country code.', required: false }),
  domain: Property.ShortText({ displayName: 'Domain', description: 'Optional source domain filter.', required: false }),
}

function docParams(props: JsonObject, mode: string): JsonObject {
  const filters = [
    props.query,
    props.sourceLanguage ? `sourcelang:${props.sourceLanguage}` : undefined,
    props.sourceCountry ? `sourcecountry:${props.sourceCountry}` : undefined,
    props.domain ? `domain:${props.domain}` : undefined,
  ].filter(Boolean).join(' ')
  return {
    query: filters,
    mode,
    format: 'json',
    timespan: props.timespan,
    startdatetime: props.startDateTime,
    enddatetime: props.endDateTime,
    maxrecords: props.maxRecords ?? 50,
    sort: props.sort ?? 'HybridRel',
  }
}

const searchArticlesAction = createAction({
  name: 'search_articles',
  displayName: 'Search Articles',
  description: 'Search GDELT DOC 2.0 article results for global news coverage.',
  requireAuth: false,
  props: gdeltSearchProps,
  async run(context) {
    return gdeltRequest('/doc/doc', docParams(context.propsValue as JsonObject, 'ArtList'))
  },
})

const articleTimelineAction = createAction({
  name: 'article_timeline',
  displayName: 'Article Timeline',
  description: 'Return a raw GDELT DOC 2.0 volume timeline for a query.',
  requireAuth: false,
  props: gdeltSearchProps,
  async run(context) {
    return gdeltRequest('/doc/doc', docParams(context.propsValue as JsonObject, 'TimelineVolRaw'))
  },
})

const imageSearchAction = createAction({
  name: 'search_images',
  displayName: 'Search Images',
  description: 'Search GDELT DOC 2.0 image-collage results for a query.',
  requireAuth: false,
  props: {
    ...gdeltSearchProps,
    maxRecords: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 25 }),
  },
  async run(context) {
    return gdeltRequest('/doc/doc', docParams(context.propsValue as JsonObject, 'ImageCollageInfo'))
  },
})

const newArticlesTrigger = createTrigger({
  name: 'new_articles',
  displayName: 'New Articles',
  description: 'Poll GDELT for newly seen article URLs after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: gdeltSearchProps,
  sampleData: { url: 'https://example.com/story', title: 'Example GDELT article', seendate: '20260622T120000Z' },
  async onEnable(context) {
    const data = await gdeltRequest('/doc/doc', docParams(context.propsValue as JsonObject, 'ArtList'))
    await context.store.put('seenIds', articles(data).map(articleKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const data = await gdeltRequest('/doc/doc', docParams(context.propsValue as JsonObject, 'ArtList'))
    const items = articles(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(articleKey).filter(Boolean))
    return items.filter(item => !seen.has(articleKey(item)))
  },
})

export const gdelt = createPiece({
  displayName: 'GDELT',
  description: 'Search global news coverage and timeline signals from the GDELT DOC 2.0 API.',
  logoUrl: 'https://weavz.io/integrations/gdelt.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchArticlesAction, articleTimelineAction, imageSearchAction],
  triggers: [newArticlesTrigger],
})
