import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type ArcgisAuth = { token?: string }

const auth = PieceAuth.CustomAuth({
  displayName: 'ArcGIS Token',
  description: 'Optional ArcGIS API key, OAuth access token, or portal token. Public feature services can be queried without a token.',
  required: true,
  props: {
    token: PieceAuth.SecretText({ displayName: 'Token', required: false }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function token(authValue: unknown): string | undefined {
  if (!authValue) return undefined
  return customAuthProps<ArcgisAuth>(authValue, 'ArcGIS connection').token?.trim() || undefined
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

function featureLayerUrl(value: unknown): string {
  return normalizePublicHttpsServiceUrl(value, 'Feature Layer URL').replace(/\/+$/, '')
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function arcgisRequest(authValue: unknown, method: 'GET' | 'POST', layerUrl: string, operation: string, params: JsonObject): Promise<unknown> {
  const url = new URL(`${layerUrl}/${operation}`)
  const payload = { f: 'json', token: token(authValue), ...params }
  const headers: Record<string, string> = { Accept: 'application/json' }
  let body: string | undefined
  if (method === 'GET') {
    for (const [key, value] of Object.entries(payload)) {
      if (hasValue(value)) url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  } else {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries(payload)) {
      if (hasValue(value)) form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = form.toString()
  }

  const response = await fetch(url.toString(), { method, headers, body })
  const data = await parseResponse(response)
  if (!response.ok || (data && typeof data === 'object' && 'error' in data)) {
    throw new Error(`ArcGIS REST API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const layerUrlProp = Property.ShortText({
  displayName: 'Feature Layer URL',
  description: 'Full ArcGIS FeatureServer layer URL, such as https://services.arcgis.com/.../FeatureServer/0.',
  required: true,
})

const queryFeaturesAction = createAction({
  name: 'query_features',
  displayName: 'Query Features',
  description: 'Query an ArcGIS Feature Service layer with where, geometry, fields, and pagination options.',
  requireAuth: false,
  props: {
    layerUrl: layerUrlProp,
    where: Property.LongText({ displayName: 'Where', required: false, defaultValue: '1=1' }),
    outFields: Property.ShortText({ displayName: 'Output Fields', required: false, defaultValue: '*' }),
    geometry: Property.Json({ displayName: 'Geometry Filter', required: false }),
    geometryType: Property.ShortText({ displayName: 'Geometry Type', description: 'Example: esriGeometryEnvelope.', required: false }),
    spatialRel: Property.ShortText({ displayName: 'Spatial Relationship', required: false }),
    orderByFields: Property.ShortText({ displayName: 'Order By Fields', required: false }),
    resultOffset: Property.Number({ displayName: 'Result Offset', required: false }),
    resultRecordCount: Property.Number({ displayName: 'Result Record Count', required: false, defaultValue: 100 }),
    returnGeometry: Property.Checkbox({ displayName: 'Return Geometry', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return arcgisRequest(context.auth, 'GET', featureLayerUrl(props.layerUrl), 'query', {
      where: props.where || '1=1',
      outFields: props.outFields || '*',
      geometry: parseJsonObject(props.geometry, 'Geometry Filter'),
      geometryType: props.geometryType,
      spatialRel: props.spatialRel,
      orderByFields: props.orderByFields,
      resultOffset: props.resultOffset,
      resultRecordCount: props.resultRecordCount ?? 100,
      returnGeometry: props.returnGeometry ?? true,
    })
  },
})

const addFeaturesAction = createAction({
  name: 'add_features',
  displayName: 'Add Features',
  description: 'Add one or more features to an edit-enabled ArcGIS Feature Service layer.',
  requireAuth: false,
  props: {
    layerUrl: layerUrlProp,
    features: Property.Json({ displayName: 'Features', description: 'Array of ArcGIS feature objects.', required: true }),
    rollbackOnFailure: Property.Checkbox({ displayName: 'Rollback On Failure', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return arcgisRequest(context.auth, 'POST', featureLayerUrl(props.layerUrl), 'addFeatures', {
      features: props.features,
      rollbackOnFailure: props.rollbackOnFailure ?? true,
    })
  },
})

const updateFeaturesAction = createAction({
  name: 'update_features',
  displayName: 'Update Features',
  description: 'Update one or more features in an edit-enabled ArcGIS Feature Service layer.',
  requireAuth: false,
  props: {
    layerUrl: layerUrlProp,
    features: Property.Json({ displayName: 'Features', description: 'Array of feature objects with object IDs and changed attributes or geometry.', required: true }),
    rollbackOnFailure: Property.Checkbox({ displayName: 'Rollback On Failure', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return arcgisRequest(context.auth, 'POST', featureLayerUrl(props.layerUrl), 'updateFeatures', {
      features: props.features,
      rollbackOnFailure: props.rollbackOnFailure ?? true,
    })
  },
})

const deleteFeaturesAction = createAction({
  name: 'delete_features',
  displayName: 'Delete Features',
  description: 'Delete features from an edit-enabled ArcGIS Feature Service layer by object IDs or a precise where clause.',
  requireAuth: false,
  props: {
    layerUrl: layerUrlProp,
    objectIds: Property.ShortText({ displayName: 'Object IDs', description: 'Comma-separated object IDs.', required: false }),
    where: Property.LongText({ displayName: 'Where', required: false }),
    rollbackOnFailure: Property.Checkbox({ displayName: 'Rollback On Failure', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (!props.objectIds && !props.where) throw new Error('Provide Object IDs or a Where clause.')
    return arcgisRequest(context.auth, 'POST', featureLayerUrl(props.layerUrl), 'deleteFeatures', {
      objectIds: props.objectIds,
      where: props.where,
      rollbackOnFailure: props.rollbackOnFailure ?? true,
    })
  },
})

const changedFeaturesTrigger = createTrigger({
  name: 'changed_features',
  displayName: 'Changed Features',
  description: 'Poll an ArcGIS layer for features with a date field newer than the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    layerUrl: layerUrlProp,
    dateField: Property.ShortText({ displayName: 'Date Field', description: 'Example: EditDate, last_edited_date, or updated_at.', required: true }),
    baseWhere: Property.LongText({ displayName: 'Base Where', required: false, defaultValue: '1=1' }),
    outFields: Property.ShortText({ displayName: 'Output Fields', required: false, defaultValue: '*' }),
    resultRecordCount: Property.Number({ displayName: 'Result Record Count', required: false, defaultValue: 100 }),
  },
  sampleData: { attributes: { OBJECTID: 1, EditDate: 1760000000000 } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastPoll', undefined)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const previous = (await context.store.get('lastPoll') as string | undefined) ?? new Date().toISOString()
    const next = new Date().toISOString()
    await context.store.put('lastPoll', next)
    const timestamp = previous.replace('T', ' ').replace('Z', '')
    const data = await arcgisRequest(context.auth, 'GET', featureLayerUrl(props.layerUrl), 'query', {
      where: `(${props.baseWhere || '1=1'}) AND ${props.dateField} > TIMESTAMP '${timestamp}'`,
      outFields: props.outFields || '*',
      orderByFields: `${props.dateField} ASC`,
      resultRecordCount: props.resultRecordCount ?? 100,
      returnGeometry: true,
    }) as { features?: unknown[] }
    return Array.isArray(data.features) ? data.features : []
  },
})

export const arcgis = createPiece({
  displayName: 'ArcGIS / Esri REST',
  description: 'Query and edit ArcGIS Feature Service layers with the official ArcGIS REST API.',
  logoUrl: 'https://weavz.io/integrations/arcgis.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [queryFeaturesAction, addFeaturesAction, updateFeaturesAction, deleteFeaturesAction],
  triggers: [changedFeaturesTrigger],
})
