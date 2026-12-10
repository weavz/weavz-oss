import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
const BASE_URL = 'https://api.amp.active.com/v2'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function activeRequest(auth: unknown, path: string, query: JsonObject) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(compactObject({ ...query, api_key: secretTextValue(auth, 'ACTIVE Network API key') }))) url.searchParams.set(key, String(value))
  const response = await fetch(url.toString())
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`ACTIVE Network API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchActivitiesAction = createAction({
  name: 'search_activities',
  displayName: 'Search Activities',
  description: 'Search ACTIVE Network public activity, class, event, camp, and parks-and-recreation listings.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    near: Property.ShortText({ displayName: 'Near', description: 'Place string such as San Diego,CA,US.', required: false }),
    latLon: Property.ShortText({ displayName: 'Latitude/Longitude', description: 'Comma-separated lat,long.', required: false }),
    radius: Property.Number({ displayName: 'Radius Miles', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    topic: Property.ShortText({ displayName: 'Topic', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date Range', description: 'ACTIVE range syntax such as 2026-07-01..', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date Range', required: false }),
    kids: Property.Checkbox({ displayName: 'Kids Only', required: false, defaultValue: false }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    sort: Property.StaticDropdown({ displayName: 'Sort', required: false, options: { options: [
      { label: 'Relevance', value: '' },
      { label: 'Date Ascending', value: 'date_asc' },
      { label: 'Date Descending', value: 'date_desc' },
      { label: 'Distance', value: 'distance' },
    ] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return activeRequest(context.auth, '/search', compactObject({
      query: props.query,
      near: props.near,
      lat_lon: props.latLon,
      radius: props.radius,
      category: props.category,
      topic: props.topic,
      start_date: props.startDate,
      end_date: props.endDate,
      kids: props.kids === true ? true : undefined,
      current_page: boundedNumber(props.currentPage, 1, 1, 1000),
      per_page: boundedNumber(props.perPage, 25, 1, 100),
      sort: props.sort,
    }))
  },
})

const getActivityAction = createAction({
  name: 'get_activity',
  displayName: 'Get Activity',
  description: 'Get one ACTIVE Network activity by asset GUID using the search API.',
  requireAuth: true,
  props: { assetGuid: Property.ShortText({ displayName: 'Asset GUID', required: true }) },
  async run(context) {
    const { assetGuid } = context.propsValue as { assetGuid: string }
    return activeRequest(context.auth, '/search', { asset_guid: assetGuid, per_page: 1 })
  },
})

const listFacetsAction = createAction({
  name: 'list_facets',
  displayName: 'List Facets',
  description: 'Return facet counts for ACTIVE Network search fields such as topicName or categoryName.',
  requireAuth: true,
  props: {
    facets: Property.ShortText({ displayName: 'Facets', description: 'Comma-delimited facet fields.', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    near: Property.ShortText({ displayName: 'Near', required: false }),
  },
  async run(context) {
    const { facets, query, near } = context.propsValue as { facets: string; query?: string; near?: string }
    return activeRequest(context.auth, '/search', { facets, query, near, per_page: 0 })
  },
})

const newActivityTrigger = createTrigger({
  name: 'new_activity',
  displayName: 'New Activity',
  description: 'Poll ACTIVE Network activities by query/location and emit assets first seen after the baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    near: Property.ShortText({ displayName: 'Near', required: false }),
    topic: Property.ShortText({ displayName: 'Topic', required: false }),
  },
  sampleData: { assetGuid: '7e6cb77e-6fba-4231-95b0-1563CD6988AC', assetName: 'Parks and Recreation Class', createdDate: '2026-06-22T00:00:00' },
  async onEnable(context) { await context.store.put('active-network:lastSeen', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('active-network:lastSeen') },
  async run(context) {
    const lastSeen = await context.store.get<string>('active-network:lastSeen')
    const nextSeen = new Date().toISOString()
    if (!lastSeen) {
      await context.store.put('active-network:lastSeen', nextSeen)
      return []
    }
    const { query, near, topic } = context.propsValue as { query?: string; near?: string; topic?: string }
    const result = await activeRequest(context.auth, '/search', { query, near, topic, sort: 'date_desc', per_page: 50 }) as JsonObject
    await context.store.put('active-network:lastSeen', nextSeen)
    const rows = Array.isArray(result.results) ? result.results : []
    return rows.filter((row) => {
      const value = row && typeof row === 'object' ? ((row as JsonObject).createdDate ?? (row as JsonObject).modifiedDate) : undefined
      return typeof value === 'string' && new Date(value).getTime() >= new Date(lastSeen).getTime()
    })
  },
})

export const activeNetwork = createPiece({
  displayName: 'ACTIVE Network',
  description: 'Search public ACTIVE Network activities, classes, camps, events, and parks-and-recreation listings.',
  logoUrl: 'https://weavz.io/integrations/active-network.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: 'Search API Key', description: 'ACTIVE Network Activity Search API key.', required: true }),
  actions: [searchActivitiesAction, getActivityAction, listFacetsAction],
  triggers: [newActivityTrigger],
})
