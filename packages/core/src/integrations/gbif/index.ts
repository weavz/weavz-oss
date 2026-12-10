import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.gbif.org/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) query.append(key, String(item))
      continue
    }
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function gbifRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`GBIF API error (${response.status}): ${text || response.statusText}`)
  return data
}

function parseCsv(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value !== 'string') return undefined
  const items = value.split(',').map(item => item.trim()).filter(Boolean)
  return items.length ? items : undefined
}

function resultItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const results = (data as JsonObject).results
  return Array.isArray(results) ? results as JsonObject[] : []
}

const searchOccurrencesAction = createAction({
  name: 'search_occurrences',
  displayName: 'Search Occurrences',
  description: 'Search GBIF occurrence records with bounded pagination and explicit taxon, place, date, and basis filters.',
  requireAuth: false,
  props: {
    scientificName: Property.ShortText({ displayName: 'Scientific Name', required: false }),
    taxonKey: Property.Number({ displayName: 'Taxon Key', required: false }),
    country: Property.ShortText({ displayName: 'Country Code', description: 'Optional ISO 3166-1 alpha-2 country code.', required: false }),
    stateProvince: Property.ShortText({ displayName: 'State or Province', required: false }),
    year: Property.ShortText({ displayName: 'Year or Range', description: 'Optional year or comma range accepted by GBIF, such as 2024 or 2020,2024.', required: false }),
    eventDate: Property.ShortText({ displayName: 'Event Date', description: 'Optional GBIF eventDate value such as 2026-06-01 or 2026-06-01,2026-06-22.', required: false }),
    basisOfRecord: Property.ShortText({ displayName: 'Basis of Record', description: 'Optional value such as HUMAN_OBSERVATION or PRESERVED_SPECIMEN.', required: false }),
    hasCoordinate: Property.Checkbox({ displayName: 'Has Coordinate', required: false }),
    geometry: Property.LongText({ displayName: 'WKT Geometry', description: 'Optional WKT polygon or geometry filter.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gbifRequest('/occurrence/search', clean({
      scientificName: props.scientificName,
      taxonKey: props.taxonKey,
      country: props.country,
      stateProvince: props.stateProvince,
      year: props.year,
      eventDate: props.eventDate,
      basisOfRecord: props.basisOfRecord,
      hasCoordinate: props.hasCoordinate,
      geometry: props.geometry,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getOccurrenceAction = createAction({
  name: 'get_occurrence',
  displayName: 'Get Occurrence',
  description: 'Get one GBIF occurrence record by key.',
  requireAuth: false,
  props: { key: Property.ShortText({ displayName: 'Occurrence Key', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gbifRequest(`/occurrence/${encodeURIComponent(String(props.key))}`)
  },
})

const matchSpeciesAction = createAction({
  name: 'match_species',
  displayName: 'Match Species',
  description: 'Match a scientific name to the GBIF backbone taxonomy.',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Scientific Name', required: true }),
    kingdom: Property.ShortText({ displayName: 'Kingdom', required: false }),
    rank: Property.ShortText({ displayName: 'Rank', required: false }),
    strict: Property.Checkbox({ displayName: 'Strict', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gbifRequest('/species/match', clean({ name: props.name, kingdom: props.kingdom, rank: props.rank, strict: props.strict }))
  },
})

const searchSpeciesAction = createAction({
  name: 'search_species',
  displayName: 'Search Species',
  description: 'Search GBIF backbone species and checklist usages.',
  requireAuth: false,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    rank: Property.ShortText({ displayName: 'Rank', required: false }),
    highertaxonKey: Property.Number({ displayName: 'Higher Taxon Key', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional status such as ACCEPTED or SYNONYM.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gbifRequest('/species/search', clean({
      q: props.q,
      rank: props.rank,
      highertaxonKey: props.highertaxonKey,
      status: props.status,
      limit: props.limit ?? 25,
      offset: props.offset,
    }))
  },
})

const searchDatasetsAction = createAction({
  name: 'search_datasets',
  displayName: 'Search Datasets',
  description: 'Search GBIF datasets by query, type, publishing country, and keyword.',
  requireAuth: false,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    type: Property.ShortText({ displayName: 'Dataset Type', description: 'Optional type such as OCCURRENCE or CHECKLIST.', required: false }),
    publishingCountry: Property.ShortText({ displayName: 'Publishing Country', required: false }),
    keyword: Property.ShortText({ displayName: 'Keywords', description: 'Optional comma-separated keywords.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gbifRequest('/dataset/search', clean({
      q: props.q,
      type: props.type,
      publishingCountry: props.publishingCountry,
      keyword: parseCsv(props.keyword),
      limit: props.limit ?? 25,
      offset: props.offset,
    }))
  },
})

const newOccurrencesTrigger = createTrigger({
  name: 'new_occurrences',
  displayName: 'New Occurrences',
  description: 'Triggers when newly seen GBIF occurrence keys appear for a bounded occurrence search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    scientificName: Property.ShortText({ displayName: 'Scientific Name', required: false }),
    taxonKey: Property.Number({ displayName: 'Taxon Key', required: false }),
    country: Property.ShortText({ displayName: 'Country Code', required: false }),
    basisOfRecord: Property.ShortText({ displayName: 'Basis of Record', required: false, defaultValue: 'HUMAN_OBSERVATION' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { key: 123456789, scientificName: 'Danaus plexippus', country: 'US' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await gbifRequest('/occurrence/search', clean({
      scientificName: props.scientificName,
      taxonKey: props.taxonKey,
      country: props.country,
      basisOfRecord: props.basisOfRecord,
      limit: props.limit ?? 50,
      offset: 0,
    }))
    await context.store.put('seenKeys', resultItems(data).map(item => String(item.key ?? '')).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenKeys', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await gbifRequest('/occurrence/search', clean({
      scientificName: props.scientificName,
      taxonKey: props.taxonKey,
      country: props.country,
      basisOfRecord: props.basisOfRecord,
      limit: props.limit ?? 50,
      offset: 0,
    }))
    const items = resultItems(data)
    const seen = new Set((await context.store.get('seenKeys') as string[] | undefined) ?? [])
    const keys = items.map(item => String(item.key ?? '')).filter(Boolean)
    await context.store.put('seenKeys', keys)
    return items.filter(item => !seen.has(String(item.key ?? '')))
  },
})

export const gbif = createPiece({
  displayName: 'GBIF',
  description: 'Biodiversity occurrences, species taxonomy, and dataset discovery from the Global Biodiversity Information Facility.',
  logoUrl: 'https://weavz.io/integrations/gbif.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchOccurrencesAction, getOccurrenceAction, matchSpeciesAction, searchSpeciesAction, searchDatasetsAction],
  triggers: [newOccurrencesTrigger],
})
