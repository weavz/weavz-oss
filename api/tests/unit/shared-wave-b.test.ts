import { afterEach, describe, expect, it, vi } from 'vitest'
import { adafruitIo } from '../../../packages/core/src/integrations/adafruit-io'
import { adyntel } from '../../../packages/core/src/integrations/adyntel'
import { addresszen } from '../../../packages/core/src/integrations/addresszen'
import { addressfinder } from '../../../packages/core/src/integrations/addressfinder'
const originalFetch = globalThis.fetch
const action = (piece: any, name: string, auth: unknown, propsValue: Record<string, unknown>) => piece._actions[name].run({ auth, propsValue })
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })
describe('shared integration wave B', () => {
  it('creates an Adafruit data record using the key header and encoded feed', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"id":"1"}')); globalThis.fetch = mock
    await action(adafruitIo, 'create_data', { props: { username: 'alice', apiKey: 'secret' } }, { feed: 'group.temp', value: '21' })
    const [url, init] = mock.mock.calls[0]
    expect(String(url)).toBe('https://io.adafruit.com/api/v2/alice/feeds/group.temp/data')
    expect(init.headers['X-AIO-Key']).toBe('secret'); expect(JSON.parse(init.body)).toEqual({ value: '21' })
  })
  it('handles a plaintext Adafruit delete response', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('Deleted successfully')); globalThis.fetch = mock
    expect(await action(adafruitIo, 'delete_data', { props: { username: 'alice', apiKey: 'secret' } }, { feed: 'temp', data_id: '42' })).toEqual({ message: 'Deleted successfully' })
    expect(mock.mock.calls[0][1].method).toBe('DELETE')
  })
  it('sends Adyntel credentials in POST body and validates search identity', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"ads":[]}')); globalThis.fetch = mock
    await action(adyntel, 'search_meta_ads', { props: { email: 'user@example.com', apiKey: 'secret' } }, { company_domain: 'example.com' })
    expect(mock.mock.calls[0][0]).toBe('https://api.adyntel.com/facebook')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({ email: 'user@example.com', api_key: 'secret', company_domain: 'example.com' })
    await expect(action(adyntel, 'search_meta_ads', { props: { email: 'x', apiKey: 'y' } }, {})).rejects.toThrow('domain or Facebook')
  })
  it('uses AddressZen bearer auth and encodes the query', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"result":[]}')); globalThis.fetch = mock
    await action(addresszen, 'autocomplete_addresses', 'secret', { query: 'Main & 1st' })
    expect(new URL(String(mock.mock.calls[0][0])).searchParams.get('query')).toBe('Main & 1st')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer secret')
  })
  it('cancels an AddressZen licensee using a management key', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{\"result\":{\"deleted\":1}}')); globalThis.fetch = mock
    await action(addresszen, 'cancel_licensee', 'management-secret', { key: 'ak_test', licensee: 'sl_123' })
    expect(String(mock.mock.calls[0][0])).toBe('https://api.addresszen.com/v1/keys/ak_test/licensees/sl_123')
    expect(mock.mock.calls[0][1].method).toBe('DELETE')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer management-secret')
  })
  it('supports Addressfinder key plus header secret and OAuth bearer', async () => {
    const mock = vi.fn().mockImplementation(async () => new Response('{"success":true}')); globalThis.fetch = mock
    await action(addressfinder, 'search_au_addresses', { props: { key: 'project', secret: 'secret' } }, { q: 'Main St' })
    expect(new URL(String(mock.mock.calls[0][0])).searchParams.get('key')).toBe('project')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('secret')
    await action(addressfinder, 'verify_au_address', { access_token: 'token' }, { q: 'Main St' })
    expect(mock.mock.calls[1][1].headers.Authorization).toBe('Bearer token')
    expect(new URL(String(mock.mock.calls[1][0])).searchParams.has('key')).toBe(false)
  })
})
