import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.crossref.org'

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

async function crossrefRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Crossref API error (${response.status}): ${text || response.statusText}`)
  return data
}

function items(data: unknown): JsonObject[] {
  const object = data && typeof data === 'object' ? data as JsonObject : {}
  const message = object.message && typeof object.message === 'object' ? object.message as JsonObject : {}
  return Array.isArray(message.items) ? message.items.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10)
}

const workListProps = {
  query: Property.ShortText({ displayName: 'Query', required: false }),
  filter: Property.LongText({ displayName: 'Filter', description: 'Crossref filter syntax, for example from-pub-date:2026-01-01,type:journal-article.', required: false }),
  rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 25 }),
  offset: Property.Number({ displayName: 'Offset', required: false }),
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Use * for first cursor page, then message.next-cursor.', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', description: 'For example indexed, published, score, deposited, issued.', required: false }),
  order: Property.StaticDropdown({
    displayName: 'Order',
    required: false,
    options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
  }),
  mailto: Property.ShortText({ displayName: 'Contact Email', description: 'Optional Crossref polite-pool mailto.', required: false }),
  select: Property.LongText({ displayName: 'Select Fields', description: 'Optional comma-separated fields.', required: false }),
}

function workListParams(props: JsonObject): JsonObject {
  return {
    query: props.query,
    filter: props.filter,
    rows: props.rows ?? 25,
    offset: props.offset,
    cursor: props.cursor,
    sort: props.sort,
    order: props.order,
    mailto: props.mailto,
    select: props.select,
  }
}

const searchWorksAction = createAction({
  name: 'search_works',
  displayName: 'Search Works',
  description: 'Search Crossref content metadata records with filters, cursor pagination, and polite-pool contact support.',
  requireAuth: false,
  props: { ...workListProps },
  async run(context) {
    return crossrefRequest('/works', workListParams(context.propsValue as JsonObject))
  },
})

const getWorkAction = createAction({
  name: 'get_work',
  displayName: 'Get Work',
  description: 'Retrieve Crossref metadata for one DOI.',
  requireAuth: false,
  props: {
    doi: Property.ShortText({ displayName: 'DOI', required: true }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { doi: string; mailto?: string }
    return crossrefRequest(`/works/${encodeURIComponent(props.doi.trim())}`, { mailto: props.mailto })
  },
})

const searchFundersAction = createAction({
  name: 'search_funders',
  displayName: 'Search Funders',
  description: 'Search the Crossref Open Funder Registry.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return crossrefRequest('/funders', { query: props.query, rows: props.rows ?? 25, offset: props.offset, mailto: props.mailto })
  },
})

const getFunderAction = createAction({
  name: 'get_funder',
  displayName: 'Get Funder',
  description: 'Get one Crossref funder by Open Funder Registry DOI suffix.',
  requireAuth: false,
  props: {
    funderId: Property.ShortText({ displayName: 'Funder ID', description: 'Funder DOI suffix, such as 501100000780.', required: true }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { funderId: string; mailto?: string }
    return crossrefRequest(`/funders/${encodeURIComponent(props.funderId.trim())}`, { mailto: props.mailto })
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Crossref member organizations.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return crossrefRequest('/members', { query: props.query, rows: props.rows ?? 25, offset: props.offset, mailto: props.mailto })
  },
})

const getJournalAction = createAction({
  name: 'get_journal',
  displayName: 'Get Journal',
  description: 'Get Crossref journal metadata by ISSN.',
  requireAuth: false,
  props: {
    issn: Property.ShortText({ displayName: 'ISSN', required: true }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { issn: string; mailto?: string }
    return crossrefRequest(`/journals/${encodeURIComponent(props.issn.trim())}`, { mailto: props.mailto })
  },
})

const updatedWorksTrigger = createTrigger({
  name: 'updated_works',
  displayName: 'Updated Works',
  description: 'Poll for Crossref works newly indexed or updated after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    extraFilter: Property.LongText({ displayName: 'Extra Filter', required: false }),
    fromIndexDate: Property.ShortText({ displayName: 'From Index Date', description: 'YYYY-MM-DD. Defaults to today on first enable.', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 25 }),
    mailto: Property.ShortText({ displayName: 'Contact Email', required: false }),
  },
  sampleData: { DOI: '10.5555/example', title: ['Example record'] },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const fromDate = typeof props.fromIndexDate === 'string' && props.fromIndexDate ? props.fromIndexDate : todayDate()
    const filter = [`from-index-date:${fromDate}`, props.extraFilter].filter(Boolean).join(',')
    const data = await crossrefRequest('/works', { query: props.query, filter, rows: props.rows ?? 25, sort: 'indexed', order: 'desc', mailto: props.mailto })
    await context.store.put('seenDois', items(data).map(item => String(item.DOI ?? '')).filter(Boolean))
    await context.store.put('fromIndexDate', fromDate)
  },
  async onDisable(context) {
    await context.store.put('seenDois', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fromDate = (await context.store.get('fromIndexDate') as string | undefined) || todayDate()
    const filter = [`from-index-date:${fromDate}`, props.extraFilter].filter(Boolean).join(',')
    const data = await crossrefRequest('/works', { query: props.query, filter, rows: props.rows ?? 25, sort: 'indexed', order: 'desc', mailto: props.mailto })
    const found = items(data)
    const seen = new Set((await context.store.get('seenDois') as string[] | undefined) ?? [])
    const dois = found.map(item => String(item.DOI ?? '')).filter(Boolean)
    await context.store.put('seenDois', dois)
    return found.filter(item => !seen.has(String(item.DOI ?? '')))
  },
})

export const crossref = createPiece({
  displayName: 'Crossref',
  description: 'Search Crossref DOI metadata, funders, members, journals, and recently indexed scholarly works.',
  logoUrl: 'https://weavz.io/integrations/crossref.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.None(),
  actions: [searchWorksAction, getWorkAction, searchFundersAction, getFunderAction, listMembersAction, getJournalAction],
  triggers: [updatedWorksTrigger],
})
