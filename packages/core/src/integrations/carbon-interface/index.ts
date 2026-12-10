import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.carboninterface.com/api/v1'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Carbon Interface API key. Sent as a bearer token.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseBody(value: unknown, label: string): JsonObject {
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

async function carbonInterfaceRequest(authValue: unknown, path: string, method = 'GET', params?: JsonObject, body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${addParams(path, params)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(authValue, 'Carbon Interface API key')}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Carbon Interface API error (${response.status}): ${text || response.statusText}`)
  return data
}

const createEstimateAction = createAction({
  name: 'create_estimate',
  displayName: 'Create Estimate',
  description: 'Create a Carbon Interface emissions estimate for electricity, flight, shipping, vehicle, or fuel combustion activity.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Estimate Type',
      required: true,
      options: {
        options: [
          { label: 'Electricity', value: 'electricity' },
          { label: 'Flight', value: 'flight' },
          { label: 'Shipping', value: 'shipping' },
          { label: 'Vehicle', value: 'vehicle' },
          { label: 'Fuel combustion', value: 'fuel_combustion' },
        ],
      },
    }),
    attributes: Property.Json({ displayName: 'Attributes JSON', description: 'Attributes object for the selected Carbon Interface estimate type.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return carbonInterfaceRequest(context.auth, '/estimates', 'POST', undefined, {
      type: props.type,
      ...parseBody(props.attributes, 'Attributes JSON'),
    })
  },
})

const getEstimateAction = createAction({
  name: 'get_estimate',
  displayName: 'Get Estimate',
  description: 'Retrieve a Carbon Interface emissions estimate by ID.',
  requireAuth: true,
  props: { estimateId: Property.ShortText({ displayName: 'Estimate ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return carbonInterfaceRequest(context.auth, `/estimates/${encodeURIComponent(String(props.estimateId))}`)
  },
})

const listVehicleMakesAction = createAction({
  name: 'list_vehicle_makes',
  displayName: 'List Vehicle Makes',
  description: 'List vehicle makes available for Carbon Interface vehicle emission estimates.',
  requireAuth: true,
  props: {},
  async run(context) {
    return carbonInterfaceRequest(context.auth, '/vehicle_makes')
  },
})

const listVehicleModelsAction = createAction({
  name: 'list_vehicle_models',
  displayName: 'List Vehicle Models',
  description: 'List vehicle models for a Carbon Interface vehicle make.',
  requireAuth: true,
  props: { makeId: Property.ShortText({ displayName: 'Vehicle Make ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return carbonInterfaceRequest(context.auth, `/vehicle_makes/${encodeURIComponent(String(props.makeId))}/vehicle_models`)
  },
})

const listVehicleModelYearsAction = createAction({
  name: 'list_vehicle_model_years',
  displayName: 'List Vehicle Model Years',
  description: 'List vehicle model years for a Carbon Interface vehicle model.',
  requireAuth: true,
  props: {
    makeId: Property.ShortText({ displayName: 'Vehicle Make ID', required: true }),
    modelId: Property.ShortText({ displayName: 'Vehicle Model ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return carbonInterfaceRequest(context.auth, `/vehicle_makes/${encodeURIComponent(String(props.makeId))}/vehicle_models/${encodeURIComponent(String(props.modelId))}/vehicle_model_years`)
  },
})

export const carbonInterface = createPiece({
  displayName: 'Carbon Interface',
  description: 'Carbon Interface emissions estimates for electricity, flights, shipping, vehicles, and fuel combustion.',
  logoUrl: 'https://weavz.io/integrations/carbon-interface.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [createEstimateAction, getEstimateAction, listVehicleMakesAction, listVehicleModelsAction, listVehicleModelYearsAction],
  triggers: [],
})
