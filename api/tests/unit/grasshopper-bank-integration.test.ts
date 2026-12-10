import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { grasshopperBank } from '../../../packages/core/src/integrations/grasshopper-bank'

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

const auth = {
  apiKeyId: 'keyid',
  apiKeyValue: 'keyvalue',
  apiBaseUrl: 'https://api.grasshopper.test',
}

describe('Grasshopper Bank embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'grasshopper-bank': grasshopperBank })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'grasshopper-bank': grasshopperBank })
  })

  it('registers source-visible actions and polling triggers', async () => {
    const metadata = await getIntegrationMetadata('grasshopper-bank')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Grasshopper Bank')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_account',
      'list_account_transactions',
      'create_ach',
      'create_account_transfer',
      'create_bill_payment',
      'create_check_deposit',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_account_transaction',
      'account_balance_changed',
    ])
  })

  it('sends Basic auth and source-visible account paths', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const getAccount = await getIntegrationAction('grasshopper-bank', 'get_account')
    await getAccount!.run({
      auth: { ...auth, extraHeaders: '{"X-Partner":"weavz"}' },
      propsValue: { accountId: 'acct_123' },
    })

    const transactions = await getIntegrationAction('grasshopper-bank', 'list_account_transactions')
    await transactions!.run({
      auth,
      propsValue: { accountId: 'acct_123', queryParams: { from_date: '2026-01-01', limit: 25 } },
    })

    expect(calls[0].url).toBe('https://api.grasshopper.test/account/acct_123')
    expect(calls[0].init!.method).toBe('GET')
    expect(calls[0].init!.headers).toMatchObject({
      Authorization: 'Basic a2V5aWQ6a2V5dmFsdWU=',
      'X-Partner': 'weavz',
    })
    expect(calls[1].url).toBe('https://api.grasshopper.test/account/acct_123/transaction?from_date=2026-01-01&limit=25')
  })

  it('requires confirmation for funds movement actions and posts official paths', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ id: 'submitted' })
    }) as typeof fetch

    const ach = await getIntegrationAction('grasshopper-bank', 'create_ach')
    await expect(ach!.run({
      auth,
      propsValue: { body: { amount: '25.00' } },
    })).rejects.toThrow('confirmFundsMovement=true')

    await expect(ach!.run({
      auth,
      propsValue: { body: { amount: '25.00' }, confirmFundsMovement: true },
    })).resolves.toEqual({ id: 'submitted' })

    const billPay = await getIntegrationAction('grasshopper-bank', 'create_bill_payment')
    await billPay!.run({
      auth,
      propsValue: { body: { amount: '30.00' }, confirmFundsMovement: true },
    })

    const checkDeposit = await getIntegrationAction('grasshopper-bank', 'create_check_deposit')
    await checkDeposit!.run({
      auth,
      propsValue: { body: { amount: '40.00' }, confirmFundsMovement: true },
    })

    expect(calls.map(call => [call.url, call.init?.method, call.init?.body])).toEqual([
      ['https://api.grasshopper.test/ach', 'POST', JSON.stringify({ amount: '25.00' })],
      ['https://api.grasshopper.test/billpay/payment', 'POST', JSON.stringify({ amount: '30.00' })],
      ['https://api.grasshopper.test/check_deposit', 'POST', JSON.stringify({ amount: '40.00' })],
    ])
    expect(calls[0].init!.headers).toMatchObject({ 'Content-Type': 'application/json' })
  })

  it('allows custom GET calls and guards custom writes', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const custom = await getIntegrationAction('grasshopper-bank', 'custom_api_call')
    await custom!.run({
      auth,
      propsValue: { method: 'GET', path: '/account/acct_123', queryParams: { include: 'balances' } },
    })

    await expect(custom!.run({
      auth,
      propsValue: { method: 'POST', path: '/ach', body: { amount: '10.00' } },
    })).rejects.toThrow('confirmFundsMovement=true')

    await custom!.run({
      auth,
      propsValue: { method: 'POST', path: '/ach', body: { amount: '10.00' }, confirmFundsMovement: true },
    })

    expect(calls).toEqual([
      'https://api.grasshopper.test/account/acct_123?include=balances',
      'https://api.grasshopper.test/ach',
    ])
  })

  it('polls new transactions and balance changes after baseline', async () => {
    const { contextStore } = storeContext()
    const transactionResponses = [
      { transactions: [{ transaction_id: 'txn_1', amount: '10.00', status: 'posted' }] },
      { transactions: [
        { transaction_id: 'txn_1', amount: '10.00', status: 'posted' },
        { transaction_id: 'txn_2', amount: '15.00', status: 'posted' },
      ] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(transactionResponses.shift())) as typeof fetch

    const transactionTrigger = await getIntegrationTrigger('grasshopper-bank', 'new_account_transaction')
    const transactionContext = {
      auth,
      propsValue: { accountId: 'acct_123' },
      store: contextStore,
    }

    await expect(transactionTrigger!.run(transactionContext)).resolves.toEqual([])
    await expect(transactionTrigger!.run(transactionContext)).resolves.toEqual([{
      transaction_id: 'txn_2',
      amount: '15.00',
      status: 'posted',
      _dedupe_key: 'grasshopper-bank-transaction:txn_2:{"amount":"15.00","status":"posted"}',
    }])

    const accountResponses = [
      { account_id: 'acct_123', current_balance: '100.00', available_balance: '90.00' },
      { account_id: 'acct_123', current_balance: '125.00', available_balance: '115.00' },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(accountResponses.shift())) as typeof fetch

    const balanceTrigger = await getIntegrationTrigger('grasshopper-bank', 'account_balance_changed')
    const balanceContext = {
      auth,
      propsValue: { accountId: 'acct_123' },
      store: contextStore,
    }

    await expect(balanceTrigger!.run(balanceContext)).resolves.toEqual([])
    await expect(balanceTrigger!.run(balanceContext)).resolves.toEqual([{
      account_id: 'acct_123',
      current_balance: '125.00',
      available_balance: '115.00',
      _dedupe_key: 'grasshopper-bank-account:acct_123:{"available":"115.00","current":"125.00"}',
    }])
  })
})
