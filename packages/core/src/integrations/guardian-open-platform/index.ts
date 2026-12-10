import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://content.guardianapis.com'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Guardian Open Platform API key.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function guardianRequest(authValue: unknown, path: string, params: JsonObject = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}${query({ ...params, 'api-key': secretTextValue(authValue, 'Guardian API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Guardian Open Platform API error (${response.status}): ${text || response.statusText}`)
  return data
}

function contentItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const response = (data as JsonObject).response
  if (!response || typeof response !== 'object' || Array.isArray(response)) return []
  const results = (response as JsonObject).results
  return Array.isArray(results) ? results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function itemKey(item: JsonObject): string {
  return String(item.id ?? item.webUrl ?? '')
}

const searchContentAction = createAction({
  name: 'search_content',
  displayName: 'Search Content',
  description: 'Search Guardian Open Platform content with fields, tags, and date filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    section: Property.ShortText({ displayName: 'Section', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: 'newest',
      options: { options: [
        { label: 'Newest', value: 'newest' },
        { label: 'Oldest', value: 'oldest' },
        { label: 'Relevance', value: 'relevance' },
      ] },
    }),
    showFields: Property.ShortText({ displayName: 'Show Fields', description: 'Comma-separated Guardian fields, for example headline,trailText,bodyText.', required: false, defaultValue: 'headline,trailText,byline,firstPublicationDate' }),
    showTags: Property.ShortText({ displayName: 'Show Tags', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return guardianRequest(context.auth, '/search', {
      q: props.query,
      section: props.section,
      tag: props.tag,
      'from-date': props.fromDate,
      'to-date': props.toDate,
      'order-by': props.orderBy ?? 'newest',
      'show-fields': props.showFields ?? 'headline,trailText,byline,firstPublicationDate',
      'show-tags': props.showTags,
      page: props.page,
      'page-size': props.pageSize ?? 25,
    })
  },
})

const getContentAction = createAction({
  name: 'get_content',
  displayName: 'Get Content',
  description: 'Get one Guardian content item by API ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Content ID', description: 'Guardian content ID such as world/2026/jun/22/example.', required: true }),
    showFields: Property.ShortText({ displayName: 'Show Fields', required: false, defaultValue: 'headline,trailText,bodyText,byline,firstPublicationDate' }),
    showTags: Property.ShortText({ displayName: 'Show Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return guardianRequest(context.auth, `/${encodeURIComponent(String(props.id)).replace(/%2F/g, '/')}`, {
      'show-fields': props.showFields ?? 'headline,trailText,bodyText,byline,firstPublicationDate',
      'show-tags': props.showTags,
    })
  },
})

const listSectionsAction = createAction({
  name: 'list_sections',
  displayName: 'List Sections',
  description: 'List Guardian Open Platform sections.',
  requireAuth: true,
  props: {},
  async run(context) {
    return guardianRequest(context.auth, '/sections')
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'Search Guardian tags by query and type.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    type: Property.ShortText({ displayName: 'Type', description: 'Tag type such as keyword, contributor, or series.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return guardianRequest(context.auth, '/tags', { q: props.query, type: props.type, 'page-size': props.pageSize ?? 25 })
  },
})

const newContentTrigger = createTrigger({
  name: 'new_content',
  displayName: 'New Content',
  description: 'Poll Guardian content search and emit content IDs not seen during the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    section: Property.ShortText({ displayName: 'Section', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    showFields: Property.ShortText({ displayName: 'Show Fields', required: false, defaultValue: 'headline,trailText,byline,firstPublicationDate' }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  sampleData: { id: 'world/2026/jun/22/example', webTitle: 'Example Guardian story' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await guardianRequest(context.auth, '/search', {
      q: props.query,
      section: props.section,
      tag: props.tag,
      'order-by': 'newest',
      'show-fields': props.showFields ?? 'headline,trailText,byline,firstPublicationDate',
      'page-size': props.pageSize ?? 25,
    })
    await context.store.put('seenIds', contentItems(data).map(itemKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await guardianRequest(context.auth, '/search', {
      q: props.query,
      section: props.section,
      tag: props.tag,
      'order-by': 'newest',
      'show-fields': props.showFields ?? 'headline,trailText,byline,firstPublicationDate',
      'page-size': props.pageSize ?? 25,
    })
    const items = contentItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    await context.store.put('seenIds', items.map(itemKey).filter(Boolean))
    return items.filter(item => !seen.has(itemKey(item)))
  },
})

export const guardianOpenPlatform = createPiece({
  displayName: 'The Guardian Open Platform',
  description: 'Search Guardian content, tags, sections, and new public-media articles.',
  logoUrl: 'https://weavz.io/integrations/guardian-open-platform.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchContentAction, getContentAction, listSectionsAction, listTagsAction],
  triggers: [newContentTrigger],
})
