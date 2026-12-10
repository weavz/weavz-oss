import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.octopus.energy/v1'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Octopus Energy API key. Used as the HTTP Basic username with a blank password for authenticated endpoints.',
  required: true,
})

function authHeader(authValue: unknown): string {
  if (typeof authValue !== 'string' || !authValue.trim()) throw new Error('Octopus Energy API key is required.')
  return `Basic ${btoa(`${authValue.trim()}:`)}`
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function addQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function request(authValue: unknown, path: string, params?: JsonObject, requireAuth = true): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (requireAuth) headers.Authorization = authHeader(authValue)
  const response = await fetch(`${BASE_URL}${addQuery(path, params)}`, { headers })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Octopus Energy API error (${response.status}): ${JSON.stringify(parsed)}`)
  return parsed
}

function results(data: unknown): JsonObject[] {
  if (data && typeof data === 'object' && Array.isArray((data as JsonObject).results)) return (data as { results: JsonObject[] }).results
  return []
}

function intervalKey(row: JsonObject): string {
  return String(row.interval_start ?? row.intervalStart ?? row.from ?? JSON.stringify(row))
}

async function listMeterConsumption(authValue: unknown, props: JsonObject): Promise<unknown> {
  const kind = props.meterType === 'gas' ? 'gas-meter-points' : 'electricity-meter-points'
  return request(
    authValue,
    `/${kind}/${encodeURIComponent(String(props.meterPoint))}/meters/${encodeURIComponent(String(props.meterSerialNumber))}/consumption/`,
    clean({
      period_from: props.periodFrom,
      period_to: props.periodTo,
      order_by: props.orderBy ?? '-period',
      page_size: props.pageSize ?? 100,
    }),
  )
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Octopus Energy products with optional brand and availability filters.',
  requireAuth: false,
  props: {
    brand: Property.ShortText({ displayName: 'Brand', description: 'Optional brand filter, for example OCTOPUS_ENERGY.', required: false }),
    isGreen: Property.Checkbox({ displayName: 'Is Green', required: false }),
    isVariable: Property.Checkbox({ displayName: 'Is Variable', required: false }),
    isPrepay: Property.Checkbox({ displayName: 'Is Prepay', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/products/', clean({
      brand: props.brand,
      is_green: props.isGreen,
      is_variable: props.isVariable,
      is_prepay: props.isPrepay,
      page_size: props.pageSize ?? 50,
    }), false)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get product details and tariff links for a product code.',
  requireAuth: false,
  props: {
    productCode: Property.ShortText({ displayName: 'Product Code', required: true }),
    tariffsActiveAt: Property.ShortText({ displayName: 'Tariffs Active At', description: 'Optional ISO datetime filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/products/${encodeURIComponent(String(props.productCode))}/`, clean({
      tariffs_active_at: props.tariffsActiveAt,
    }), false)
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get an Octopus Energy account by account number.',
  requireAuth: true,
  props: {
    accountNumber: Property.ShortText({ displayName: 'Account Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/accounts/${encodeURIComponent(String(props.accountNumber))}/`)
  },
})

const listMeterConsumptionAction = createAction({
  name: 'list_meter_consumption',
  displayName: 'List Meter Consumption',
  description: 'List half-hourly electricity or gas consumption for a meter.',
  requireAuth: true,
  props: {
    meterType: Property.StaticDropdown({
      displayName: 'Meter Type',
      required: true,
      defaultValue: 'electricity',
      options: { options: [{ label: 'Electricity', value: 'electricity' }, { label: 'Gas', value: 'gas' }] },
    }),
    meterPoint: Property.ShortText({ displayName: 'MPAN or MPRN', required: true }),
    meterSerialNumber: Property.ShortText({ displayName: 'Meter Serial Number', required: true }),
    periodFrom: Property.ShortText({ displayName: 'Period From', description: 'ISO 8601 UTC datetime.', required: false }),
    periodTo: Property.ShortText({ displayName: 'Period To', description: 'ISO 8601 UTC datetime.', required: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: '-period',
      options: { options: [{ label: 'Newest first', value: '-period' }, { label: 'Oldest first', value: 'period' }] },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    return listMeterConsumption(context.auth, context.propsValue as JsonObject)
  },
})

const listTariffRatesAction = createAction({
  name: 'list_tariff_rates',
  displayName: 'List Tariff Rates',
  description: 'List standard unit rates for an electricity tariff code.',
  requireAuth: false,
  props: {
    productCode: Property.ShortText({ displayName: 'Product Code', required: true }),
    tariffCode: Property.ShortText({ displayName: 'Tariff Code', required: true }),
    periodFrom: Property.ShortText({ displayName: 'Period From', required: false }),
    periodTo: Property.ShortText({ displayName: 'Period To', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(
      context.auth,
      `/products/${encodeURIComponent(String(props.productCode))}/electricity-tariffs/${encodeURIComponent(String(props.tariffCode))}/standard-unit-rates/`,
      clean({
        period_from: props.periodFrom,
        period_to: props.periodTo,
        page_size: props.pageSize ?? 100,
      }),
      false,
    )
  },
})

const newConsumptionIntervalTrigger = createTrigger({
  name: 'new_consumption_interval',
  displayName: 'New Consumption Interval',
  description: 'Triggers when a new electricity or gas consumption interval appears for a meter.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    meterType: Property.StaticDropdown({
      displayName: 'Meter Type',
      required: true,
      defaultValue: 'electricity',
      options: { options: [{ label: 'Electricity', value: 'electricity' }, { label: 'Gas', value: 'gas' }] },
    }),
    meterPoint: Property.ShortText({ displayName: 'MPAN or MPRN', required: true }),
    meterSerialNumber: Property.ShortText({ displayName: 'Meter Serial Number', required: true }),
  },
  sampleData: { consumption: 0.15, interval_start: '2026-06-22T00:00:00+01:00', interval_end: '2026-06-22T00:30:00+01:00' },
  async onEnable(context) {
    const data = await listMeterConsumption(context.auth, context.propsValue as JsonObject)
    await context.store.put('seenIntervals', results(data).map(intervalKey))
  },
  async onDisable(context) {
    await context.store.put('seenIntervals', [])
  },
  async run(context) {
    const data = await listMeterConsumption(context.auth, context.propsValue as JsonObject)
    const rows = results(data)
    const seen = new Set((await context.store.get('seenIntervals') as string[] | undefined) ?? [])
    await context.store.put('seenIntervals', rows.map(intervalKey))
    return rows.filter(row => !seen.has(intervalKey(row)))
  },
})

export const octopusEnergy = createPiece({
  displayName: 'Octopus Energy',
  description: 'UK energy account, tariff, and smart meter consumption API',
  logoUrl: 'https://weavz.io/integrations/octopus-energy.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [listProductsAction, getProductAction, getAccountAction, listMeterConsumptionAction, listTariffRatesAction],
  triggers: [newConsumptionIntervalTrigger],
})
