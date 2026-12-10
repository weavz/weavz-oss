import { afterEach, describe, expect, it, vi } from 'vitest'
import { iplocate } from '../../../packages/core/src/integrations/iplocate'
import { ipregistry } from '../../../packages/core/src/integrations/ipregistry'
import { ipgeolocationIo } from '../../../packages/core/src/integrations/ipgeolocation-io'
import { iqairAirvisual } from '../../../packages/core/src/integrations/iqair-airvisual'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C24', () => {
 it('uses header credentials for IPLocate and Ipregistry', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{}')); vi.stubGlobal('fetch', f)
  await iplocate.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never)
  await ipregistry.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never)
  expect(f.mock.calls[0]).toEqual(['https://iplocate.io/api/lookup/8.8.8.8', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ 'X-API-Key': 'private-key' }) })])
  expect(f.mock.calls[1]).toEqual(['https://api.ipregistry.co/8.8.8.8', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ Authorization: 'ApiKey private-key' }) })])
 })
 it('posts bounded user agents with disclosed credit usage', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await ipregistry.getAction('parse_user_agents')!.run({ auth, propsValue: { user_agents: ['agent'] } } as never)
  expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '["agent"]' })
  await expect(ipregistry.getAction('parse_user_agents')!.run({ auth, propsValue: { user_agents: [] } } as never)).rejects.toThrow('1 to 256')
 })
 it('encodes provider query keys while redacting network failures', async () => {
  const f = vi.fn().mockRejectedValue(new Error('private-key in request URL')); vi.stubGlobal('fetch', f)
  await expect(ipgeolocationIo.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never)).rejects.toThrow('failed to connect')
  await expect(iqairAirvisual.getAction('get_nearest_city')!.run({ auth, propsValue: { latitude: 40, longitude: -73 } } as never)).rejects.toThrow('failed to connect')
  expect(f.mock.calls[0][0]).toContain('apiKey=private-key'); expect(f.mock.calls[1][0]).toContain('key=private-key')
 })
 it('checks IQAir provider status even when HTTP succeeds', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"fail","data":{"message":"invalid"}}')))
  await expect(iqairAirvisual.getAction('get_nearest_city')!.run({ auth, propsValue: { latitude: 40, longitude: -73 } } as never)).rejects.toThrow('returned an error')
 })
 it('rejects redirects and invalid coordinates or paths', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(iplocate.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '../secret' } } as never)).rejects.toThrow('Invalid IP')
  await expect(iqairAirvisual.getAction('get_nearest_city')!.run({ auth, propsValue: { latitude: 91, longitude: 0 } } as never)).rejects.toThrow('Invalid coordinates')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => iplocate.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never), () => ipregistry.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never), () => ipgeolocationIo.getAction('lookup_ip')!.run({ auth, propsValue: { ip: '8.8.8.8' } } as never), () => iqairAirvisual.getAction('get_nearest_city')!.run({ auth, propsValue: { latitude: 40, longitude: -73 } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(4); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
