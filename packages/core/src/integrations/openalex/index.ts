import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.openalex.org'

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

async function openAlexRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OpenAlex API error (${response.status}): ${text || response.statusText}`)
  return data
}

function works(data: unknown): JsonObject[] {
  const object = data && typeof data === 'object' ? data as JsonObject : {}
  return Array.isArray(object.results) ? object.results.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function normalizeEntityId(value: string): string {
  const trimmed = value.trim()
  if (/^10\.\S+\/\S+/i.test(trimmed)) return `doi:${trimmed}`
  if (trimmed.startsWith('https://doi.org/')) return `doi:${trimmed.slice('https://doi.org/'.length)}`
  return trimmed
}

const listProps = {
  search: Property.ShortText({ displayName: 'Search', required: false }),
  filter: Property.LongText({ displayName: 'Filter', description: 'OpenAlex filter syntax, for example publication_year:2026 or authors_count:>2.', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', description: 'OpenAlex sort syntax, for example cited_by_count:desc.', required: false }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  page: Property.Number({ displayName: 'Page', required: false }),
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Use * for first cursor page, then meta.next_cursor.', required: false }),
  mailto: Property.ShortText({ displayName: 'Contact Email', description: 'Optional mailto parameter for OpenAlex polite access.', required: false }),
  select: Property.LongText({ displayName: 'Select Fields', description: 'Optional comma-separated OpenAlex fields.', required: false }),
}

function listParams(props: JsonObject): JsonObject {
  return {
    search: props.search,
    filter: props.filter,
    sort: props.sort,
    per_page: props.perPage ?? 25,
    page: props.page,
    cursor: props.cursor,
    mailto: props.mailto,
    select: props.select,
  }
}

const searchWorksAction = createAction({
  name: 'search_works',
  displayName: 'Search Works',
  description: 'Search OpenAlex scholarly works, including articles, books, datasets, and theses.',
  requireAuth: false,
  props: { ...listProps },
  async run(context) {
    return openAlexRequest('/works', listParams(context.propsValue as JsonObject))
  },
})

const getWorkAction = createAction({
  name: 'get_work',
  displayName: 'Get Work',
  description: 'Get one OpenAlex work by OpenAlex ID, DOI URL, or DOI.',
  requireAuth: false,
  props: {
    id: Property.ShortText({ displayName: 'OpenAlex ID or DOI', required: true }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { id: string; mailto?: string }
    return openAlexRequest(`/works/${encodeURIComponent(normalizeEntityId(props.id))}`, { mailto: props.mailto })
  },
})

function searchEntityAction(entity: string, displayName: string, description: string) {
  return createAction({
    name: `search_${entity}`,
    displayName: `Search ${displayName}`,
    description,
    requireAuth: false,
    props: { ...listProps },
    async run(context) {
      return openAlexRequest(`/${entity}`, listParams(context.propsValue as JsonObject))
    },
  })
}

function getEntityAction(entity: string, singular: string) {
  return createAction({
    name: `get_${singular}`,
    displayName: `Get ${singular.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}`,
    description: `Get one OpenAlex ${singular.replace(/_/g, ' ')} by OpenAlex ID.`,
    requireAuth: false,
    props: {
      id: Property.ShortText({ displayName: 'OpenAlex ID', required: true }),
      mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; mailto?: string }
      return openAlexRequest(`/${entity}/${encodeURIComponent(props.id.trim())}`, { mailto: props.mailto })
    },
  })
}

const newWorksTrigger = createTrigger({
  name: 'new_works',
  displayName: 'New Works',
  description: 'Poll for newly seen OpenAlex works matching a search and publication-date filter after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    extraFilter: Property.LongText({ displayName: 'Extra Filter', description: 'Optional additional OpenAlex work filter syntax.', required: false }),
    fromPublicationDate: Property.ShortText({ displayName: 'From Publication Date', description: 'YYYY-MM-DD. Defaults to today on first run.', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  sampleData: { id: 'https://openalex.org/W0000000000', display_name: 'Example work', publication_date: '2026-01-01' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const fromDate = typeof props.fromPublicationDate === 'string' && props.fromPublicationDate ? props.fromPublicationDate : new Date().toISOString().slice(0, 10)
    const filter = [`from_publication_date:${fromDate}`, props.extraFilter].filter(Boolean).join(',')
    const data = await openAlexRequest('/works', {
      search: props.search,
      filter,
      sort: 'publication_date:desc',
      per_page: props.perPage ?? 25,
      mailto: props.mailto,
    })
    await context.store.put('seenIds', works(data).map(work => String(work.id ?? '')).filter(Boolean))
    await context.store.put('fromPublicationDate', fromDate)
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fromDate = (await context.store.get('fromPublicationDate') as string | undefined) || new Date().toISOString().slice(0, 10)
    const filter = [`from_publication_date:${fromDate}`, props.extraFilter].filter(Boolean).join(',')
    const data = await openAlexRequest('/works', {
      search: props.search,
      filter,
      sort: 'publication_date:desc',
      per_page: props.perPage ?? 25,
      mailto: props.mailto,
    })
    const items = works(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(item => String(item.id ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(String(item.id ?? '')))
  },
})

export const openalex = createPiece({
  displayName: 'OpenAlex',
  description: 'Search and retrieve open scholarly works, authors, institutions, sources, funders, and topics from OpenAlex.',
  logoUrl: 'https://weavz.io/integrations/openalex.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [
    searchWorksAction,
    getWorkAction,
    searchEntityAction('authors', 'Authors', 'Search OpenAlex disambiguated author profiles.'),
    getEntityAction('authors', 'author'),
    searchEntityAction('institutions', 'Institutions', 'Search OpenAlex research institutions and organizations.'),
    getEntityAction('institutions', 'institution'),
    searchEntityAction('funders', 'Funders', 'Search OpenAlex funding agencies.'),
    getEntityAction('funders', 'funder'),
    searchEntityAction('sources', 'Sources', 'Search OpenAlex journals, repositories, conferences, and other sources.'),
    getEntityAction('sources', 'source'),
  ],
  triggers: [newWorksTrigger],
})
