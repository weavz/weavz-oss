import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type KplerAuth = {
  apiKey: string
  authHeaderMode?: 'basic' | 'bearer' | 'raw'
  apiBaseUrl?: string
  graphqlUrl?: string
  validationPath?: string
  extraHeaders?: string | Record<string, unknown>
}

type KplerContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  payload?: {
    body?: unknown
    headers?: Record<string, string>
    queryParams?: Record<string, string>
  }
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const API_BASE_URL = 'https://api.kpler.com/v2'
const GRAPHQL_URL = 'https://api.kpler.com/v2/maritime/vessels/graphql'

const authMarkdown = `
## Kpler setup

Create a Kpler API key from the Kpler Developer Portal / Terminal API key workflow.

Kpler OpenAPI specs define the Authorization header as \`Basic {{API_KEY}}\`. Keep the default auth mode unless your Kpler contract or proxy expects Bearer or a raw Authorization value.
`

function authHeaderModeOptions() {
  return {
    options: [
      { label: 'Basic API Key', value: 'basic' },
      { label: 'Bearer Token', value: 'bearer' },
      { label: 'Raw Authorization Header', value: 'raw' },
    ],
  }
}

export const kplerAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Kpler API key. Official specs use Authorization: Basic {{API_KEY}}.',
      required: true,
    }),
    authHeaderMode: Property.StaticDropdown({
      displayName: 'Authorization Header Mode',
      required: false,
      defaultValue: 'basic',
      options: authHeaderModeOptions(),
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'REST API Base URL',
      description: 'Defaults to https://api.kpler.com/v2.',
      required: false,
    }),
    graphqlUrl: Property.ShortText({
      displayName: 'Vessels GraphQL URL',
      description: 'Defaults to https://api.kpler.com/v2/maritime/vessels/graphql.',
      required: false,
    }),
    validationPath: Property.ShortText({
      displayName: 'Validation Path',
      description: 'Optional REST path used to validate the API key, for example /maritime/ais-latest.',
      required: false,
    }),
    extraHeaders: Property.LongText({
      displayName: 'Extra Headers',
      description: 'Optional JSON object string of additional headers.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      if (connection.validationPath) {
        await kplerRequest(connection, 'GET', connection.validationPath, { queryParams: { limit: 1, format: 'json' } })
      }
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Kpler credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): KplerAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: KplerAuth }).props
    : auth as KplerAuth | undefined
  if (!value?.apiKey) throw new Error('Kpler API key is required.')
  return value
}

function apiBaseUrl(auth: KplerAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function graphqlUrl(auth: KplerAuth): string {
  return auth.graphqlUrl || GRAPHQL_URL
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseExtraHeaders(value: unknown): Record<string, string> {
  const parsed = typeof value === 'string' && value.trim()
    ? objectValue(JSON.parse(value))
    : objectValue(value)
  const headers: Record<string, string> = {}
  for (const [key, headerValue] of Object.entries(parsed ?? {})) {
    if (!hasValue(headerValue)) continue
    headers[key] = String(headerValue)
  }
  return headers
}

function authHeader(auth: KplerAuth): string {
  const apiKey = auth.apiKey.trim()
  const mode = auth.authHeaderMode || 'basic'
  if (mode === 'raw') return apiKey
  if (mode === 'bearer') return apiKey.toLowerCase().startsWith('bearer ') ? apiKey : `Bearer ${apiKey}`
  return apiKey.toLowerCase().startsWith('basic ') ? apiKey : `Basic ${apiKey}`
}

function requestHeaders(auth: KplerAuth, method: string): Record<string, string> {
  return {
    Accept: 'application/json',
    Authorization: authHeader(auth),
    ...parseExtraHeaders(auth.extraHeaders),
    ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
  }
}

function encodeQueryValue(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.filter(hasValue).map(String).join(',')
  if (value && typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    const encoded = encodeQueryValue(value)
    if (!encoded) continue
    query.set(key, encoded)
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

async function parseResponse(response: Response, provider: string) {
  const text = await response.text()
  if (!response.ok) throw new Error(`${provider} API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('json')) {
    try {
      return JSON.parse(text)
    } catch {
      return { body: text }
    }
  }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function kplerRequest(
  auth: KplerAuth,
  method: string,
  path: string,
  options: {
    queryParams?: Record<string, unknown>
    body?: unknown
  } = {},
) {
  if (!path.startsWith('/')) throw new Error('Kpler API path must start with /')
  let requestBody: BodyInit | undefined
  if (method !== 'GET' && method !== 'DELETE') requestBody = JSON.stringify(options.body ?? {})
  const response = await fetch(`${apiBaseUrl(auth)}${appendQuery(path, options.queryParams)}`, {
    method,
    headers: requestHeaders(auth, method),
    ...(requestBody === undefined ? {} : { body: requestBody }),
  })
  return parseResponse(response, 'Kpler')
}

async function kplerGraphqlRequest(auth: KplerAuth, query: string, variables?: Record<string, unknown>) {
  const response = await fetch(graphqlUrl(auth), {
    method: 'POST',
    headers: requestHeaders(auth, 'POST'),
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  return parseResponse(response, 'Kpler GraphQL')
}

function methodOptions() {
  return {
    options: [
      { label: 'GET', value: 'GET' },
      { label: 'POST', value: 'POST' },
      { label: 'PUT', value: 'PUT' },
      { label: 'PATCH', value: 'PATCH' },
      { label: 'DELETE', value: 'DELETE' },
    ],
  }
}

function responseFormatOptions() {
  return {
    options: [
      { label: 'JSON', value: 'json' },
      { label: 'CSV', value: 'csv' },
    ],
  }
}

function baseQueryParams(props: Record<string, unknown>, keys: string[]) {
  const values: Record<string, unknown> = {}
  for (const key of keys) values[key] = props[key]
  return cleanObject({
    ...values,
    ...objectValue(props.queryParams),
  })
}

function aisQueryParams(props: Record<string, unknown>) {
  return cleanObject({
    filter: props.filter,
    format: props.format,
    limit: props.limit,
    fields: props.fields,
    sortBy: props.sortBy,
    downsample: props.downsample,
    ...objectValue(props.queryParams),
  })
}

function itemArray(value: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(value)
  const features = Array.isArray(object?.features) ? object.features : undefined
  if (features) {
    const items: Record<string, unknown>[] = []
    for (const feature of features) {
      const f = objectValue(feature)
      if (!f) continue
      items.push({
        ...objectValue(f.properties),
        geometry: f.geometry,
        id: f.id,
      })
    }
    return items
  }
  for (const key of keys) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return object ? [object] : []
}

function itemId(item: Record<string, unknown>): string {
  return String(
    item.id
      ?? item.vesselId
      ?? item.vessel_id
      ?? item.imo
      ?? item.mmsi
      ?? item.tradeId
      ?? item.trade_id
      ?? item.cargoId
      ?? item.cargo_id
      ?? item.riskId
      ?? item.risk_id
      ?? JSON.stringify(item),
  )
}

function aisMarker(item: Record<string, unknown>): string {
  return JSON.stringify({
    timestamp: item.timestamp ?? item.ts ?? item.positionTimestamp ?? item.lastUpdate,
    latitude: item.latitude ?? item.lat,
    longitude: item.longitude ?? item.lon,
    speed: item.sog ?? item.speed,
    course: item.cog ?? item.course,
    status: item.status ?? item.navigationStatus,
  })
}

function tradeMarker(item: Record<string, unknown>): string {
  return JSON.stringify({
    status: item.status ?? item.tradeStatus,
    updatedAt: item.updatedAt ?? item.updated_at ?? item.lastUpdated,
    originDate: item.originDate ?? item.origin_date,
    destinationDate: item.destinationDate ?? item.destination_date,
    product: item.product ?? item.productName,
    quantity: item.quantity ?? item.volume,
  })
}

function riskMarker(item: Record<string, unknown>): string {
  return JSON.stringify({
    riskType: item.riskType ?? item.risk_type,
    riskLevel: item.riskLevel ?? item.risk_level ?? item.level,
    status: item.status,
    updatedAt: item.updatedAt ?? item.updated_at ?? item.asOf,
    sanctions: item.sanctions ?? item.sanctioned,
  })
}

async function pollNewItems(
  context: KplerContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = itemId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (!previous[id]) events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
  }

  await context.store.put(storeKey, { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

async function pollChangedItems(
  context: KplerContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = itemId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (previous[id] && previous[id] !== itemMarker) {
      events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
    }
  }

  await context.store.put(storeKey, next)
  return Object.keys(previous).length === 0 ? [] : events
}

const getAisLatestAction = createAction({
  name: 'get_ais_latest',
  displayName: 'Get AIS Latest Positions',
  description: 'Query Kpler AIS latest vessel positions from the official /maritime/ais-latest endpoint',
  requireAuth: true,
  props: {
    filter: Property.LongText({ displayName: 'ECQL Filter', description: 'For example dwt >= 200000.', required: false }),
    format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: responseFormatOptions() }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    usePost: Property.Checkbox({ displayName: 'Use POST', description: 'Use POST for large filters or long vessel lists.', required: false, defaultValue: false }),
    body: Property.Json({ displayName: 'POST Body', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = props.usePost === true ? 'POST' : 'GET'
    return kplerRequest(getAuth(context.auth), method, '/maritime/ais-latest', {
      queryParams: method === 'GET' ? aisQueryParams(props) : undefined,
      body: method === 'POST' ? { ...aisQueryParams(props), ...objectValue(props.body) } : undefined,
    })
  },
})

const getAisHistoricalAction = createAction({
  name: 'get_ais_historical',
  displayName: 'Get AIS Historical Positions',
  description: 'Query Kpler AIS historical positions from the official /maritime/ais-historical endpoint',
  requireAuth: true,
  props: {
    filter: Property.LongText({ displayName: 'ECQL Filter', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: responseFormatOptions() }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    downsample: Property.ShortText({ displayName: 'Downsample', required: false }),
    usePost: Property.Checkbox({ displayName: 'Use POST', required: false, defaultValue: false }),
    body: Property.Json({ displayName: 'POST Body', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = props.usePost === true ? 'POST' : 'GET'
    return kplerRequest(getAuth(context.auth), method, '/maritime/ais-historical', {
      queryParams: method === 'GET' ? aisQueryParams(props) : undefined,
      body: method === 'POST' ? { ...aisQueryParams(props), ...objectValue(props.body) } : undefined,
    })
  },
})

function createCargoGetAction(name: string, displayName: string, description: string, path: string, keys: string[]) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...Object.fromEntries(keys.map(key => [key, Property.ShortText({ displayName: key, required: false })])),
      queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return kplerRequest(getAuth(context.auth), 'GET', path, {
        queryParams: baseQueryParams(props, keys),
      })
    },
  })
}

const listCargoTradesAction = createCargoGetAction(
  'list_cargo_trades',
  'List Cargo Trades',
  'Query Kpler Cargo trades from the official /cargo/trades endpoint',
  '/cargo/trades',
  ['size', 'originDateStart', 'originDateEnd', 'destinationDateStart', 'destinationDateEnd', 'products', 'tradeStatus'],
)

const listCargoFlowsAction = createCargoGetAction(
  'list_cargo_flows',
  'List Cargo Flows',
  'Query Kpler Cargo flows from the official /cargo/flows endpoint',
  '/cargo/flows',
  ['flowDirection', 'split', 'granularity', 'startDate', 'endDate', 'products', 'unit', 'tradeStatus', 'withForecast'],
)

const listCargoPortCallsAction = createCargoGetAction(
  'list_cargo_port_calls',
  'List Cargo Port Calls',
  'Query Kpler Cargo port calls from the official /cargo/port-calls endpoint',
  '/cargo/port-calls',
  ['size', 'startDate', 'endDate', 'vessels', 'zones', 'installations', 'products', 'withForecast'],
)

const getCargoFleetMetricsAction = createCargoGetAction(
  'get_cargo_fleet_metrics',
  'Get Cargo Fleet Metrics',
  'Query Kpler Cargo fleet metrics from the official /cargo/fleet-metrics endpoint',
  '/cargo/fleet-metrics',
  ['metric', 'split', 'granularity', 'startDate', 'endDate', 'zones', 'products', 'unit', 'vesselTypes'],
)

const listCargoProductsAction = createCargoGetAction(
  'list_cargo_products',
  'List Cargo Products',
  'Query Kpler Cargo products from the official /cargo/products endpoint',
  '/cargo/products',
  ['size', 'products', 'ancestorFamilyIds', 'ancestorFamilyNames', 'productIds'],
)

const getMaritimeRouteAction = createAction({
  name: 'get_maritime_route',
  displayName: 'Get Maritime Route',
  description: 'Get route estimates between an origin and destination using Kpler Routes API',
  requireAuth: true,
  props: {
    originType: Property.ShortText({ displayName: 'Origin Type', required: true }),
    originValue: Property.ShortText({ displayName: 'Origin Value', required: true }),
    destinationType: Property.ShortText({ displayName: 'Destination Type', required: true }),
    destinationValue: Property.ShortText({ displayName: 'Destination Value', required: true }),
    avoidCanals: Property.Array({ displayName: 'Avoid Canals', required: false }),
    avoidZones: Property.Array({ displayName: 'Avoid Zones', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    speed: Property.Number({ displayName: 'Speed', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return kplerRequest(getAuth(context.auth), 'GET', '/maritime/routes', {
      queryParams: baseQueryParams(props, ['originType', 'originValue', 'destinationType', 'destinationValue', 'avoidCanals', 'avoidZones', 'startDate', 'speed']),
    })
  },
})

const screenComplianceAction = createCargoGetAction(
  'screen_compliance',
  'Screen Compliance',
  'Query Kpler Risk & Compliance screening from the official /compliance/compliance-screening endpoint',
  '/compliance/compliance-screening',
  ['vessels', 'vesselType', 'vesselFlag', 'riskType', 'products', 'authority', 'startDate', 'endDate'],
)

const getVesselRisksAction = createAction({
  name: 'get_vessel_risks',
  displayName: 'Get Vessel Risks',
  description: 'POST vessel-risk criteria to the official /compliance/vessel-risks-v2 endpoint',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Request Body', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return kplerRequest(getAuth(context.auth), 'POST', '/compliance/vessel-risks-v2', {
      queryParams: baseQueryParams(props, ['startDate', 'endDate']),
      body: objectValue(props.body) ?? props.body,
    })
  },
})

const getPowerDayAheadPricesAction = createCargoGetAction(
  'get_power_day_ahead_prices',
  'Get Power Day-Ahead Prices',
  'Query Kpler Power day-ahead prices from the official /power/prices/day-ahead endpoint',
  '/power/prices/day-ahead',
  ['zones', 'timezone', 'startDate', 'endDate', 'granularity', 'provider'],
)

const getPowerUnitAvailabilityAction = createCargoGetAction(
  'get_power_unit_availability',
  'Get Power Unit Availability',
  'Query Kpler Power unit availability from the official /power/outages/availability/units endpoint',
  '/power/outages/availability/units',
  ['zone', 'fuelType', 'provider', 'startDate', 'endDate', 'timezone', 'asOf', 'granularity'],
)

const executeVesselsGraphqlAction = createAction({
  name: 'execute_vessels_graphql',
  displayName: 'Execute Vessels GraphQL',
  description: 'Execute a GraphQL query against Kpler vessel ownership and particulars',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; variables?: Record<string, unknown> }
    return kplerGraphqlRequest(getAuth(context.auth), props.query, objectValue(props.variables))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Send a custom request to the Kpler REST API base URL',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: methodOptions() }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the REST API base URL, for example /cargo/trades.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return kplerRequest(getAuth(context.auth), String(props.method || 'GET').toUpperCase(), String(props.path), {
      queryParams: objectValue(props.queryParams),
      body: objectValue(props.body) ?? props.body,
    })
  },
})

function headerValue(headers: Record<string, string> | undefined, name: string): string | undefined {
  const found = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return found?.[1]
}

function webhookBody(payload: KplerContext['payload']): Record<string, unknown> {
  return objectValue(payload?.body) ?? {}
}

function verifyWebhookSecret(context: KplerContext, secret?: string) {
  if (!secret) return
  const body = webhookBody(context.payload)
  const candidate = headerValue(context.payload?.headers, 'x-weavz-kpler-secret')
    || headerValue(context.payload?.headers, 'x-kpler-secret')
    || context.payload?.queryParams?.secret
    || context.payload?.queryParams?.token
    || String(body.secret ?? body.token ?? '')
  if (candidate !== secret) throw new Error('Invalid Kpler webhook secret.')
}

function webhookDedupeKey(payload: KplerContext['payload']) {
  const body = webhookBody(payload)
  const id = body.id ?? body.event_id ?? body.eventId ?? body.notification_id ?? body.notificationId
  const timestamp = body.timestamp ?? body.created_at ?? body.createdAt ?? body.time
  return `kpler-webhook:${id ?? 'event'}:${timestamp ?? ''}`
}

const webhookNotificationReceivedTrigger = createTrigger({
  name: 'webhook_notification_received',
  displayName: 'Webhook Notification Received',
  description: 'Receive Kpler Streaming/Webhook Notification payloads configured in Kpler Terminal',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    secret: Property.ShortText({
      displayName: 'Shared Secret',
      description: 'Optional secret expected in x-weavz-kpler-secret, x-kpler-secret, query secret/token, or body secret/token.',
      required: false,
    }),
  },
  sampleData: { id: 'evt_1', event_type: 'ais.position.updated', timestamp: '2026-06-08T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const ctx = context as unknown as KplerContext
    const props = ctx.propsValue as { secret?: string }
    verifyWebhookSecret(ctx, props.secret)
    return [{ ...webhookBody(ctx.payload), _dedupe_key: webhookDedupeKey(ctx.payload) }]
  },
})

const aisPositionChangedTrigger = createTrigger({
  name: 'ais_position_changed',
  displayName: 'AIS Position Changed',
  description: 'Poll Kpler AIS latest positions and emit vessels whose position marker changed',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    filter: Property.LongText({ displayName: 'ECQL Filter', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { mmsi: 123456789, timestamp: '2026-06-08T12:00:00Z', latitude: 1.2, longitude: 103.8 },
  async onEnable(context) {
    await context.store.put('aisPositionState', {})
  },
  async onDisable(context) {
    await context.store.delete('aisPositionState')
  },
  async run(context) {
    const ctx = context as unknown as KplerContext
    const response = await kplerRequest(getAuth(ctx.auth), 'GET', '/maritime/ais-latest', {
      queryParams: aisQueryParams({ ...ctx.propsValue, format: 'json' }),
    })
    return pollChangedItems(ctx, 'aisPositionState', itemArray(response, ['items', 'data']), aisMarker, 'kpler-ais-position')
  },
})

const newCargoTradeTrigger = createTrigger({
  name: 'new_cargo_trade',
  displayName: 'New Cargo Trade',
  description: 'Poll Kpler Cargo trades and emit newly seen trade records',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    size: Property.ShortText({ displayName: 'Size', required: false, defaultValue: '100' }),
    originDateStart: Property.ShortText({ displayName: 'Origin Date Start', required: false }),
    originDateEnd: Property.ShortText({ displayName: 'Origin Date End', required: false }),
    destinationDateStart: Property.ShortText({ displayName: 'Destination Date Start', required: false }),
    destinationDateEnd: Property.ShortText({ displayName: 'Destination Date End', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { tradeId: 'trade_1', tradeStatus: 'completed', productName: 'Crude' },
  async onEnable(context) {
    await context.store.put('cargoTradeState', {})
  },
  async onDisable(context) {
    await context.store.delete('cargoTradeState')
  },
  async run(context) {
    const ctx = context as unknown as KplerContext
    const response = await kplerRequest(getAuth(ctx.auth), 'GET', '/cargo/trades', {
      queryParams: baseQueryParams(ctx.propsValue, ['size', 'originDateStart', 'originDateEnd', 'destinationDateStart', 'destinationDateEnd']),
    })
    return pollNewItems(ctx, 'cargoTradeState', itemArray(response, ['trades', 'items', 'data']), tradeMarker, 'kpler-cargo-trade')
  },
})

const vesselRiskChangedTrigger = createTrigger({
  name: 'vessel_risk_changed',
  displayName: 'Vessel Risk Changed',
  description: 'Poll Kpler Risk & Compliance vessel risks and emit changed risk markers',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Request Body', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { imo: 9876543, riskType: 'sanctions', riskLevel: 'high', updatedAt: '2026-06-08T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('vesselRiskState', {})
  },
  async onDisable(context) {
    await context.store.delete('vesselRiskState')
  },
  async run(context) {
    const ctx = context as unknown as KplerContext
    const response = await kplerRequest(getAuth(ctx.auth), 'POST', '/compliance/vessel-risks-v2', {
      queryParams: baseQueryParams(ctx.propsValue, ['startDate', 'endDate']),
      body: objectValue(ctx.propsValue.body) ?? ctx.propsValue.body,
    })
    return pollChangedItems(ctx, 'vesselRiskState', itemArray(response, ['risks', 'items', 'data']), riskMarker, 'kpler-vessel-risk')
  },
})

export const kpler = createPiece({
  displayName: 'Kpler',
  description: 'Query Kpler AIS, Cargo, Routes, Risk & Compliance, Power, and vessel GraphQL APIs',
  logoUrl: 'https://developers.kpler.com/favicon.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: kplerAuth,
  actions: [
    getAisLatestAction,
    getAisHistoricalAction,
    listCargoTradesAction,
    listCargoFlowsAction,
    listCargoPortCallsAction,
    getCargoFleetMetricsAction,
    listCargoProductsAction,
    getMaritimeRouteAction,
    screenComplianceAction,
    getVesselRisksAction,
    getPowerDayAheadPricesAction,
    getPowerUnitAvailabilityAction,
    executeVesselsGraphqlAction,
    customApiCallAction,
  ],
  triggers: [
    webhookNotificationReceivedTrigger,
    aisPositionChangedTrigger,
    newCargoTradeTrigger,
    vesselRiskChangedTrigger,
  ],
})
