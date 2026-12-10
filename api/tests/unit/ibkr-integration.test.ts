import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { ibkr } from '../../../packages/core/src/integrations/ibkr'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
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

describe('IBKR embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ ibkr })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ ibkr })
  })

  it('registers official Web API actions and polling triggers', async () => {
    const metadata = await getIntegrationMetadata('ibkr')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('IBKR')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_auth_status',
      'tickle',
      'initialize_brokerage_session',
      'list_portfolio_accounts',
      'list_subaccounts',
      'list_trading_accounts',
      'get_account_summary',
      'get_account_ledger',
      'list_positions',
      'get_position_by_conid',
      'search_contracts',
      'get_market_data_snapshot',
      'list_orders',
      'get_order_status',
      'list_trades',
      'preview_order',
      'place_order',
      'modify_order',
      'cancel_order',
      'reply_to_order_prompt',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'order_status_changed',
      'new_trade',
      'position_changed',
    ])
  })

  it('sends auth status and session initialization requests with configured headers', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ authenticated: true })
    }) as typeof fetch

    const auth = {
      apiBaseUrl: 'https://ibkr.test/v1/api',
      accessToken: 'oauth-token',
      sessionCookie: 'api=session-token',
      extraHeaders: { 'X-Proxy-User': 'u-1' },
    }

    const status = await getIntegrationAction('ibkr', 'get_auth_status')
    await status!.run({ auth, propsValue: {} })

    const initSession = await getIntegrationAction('ibkr', 'initialize_brokerage_session')
    await initSession!.run({ auth, propsValue: { compete: true } })

    expect(calls[0]).toMatchObject({
      url: 'https://ibkr.test/v1/api/iserver/auth/status',
      init: { method: 'POST' },
    })
    expect(calls[1]).toMatchObject({
      url: 'https://ibkr.test/v1/api/iserver/auth/ssodh/init',
      init: { method: 'POST', body: JSON.stringify({ publish: true, compete: true }) },
    })
    expect(calls[1].init!.headers).toMatchObject({
      Authorization: 'Bearer oauth-token',
      Cookie: 'api=session-token',
      'X-Proxy-User': 'u-1',
      'Content-Type': 'application/json',
    })
  })

  it('composes account, contract, position, and market-data queries', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const positions = await getIntegrationAction('ibkr', 'list_positions')
    await positions!.run({
      auth: { accessToken: 'token' },
      propsValue: { accountId: 'DU123456', sort: 'position', direction: 'a', model: 'Growth' },
    })

    const contractSearch = await getIntegrationAction('ibkr', 'search_contracts')
    await contractSearch!.run({
      auth: { accessToken: 'token' },
      propsValue: { symbol: 'Apple', name: true, secType: 'STK' },
    })

    const snapshot = await getIntegrationAction('ibkr', 'get_market_data_snapshot')
    await snapshot!.run({
      auth: { accessToken: 'token' },
      propsValue: { conids: [265598, 8314], fields: [31, 84, 86], since: 1712596911593, callAccountsFirst: true },
    })

    expect(calls).toEqual([
      'https://api.ibkr.com/v1/api/portfolio2/DU123456/positions?model=Growth&sort=position&direction=a',
      'https://api.ibkr.com/v1/api/iserver/secdef/search?symbol=Apple&name=true&secType=STK',
      'https://api.ibkr.com/v1/api/iserver/accounts',
      'https://api.ibkr.com/v1/api/iserver/marketdata/snapshot?conids=265598%2C8314&fields=31%2C84%2C86&since=1712596911593',
    ])
  })

  it('requires explicit confirmation for trading writes and order replies', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ submitted: true })) as typeof fetch

    const placeOrder = await getIntegrationAction('ibkr', 'place_order')
    await expect(placeOrder!.run({
      auth: { accessToken: 'token' },
      propsValue: { accountId: 'DU123456', orders: [{ conid: 265598, orderType: 'MKT', side: 'BUY', tif: 'DAY', quantity: 1 }] },
    })).rejects.toThrow('confirmTradingInstruction=true')

    await expect(placeOrder!.run({
      auth: { accessToken: 'token' },
      propsValue: {
        accountId: 'DU123456',
        orders: [{ conid: 265598, orderType: 'MKT', side: 'BUY', tif: 'DAY', quantity: 1 }],
        confirmTradingInstruction: true,
      },
    })).resolves.toEqual({ submitted: true })

    const reply = await getIntegrationAction('ibkr', 'reply_to_order_prompt')
    await expect(reply!.run({
      auth: { accessToken: 'token' },
      propsValue: { replyId: 'reply-1', confirmed: true },
    })).rejects.toThrow('confirmTradingInstruction=true')

    const custom = await getIntegrationAction('ibkr', 'custom_api_call')
    await expect(custom!.run({
      auth: { accessToken: 'token' },
      propsValue: { method: 'DELETE', path: '/iserver/account/DU123456/order/123' },
    })).rejects.toThrow('confirmTradingInstruction=true')
  })

  it('polls order and trade changes with baseline suppression', async () => {
    const { contextStore } = storeContext()
    const orderResponses = [
      { orders: [{ orderId: 1, order_status: 'Submitted', filledQuantity: 0 }] },
      { orders: [{ orderId: 1, order_status: 'Filled', filledQuantity: 10 }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(orderResponses.shift())) as typeof fetch

    const orderTrigger = await getIntegrationTrigger('ibkr', 'order_status_changed')
    const orderContext = {
      auth: { accessToken: 'token' },
      propsValue: { force: true },
      store: contextStore,
    }

    await expect(orderTrigger!.run(orderContext)).resolves.toEqual([])
    await expect(orderTrigger!.run(orderContext)).resolves.toEqual([{
      orderId: 1,
      order_status: 'Filled',
      filledQuantity: 10,
      _dedupe_key: 'ibkr-order-status:1:{"status":"Filled","filled":10}',
    }])

    const tradeResponses = [
      [{ execution_id: 'e1', orderId: 1, quantity: 5, price: 100 }],
      [
        { execution_id: 'e1', orderId: 1, quantity: 5, price: 100 },
        { execution_id: 'e2', orderId: 1, quantity: 5, price: 101 },
      ],
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(tradeResponses.shift())) as typeof fetch

    const tradeTrigger = await getIntegrationTrigger('ibkr', 'new_trade')
    const tradeContext = {
      auth: { accessToken: 'token' },
      propsValue: { days: 2 },
      store: contextStore,
    }

    await expect(tradeTrigger!.run(tradeContext)).resolves.toEqual([])
    await expect(tradeTrigger!.run(tradeContext)).resolves.toEqual([{
      execution_id: 'e2',
      orderId: 1,
      quantity: 5,
      price: 101,
      _dedupe_key: 'ibkr-trade:e2:{"orderId":1,"execution":"e2","quantity":5,"price":101}',
    }])
  })

  it('polls position changes using conid markers', async () => {
    const { contextStore } = storeContext()
    const responses = [
      [{ acctId: 'DU123456', conid: 265598, position: 5, mktValue: 1000 }],
      [{ acctId: 'DU123456', conid: 265598, position: 6, mktValue: 1200 }],
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift())) as typeof fetch

    const trigger = await getIntegrationTrigger('ibkr', 'position_changed')
    const context = {
      auth: { accessToken: 'token' },
      propsValue: { accountId: 'DU123456', sort: 'position', direction: 'a' },
      store: contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([])
    await expect(trigger!.run(context)).resolves.toEqual([{
      acctId: 'DU123456',
      conid: 265598,
      position: 6,
      mktValue: 1200,
      _dedupe_key: 'ibkr-position:265598:{"position":6,"mktValue":1200}',
    }])
  })
})
