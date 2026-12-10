import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.inaturalist.org/v1'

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
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function inatRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`iNaturalist API error (${response.status}): ${text || response.statusText}`)
  return data
}

function results(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).results
  return Array.isArray(value) ? value as JsonObject[] : []
}

const searchObservationsAction = createAction({
  name: 'search_observations',
  displayName: 'Search Observations',
  description: 'Search public iNaturalist observations by taxon, user, place, date, quality grade, or bounding box.',
  requireAuth: false,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    taxon_id: Property.ShortText({ displayName: 'Taxon ID', required: false }),
    user_id: Property.ShortText({ displayName: 'User ID or Login', required: false }),
    place_id: Property.ShortText({ displayName: 'Place ID', required: false }),
    project_id: Property.ShortText({ displayName: 'Project ID', required: false }),
    d1: Property.ShortText({ displayName: 'Observed On or After', description: 'Optional date in YYYY-MM-DD format.', required: false }),
    d2: Property.ShortText({ displayName: 'Observed On or Before', description: 'Optional date in YYYY-MM-DD format.', required: false }),
    created_d1: Property.ShortText({ displayName: 'Created On or After', required: false }),
    created_d2: Property.ShortText({ displayName: 'Created On or Before', required: false }),
    quality_grade: Property.ShortText({ displayName: 'Quality Grade', description: 'Optional grade such as research, needs_id, or casual.', required: false }),
    swlat: Property.ShortText({ displayName: 'Southwest Latitude', required: false }),
    swlng: Property.ShortText({ displayName: 'Southwest Longitude', required: false }),
    nelat: Property.ShortText({ displayName: 'Northeast Latitude', required: false }),
    nelng: Property.ShortText({ displayName: 'Northeast Longitude', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return inatRequest('/observations', clean({
      q: props.q,
      taxon_id: props.taxon_id,
      user_id: props.user_id,
      place_id: props.place_id,
      project_id: props.project_id,
      d1: props.d1,
      d2: props.d2,
      created_d1: props.created_d1,
      created_d2: props.created_d2,
      quality_grade: props.quality_grade,
      swlat: props.swlat,
      swlng: props.swlng,
      nelat: props.nelat,
      nelng: props.nelng,
      per_page: props.per_page ?? 30,
      page: props.page ?? 1,
      order_by: 'created_at',
      order: 'desc',
    }))
  },
})

const getObservationAction = createAction({
  name: 'get_observation',
  displayName: 'Get Observation',
  description: 'Get a public iNaturalist observation by ID.',
  requireAuth: false,
  props: { observationId: Property.ShortText({ displayName: 'Observation ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return inatRequest(`/observations/${encodeURIComponent(String(props.observationId))}`)
  },
})

const searchTaxaAction = createAction({
  name: 'search_taxa',
  displayName: 'Search Taxa',
  description: 'Search iNaturalist taxa by name, rank, and active status.',
  requireAuth: false,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    rank: Property.ShortText({ displayName: 'Rank', required: false }),
    is_active: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return inatRequest('/taxa', clean({ q: props.q, rank: props.rank, is_active: props.is_active, per_page: props.per_page ?? 30 }))
  },
})

const getTaxonAction = createAction({
  name: 'get_taxon',
  displayName: 'Get Taxon',
  description: 'Get iNaturalist taxon details by ID.',
  requireAuth: false,
  props: { taxonId: Property.ShortText({ displayName: 'Taxon ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return inatRequest(`/taxa/${encodeURIComponent(String(props.taxonId))}`)
  },
})

const autocompletePlacesAction = createAction({
  name: 'autocomplete_places',
  displayName: 'Autocomplete Places',
  description: 'Find iNaturalist places for observation filters.',
  requireAuth: false,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return inatRequest('/places/autocomplete', clean({ q: props.q, per_page: props.per_page ?? 20 }))
  },
})

const newObservationsTrigger = createTrigger({
  name: 'new_observations',
  displayName: 'New Observations',
  description: 'Triggers when newly seen public iNaturalist observations appear for a bounded search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    taxon_id: Property.ShortText({ displayName: 'Taxon ID', required: false }),
    user_id: Property.ShortText({ displayName: 'User ID or Login', required: false }),
    place_id: Property.ShortText({ displayName: 'Place ID', required: false }),
    project_id: Property.ShortText({ displayName: 'Project ID', required: false }),
    quality_grade: Property.ShortText({ displayName: 'Quality Grade', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 123, species_guess: 'Monarch', observed_on: '2026-06-22' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await inatRequest('/observations', clean({
      taxon_id: props.taxon_id,
      user_id: props.user_id,
      place_id: props.place_id,
      project_id: props.project_id,
      quality_grade: props.quality_grade,
      per_page: props.per_page ?? 50,
      order_by: 'created_at',
      order: 'desc',
    }))
    await context.store.put('seenIds', results(data).map(item => String(item.id ?? '')).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await inatRequest('/observations', clean({
      taxon_id: props.taxon_id,
      user_id: props.user_id,
      place_id: props.place_id,
      project_id: props.project_id,
      quality_grade: props.quality_grade,
      per_page: props.per_page ?? 50,
      order_by: 'created_at',
      order: 'desc',
    }))
    const items = results(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(item => String(item.id ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(String(item.id ?? '')))
  },
})

export const inaturalist = createPiece({
  displayName: 'iNaturalist',
  description: 'Public biodiversity observations, taxa, places, and citizen-science discovery from iNaturalist.',
  logoUrl: 'https://weavz.io/integrations/inaturalist.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchObservationsAction, getObservationAction, searchTaxaAction, getTaxonAction, autocompletePlacesAction],
  triggers: [newObservationsTrigger],
})
