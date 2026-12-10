import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.climatiq.io'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Climatiq API key. Sent as a bearer token.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseObject(value: unknown, label: string): JsonObject {
  if (typeof value === 'object' && value && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

function addParams(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function climatiqRequest(authValue: unknown, path: string, method: 'GET' | 'POST', params?: JsonObject, body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${addParams(path, params)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(authValue, 'Climatiq API key')}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Climatiq API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchEmissionFactorsAction = createAction({
  name: 'search_emission_factors',
  displayName: 'Search Emission Factors',
  description: 'Search Climatiq emission factors by text, category, sector, region, source, unit type, or data version.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    sector: Property.ShortText({ displayName: 'Sector', required: false }),
    region: Property.ShortText({ displayName: 'Region', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    unitType: Property.ShortText({ displayName: 'Unit Type', required: false }),
    dataVersion: Property.ShortText({ displayName: 'Data Version', description: 'Optional data version selector such as ^34.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    resultsPerPage: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return climatiqRequest(context.auth, '/data/v1/search', 'GET', {
      query: props.query,
      category: props.category,
      sector: props.sector,
      region: props.region,
      source: props.source,
      unit_type: props.unitType,
      data_version: props.dataVersion,
      page: props.page ?? 1,
      results_per_page: props.resultsPerPage ?? 20,
    })
  },
})

const estimateEmissionsAction = createAction({
  name: 'estimate_emissions',
  displayName: 'Estimate Emissions',
  description: 'Calculate a Climatiq basic carbon estimate from an emission_factor selector and parameters JSON body.',
  requireAuth: true,
  props: {
    emissionFactor: Property.Json({ displayName: 'Emission Factor JSON', description: 'Selector object, such as {"activity_id":"...","data_version":"^34"}.', required: true }),
    parameters: Property.Json({ displayName: 'Parameters JSON', description: 'Activity parameters accepted by the selected factor.', required: true }),
    applyInflationAdjustment: Property.Number({ displayName: 'Apply Inflation Adjustment Year', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return climatiqRequest(context.auth, '/data/v1/estimate', 'POST', undefined, {
      emission_factor: parseObject(props.emissionFactor, 'Emission Factor JSON'),
      parameters: parseObject(props.parameters, 'Parameters JSON'),
      apply_inflation_adjustment: props.applyInflationAdjustment,
    })
  },
})

const batchEstimateEmissionsAction = createAction({
  name: 'batch_estimate_emissions',
  displayName: 'Batch Estimate Emissions',
  description: 'Calculate a batch of Climatiq basic emission estimates.',
  requireAuth: true,
  props: {
    estimates: Property.Json({ displayName: 'Estimates JSON', description: 'Array or object body accepted by Climatiq batch estimate endpoint.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = parseObject(props.estimates, 'Estimates JSON')
    return climatiqRequest(context.auth, '/data/v1/estimate/batch', 'POST', undefined, body)
  },
})

const listUnitTypesAction = createAction({
  name: 'list_unit_types',
  displayName: 'List Unit Types',
  description: 'List Climatiq unit types for selecting valid activity parameters.',
  requireAuth: true,
  props: {},
  async run(context) {
    return climatiqRequest(context.auth, '/data/v1/unit-types', 'GET')
  },
})

const listDataVersionsAction = createAction({
  name: 'list_data_versions',
  displayName: 'List Data Versions',
  description: 'List Climatiq data versions available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return climatiqRequest(context.auth, '/data/v1/data-versions', 'GET')
  },
})

export const climatiq = createPiece({
  displayName: 'Climatiq',
  description: 'Climatiq emission factor search and carbon emissions calculations.',
  logoUrl: 'https://weavz.io/integrations/climatiq.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchEmissionFactorsAction, estimateEmissionsAction, batchEstimateEmissionsAction, listUnitTypesAction, listDataVersionsAction],
  triggers: [],
})
