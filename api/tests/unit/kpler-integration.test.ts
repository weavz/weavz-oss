import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { kpler } from '../../../packages/core/src/integrations/kpler'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function csvResponse(data: string) {
  return new Response(data, { headers: { 'Content-Type': 'text/csv' } })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

const auth = {
  apiKey: 'kp_test',
  apiBaseUrl: 'https://api.kpler.test/v2',
  graphqlUrl: 'https://api.kpler.test/v2/maritime/vessels/graphql',
}

describe('Kpler embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ kpler })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ kpler })
  })

  it('registers source-gated REST, GraphQL, custom, webhook, and polling coverage', async () => {
    const metadata = await getIntegrationMetadata('kpler')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Kpler')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_ais_latest',
      'get_ais_historical',
      'list_cargo_trades',
      'list_cargo_flows',
      'list_cargo_port_calls',
      'get_cargo_fleet_metrics',
      'list_cargo_products',
      'get_maritime_route',
      'screen_compliance',
      'get_vessel_risks',
      'get_power_day_ahead_prices',
      'get_power_unit_availability',
      'execute_vessels_graphql',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_notification_received',
      'ais_position_changed',
      'new_cargo_trade',
      'vessel_risk_changed',
    ])
  })

  it('uses official Basic API-key auth and composes AIS GET/POST requests', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return calls.length === 1
        ? jsonResponse({ features: [] })
        : csvResponse('mmsi,lat,lon\n123,1,2')
    }) as typeof fetch

    const latest = await getIntegrationAction('kpler', 'get_ais_latest')
    await latest!.run({
      auth,
      propsValue: {
        filter: 'dwt >= 200000',
        format: 'json',
        limit: 3,
        fields: ['mmsi', 'timestamp'],
        sortBy: 'timestamp:desc',
      },
    })

    const historical = await getIntegrationAction('kpler', 'get_ais_historical')
    const result = await historical!.run({
      auth,
      propsValue: {
        usePost: true,
        filter: "imo = '9876543'",
        format: 'csv',
        body: { downsample: '1h' },
      },
    })

    expect(calls[0].url).toBe('https://api.kpler.test/v2/maritime/ais-latest?filter=dwt+%3E%3D+200000&format=json&limit=3&fields=mmsi%2Ctimestamp&sortBy=timestamp%3Adesc')
    expect(calls[0].init!.headers).toMatchObject({ Authorization: 'Basic kp_test' })
    expect(calls[1]).toMatchObject({
      url: 'https://api.kpler.test/v2/maritime/ais-historical',
      init: {
        method: 'POST',
        body: JSON.stringify({ filter: "imo = '9876543'", format: 'csv', downsample: '1h' }),
      },
    })
    expect(result).toEqual({ body: 'mmsi,lat,lon\n123,1,2' })
  })

  it('composes Cargo, Routes, Compliance, and Power endpoint paths', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('kpler', 'list_cargo_flows'))!.run({
      auth,
      propsValue: { flowDirection: 'import', granularity: 'monthly', startDate: '2026-01-01', endDate: '2026-01-31', queryParams: { products: 'Crude' } },
    })
    await (await getIntegrationAction('kpler', 'get_maritime_route'))!.run({
      auth,
      propsValue: { originType: 'port', originValue: 'SGSIN', destinationType: 'port', destinationValue: 'NLRTM', avoidCanals: ['suez'], speed: 12 },
    })
    await (await getIntegrationAction('kpler', 'get_vessel_risks'))!.run({
      auth,
      propsValue: { startDate: '2026-01-01', body: { vessels: [{ imo: 9876543 }] } },
    })
    await (await getIntegrationAction('kpler', 'get_power_day_ahead_prices'))!.run({
      auth,
      propsValue: { zones: 'FR', startDate: '2026-01-01', endDate: '2026-01-02', granularity: 'hourly' },
    })

    expect(calls.map(call => [call.url, call.init?.method, call.init?.body])).toEqual([
      ['https://api.kpler.test/v2/cargo/flows?flowDirection=import&granularity=monthly&startDate=2026-01-01&endDate=2026-01-31&products=Crude', 'GET', undefined],
      ['https://api.kpler.test/v2/maritime/routes?originType=port&originValue=SGSIN&destinationType=port&destinationValue=NLRTM&avoidCanals=suez&speed=12', 'GET', undefined],
      ['https://api.kpler.test/v2/compliance/vessel-risks-v2?startDate=2026-01-01', 'POST', JSON.stringify({ vessels: [{ imo: 9876543 }] })],
      ['https://api.kpler.test/v2/power/prices/day-ahead?zones=FR&startDate=2026-01-01&endDate=2026-01-02&granularity=hourly', 'GET', undefined],
    ])
  })

  it('executes vessel GraphQL and supports alternate authorization modes', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ data: { vessels: [] } })
    }) as typeof fetch

    const action = await getIntegrationAction('kpler', 'execute_vessels_graphql')
    await action!.run({
      auth: { ...auth, authHeaderMode: 'bearer' },
      propsValue: { query: 'query Vessels { vessels { imo name } }', variables: { limit: 2 } },
    })

    expect(requestUrl).toBe('https://api.kpler.test/v2/maritime/vessels/graphql')
    expect(requestInit!.method).toBe('POST')
    expect(requestInit!.headers).toMatchObject({ Authorization: 'Bearer kp_test' })
    expect(requestInit!.body).toBe(JSON.stringify({ query: 'query Vessels { vessels { imo name } }', variables: { limit: 2 } }))
  })

  it('verifies manual webhook secrets and returns stable dedupe keys', async () => {
    const trigger = await getIntegrationTrigger('kpler', 'webhook_notification_received')
    const context = {
      propsValue: { secret: 'expected' },
      payload: {
        headers: { 'x-kpler-secret': 'expected' },
        queryParams: {},
        body: { id: 'evt_1', event_type: 'ais.position.updated', timestamp: '2026-06-08T12:00:00Z' },
      },
      store: storeContext().contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([{
      id: 'evt_1',
      event_type: 'ais.position.updated',
      timestamp: '2026-06-08T12:00:00Z',
      _dedupe_key: 'kpler-webhook:evt_1:2026-06-08T12:00:00Z',
    }])

    await expect(trigger!.run({
      ...context,
      payload: { ...context.payload, headers: { 'x-kpler-secret': 'wrong' } },
    })).rejects.toThrow('Invalid Kpler webhook secret')
  })

  it('polls AIS, cargo trade, and vessel risk changes with baseline suppression', async () => {
    const { contextStore } = storeContext()
    const aisResponses = [
      { features: [{ id: 'v1', properties: { mmsi: 123, timestamp: 't1', latitude: 1, longitude: 2 } }] },
      { features: [{ id: 'v1', properties: { mmsi: 123, timestamp: 't2', latitude: 2, longitude: 3 } }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(aisResponses.shift())) as typeof fetch

    const aisTrigger = await getIntegrationTrigger('kpler', 'ais_position_changed')
    const aisContext = { auth, propsValue: { limit: 1 }, store: contextStore }
    await expect(aisTrigger!.run(aisContext)).resolves.toEqual([])
    await expect(aisTrigger!.run(aisContext)).resolves.toEqual([{
      id: 'v1',
      mmsi: 123,
      timestamp: 't2',
      latitude: 2,
      longitude: 3,
      geometry: undefined,
      _dedupe_key: 'kpler-ais-position:v1:{"timestamp":"t2","latitude":2,"longitude":3}',
    }])

    const tradeResponses = [
      { trades: [{ tradeId: 'tr_1', tradeStatus: 'loading' }] },
      { trades: [{ tradeId: 'tr_1', tradeStatus: 'loading' }, { tradeId: 'tr_2', tradeStatus: 'completed' }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(tradeResponses.shift())) as typeof fetch

    const tradeTrigger = await getIntegrationTrigger('kpler', 'new_cargo_trade')
    const tradeContext = { auth, propsValue: { size: '10' }, store: contextStore }
    await expect(tradeTrigger!.run(tradeContext)).resolves.toEqual([])
    await expect(tradeTrigger!.run(tradeContext)).resolves.toEqual([{
      tradeId: 'tr_2',
      tradeStatus: 'completed',
      _dedupe_key: 'kpler-cargo-trade:tr_2:{"status":"completed"}',
    }])

    const riskResponses = [
      { risks: [{ imo: 9876543, riskType: 'sanctions', riskLevel: 'medium', updatedAt: 't1' }] },
      { risks: [{ imo: 9876543, riskType: 'sanctions', riskLevel: 'high', updatedAt: 't2' }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(riskResponses.shift())) as typeof fetch

    const riskTrigger = await getIntegrationTrigger('kpler', 'vessel_risk_changed')
    const riskContext = { auth, propsValue: { body: { vessels: [{ imo: 9876543 }] } }, store: contextStore }
    await expect(riskTrigger!.run(riskContext)).resolves.toEqual([])
    await expect(riskTrigger!.run(riskContext)).resolves.toEqual([{
      imo: 9876543,
      riskType: 'sanctions',
      riskLevel: 'high',
      updatedAt: 't2',
      _dedupe_key: 'kpler-vessel-risk:9876543:{"riskType":"sanctions","riskLevel":"high","updatedAt":"t2"}',
    }])
  })
})
