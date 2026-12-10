import { afterEach, describe, expect, it, vi } from 'vitest'
import { moonclerk } from '../../../packages/core/src/integrations/moonclerk'

const original = globalThis.fetch
const auth = { type: 'SECRET_TEXT', secret_text: 'secret-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const run = (name: string, propsValue: Record<string, unknown> = {}) => (moonclerk as any)._actions[name].run({ auth, propsValue })

describe('MoonClerk response safety', () => {
  it('projects nested customer data while excluding URLs, tokens and unknown fields', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ customer: {
      id: 12, email: 'payer@example.test', management_url: 'https://secret.invalid/manage', custom_fields: { password: 'secret' }, api_key: 'secret',
      checkout: { token: 'secret', total: 500, api_key: 'secret' },
      payment_method: { last4: '1234', brand: 'Visa', number: 'secret', type: { api_key: 'secret' } },
      subscription: { status: 'active', api_key: 'secret', plan: { amount: 500, token: 'secret' } },
    }, api_key: 'secret' })))
    expect(await run('get_customer', { id: '12' })).toEqual({ customer: { id: 12, email: 'payer@example.test', checkout: { total: 500 }, payment_method: { last4: '1234', brand: 'Visa' }, subscription: { status: 'active', plan: { amount: 500 } } } })
  })
  it('preserves documented list envelopes and count/offset pagination while excluding injected fields', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ payments: [{ id: 1, amount: 50, checkout: { token: 'secret', total: 50 }, custom_fields: { data: 'secret' } }], next_url: 'https://secret.invalid' })))
    globalThis.fetch = f
    expect(await run('list_payments', { count: 20, offset: 40 })).toEqual({ payments: [{ id: 1, amount: 50, checkout: { total: 50 } }] })
    expect(f.mock.calls[0][0]).toBe('https://api.moonclerk.com/payments?count=20&offset=40')
  })
  it('projects form fields and rejects invalid pagination before fetch', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ form: { id: 4, title: 'Form', access_token: 'public-but-omitted', unknown: 'secret' } })))
    globalThis.fetch = f
    expect(await run('get_form', { id: '4' })).toEqual({ form: { id: 4, title: 'Form' } })
    for (const props of [{ count: 0 }, { count: 101 }, { offset: -1 }, { offset: 0.1 }]) await expect(run('list_forms', props)).rejects.toThrow()
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('fails closed on missing or malformed response envelopes', async () => {
    for (const body of [{}, { customers: {} }, { customer: [] }]) {
      globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body)))
      await expect(run('customers' in body ? 'list_customers' : 'get_customer', { id: '1' })).rejects.toThrow('Invalid MoonClerk response')
    }
  })
})
