import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.eia.gov/v2'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'EIA Open Data API key. Sent as the api_key query parameter.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && value && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

function addParams(path: string, params: JsonObject): string {
  const query = new URLSearchParams()
  const append = (key: string, value: unknown): void => {
    if (!hasValue(value)) return
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (!hasValue(item)) return
        if (typeof item === 'object') {
          for (const [childKey, childValue] of Object.entries(item as JsonObject)) append(`${key}[${index}][${childKey}]`, childValue)
        } else {
          query.append(`${key}[]`, String(item))
        }
      })
    } else if (typeof value === 'object') {
      for (const [childKey, childValue] of Object.entries(value as JsonObject)) {
        if (Array.isArray(childValue)) {
          for (const item of childValue) append(`${key}[${childKey}][]`, item)
        } else if (hasValue(childValue)) {
          append(`${key}[${childKey}]`, childValue)
        }
      }
    } else {
      query.set(key, String(value))
    }
  }
  for (const [key, value] of Object.entries(params)) append(key, value)
  return `${path}?${query.toString()}`
}

async function eiaRequest(authValue: unknown, route: string, params?: JsonObject): Promise<unknown> {
  const normalizedRoute = route.replace(/^\/+|\/+$/g, '')
  const response = await fetch(`${BASE_URL}/${addParams(normalizedRoute, { api_key: secretTextValue(authValue, 'EIA API key'), ...(params ?? {}) })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`EIA Open Data API error (${response.status}): ${text || response.statusText}`)
  return data
}

function responseRows(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const response = (data as JsonObject).response
  if (!response || typeof response !== 'object') return []
  const rows = (response as JsonObject).data
  return Array.isArray(rows) ? rows as JsonObject[] : []
}

function rowKey(row: JsonObject): string {
  return String(row.period ?? row.date ?? row.time ?? JSON.stringify(row))
}

const routeProp = Property.ShortText({
  displayName: 'API Route',
  description: 'EIA v2 route without /v2, such as electricity/rto/region-data.',
  required: true,
})

const listRouteAction = createAction({
  name: 'list_route',
  displayName: 'List Route Metadata',
  description: 'List child routes and metadata for an EIA Open Data API route.',
  requireAuth: true,
  props: {
    route: Property.ShortText({ displayName: 'API Route', description: 'Optional route without /v2, such as electricity.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return eiaRequest(context.auth, String(props.route ?? ''))
  },
})

const queryDatasetAction = createAction({
  name: 'query_dataset',
  displayName: 'Query Dataset',
  description: 'Query an EIA v2 dataset with data columns, facets, frequency, sorting, and date bounds.',
  requireAuth: true,
  props: {
    route: routeProp,
    data: Property.ShortText({ displayName: 'Data Columns', description: 'Comma-separated data columns, such as value.', required: false, defaultValue: 'value' }),
    frequency: Property.ShortText({ displayName: 'Frequency', description: 'Optional frequency such as hourly, daily, monthly, quarterly, or annual.', required: false }),
    facets: Property.Json({ displayName: 'Facets JSON', description: 'Optional object of EIA facets to arrays or scalar values.', required: false }),
    start: Property.ShortText({ displayName: 'Start', description: 'Optional route-specific start period.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'Optional route-specific end period.', required: false }),
    sortColumn: Property.ShortText({ displayName: 'Sort Column', required: false, defaultValue: 'period' }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    length: Property.Number({ displayName: 'Length', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const dataColumns = String(props.data ?? 'value').split(',').map(item => item.trim()).filter(Boolean)
    return eiaRequest(context.auth, `${String(props.route)}/data`, {
      frequency: props.frequency,
      data: dataColumns,
      facets: parseObject(props.facets, 'Facets JSON'),
      start: props.start,
      end: props.end,
      sort: [{ column: props.sortColumn ?? 'period', direction: props.sortDirection ?? 'desc' }],
      offset: props.offset ?? 0,
      length: props.length ?? 100,
    })
  },
})

const listFacetsAction = createAction({
  name: 'list_facets',
  displayName: 'List Facets',
  description: 'List allowed facet values for an EIA v2 dataset route and facet ID.',
  requireAuth: true,
  props: {
    route: routeProp,
    facetId: Property.ShortText({ displayName: 'Facet ID', description: 'Facet ID such as respondent, stateid, or sectorid.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return eiaRequest(context.auth, `${String(props.route)}/facet/${String(props.facetId)}`)
  },
})

const queryElectricityRtoAction = createAction({
  name: 'query_electricity_rto_region_data',
  displayName: 'Query Electricity RTO Region Data',
  description: 'Query EIA electricity RTO region demand, price, interchange, or generation time-series data.',
  requireAuth: true,
  props: {
    respondent: Property.ShortText({ displayName: 'Respondent', description: 'Balancing authority or market code, such as CISO, ERCO, or PJM.', required: false }),
    type: Property.ShortText({ displayName: 'Type', description: 'Optional EIA type facet such as D, NG, TI, or DF.', required: false }),
    start: Property.ShortText({ displayName: 'Start', description: 'Optional period start.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'Optional period end.', required: false }),
    length: Property.Number({ displayName: 'Length', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return eiaRequest(context.auth, 'electricity/rto/region-data/data', {
      frequency: 'hourly',
      data: ['value'],
      facets: parseObject({ respondent: props.respondent, type: props.type }, 'Facets JSON'),
      start: props.start,
      end: props.end,
      sort: [{ column: 'period', direction: 'desc' }],
      length: props.length ?? 100,
    })
  },
})

const newDatasetRowsTrigger = createTrigger({
  name: 'new_dataset_rows',
  displayName: 'New Dataset Rows',
  description: 'Triggers when newly returned EIA dataset periods or row keys appear after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    route: routeProp,
    data: Property.ShortText({ displayName: 'Data Columns', required: false, defaultValue: 'value' }),
    frequency: Property.ShortText({ displayName: 'Frequency', required: false }),
    facets: Property.Json({ displayName: 'Facets JSON', required: false }),
    length: Property.Number({ displayName: 'Length', required: false, defaultValue: 50 }),
  },
  sampleData: { period: '2026-06-22T10', value: 1234 },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await eiaRequest(context.auth, `${String(props.route)}/data`, {
      frequency: props.frequency,
      data: String(props.data ?? 'value').split(',').map(item => item.trim()).filter(Boolean),
      facets: parseObject(props.facets, 'Facets JSON'),
      sort: [{ column: 'period', direction: 'desc' }],
      length: props.length ?? 50,
    })
    await context.store.put('seenIds', responseRows(data).map(rowKey))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await eiaRequest(context.auth, `${String(props.route)}/data`, {
      frequency: props.frequency,
      data: String(props.data ?? 'value').split(',').map(item => item.trim()).filter(Boolean),
      facets: parseObject(props.facets, 'Facets JSON'),
      sort: [{ column: 'period', direction: 'desc' }],
      length: props.length ?? 50,
    })
    const items = responseRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(rowKey)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(rowKey(item)))
  },
})

export const eiaOpenData = createPiece({
  displayName: 'EIA Open Data',
  description: 'U.S. Energy Information Administration Open Data API v2 datasets, facets, and electricity market time series.',
  logoUrl: 'https://weavz.io/integrations/eia-open-data.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [listRouteAction, queryDatasetAction, listFacetsAction, queryElectricityRtoAction],
  triggers: [newDatasetRowsTrigger],
})
