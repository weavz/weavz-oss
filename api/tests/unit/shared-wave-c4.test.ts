import { afterEach, describe, expect, it, vi } from 'vitest'
import { baselinker } from '../../../packages/core/src/integrations/baselinker'
import { basin } from '../../../packages/core/src/integrations/basin'
import { beaconchain } from '../../../packages/core/src/integrations/beaconchain'
import { beamer } from '../../../packages/core/src/integrations/beamer'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('Shared wave C4', () => {
 it('uses BaseLinker token header and encoded method parameters', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"status":"SUCCESS"}')); vi.stubGlobal('fetch', f)
  await baselinker.getAction('set_order_payment')!.run({ auth, propsValue: { order_id: 13, payment_done: 20, payment_comment: 'bank+cash' } } as never)
  const [url, options] = f.mock.calls[0]; const form = new URLSearchParams(options.body)
  expect(url).toBe('https://api.baselinker.com/connector.php'); expect(options.headers['X-BLToken']).toBe('test-key'); expect(form.get('method')).toBe('setOrderPayment'); expect(JSON.parse(form.get('parameters')!)).toMatchObject({ order_id: 13, payment_done: 20, payment_comment: 'bank+cash' })
 })
 it('surfaces BaseLinker application errors even on HTTP 200', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"ERROR","error_code":"INVALID"}')))
  await expect(baselinker.getAction('list_order_statuses')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('INVALID')
 })
 it('updates Basin submission state using stored Token auth', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await basin.getAction('update_submission')!.run({ auth, propsValue: { submission_id: 'a/b', read: true, spam: false } } as never)
  expect(f).toHaveBeenCalledWith('https://usebasin.com/api/v1/submissions/a%2Fb', expect.objectContaining({ method: 'PATCH', headers: expect.objectContaining({ Authorization: 'Token test-key' }), body: JSON.stringify({ submission: { read: true, spam: false } }) }))
 })
 it('redacts Basin turnstile secrets in nested form results', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"form":{"name":"x","turnstile_secret":"secret","turnstile_site_key":"public"}}')))
  await expect(basin.getAction('get_form')!.run({ auth, propsValue: { form_id: '1' } } as never)).resolves.toEqual({ form: { name: 'x', turnstile_site_key: 'public' } })
  await expect(basin.getAction('update_form')!.run({ auth, propsValue: { form_id: '1', fields: { turnstile_secret: 'secret' } } } as never)).rejects.toThrow('sensitive form secrets')
 })
 it('uses documented beaconcha.in v2 request shape and Bearer token', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"data":[]}')); vi.stubGlobal('fetch', f)
  await beaconchain.getAction('get_validator_rewards')!.run({ auth, propsValue: { identifiers: [1, 2], epoch: 123, chain: 'mainnet', page_size: 10 } } as never)
  expect(f).toHaveBeenCalledWith('https://beaconcha.in/api/v2/ethereum/validators/rewards-list', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: JSON.stringify({ epoch: 123, validator: { validator_identifiers: [1, 2] }, chain: 'mainnet', page_size: 10 }) }))
 })
 it('removes only specified beaconcha.in dashboard validators', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await beaconchain.getAction('remove_dashboard_validators')!.run({ auth, propsValue: { dashboard_id: 123, identifiers: [1, '0xabc'] } } as never)
  expect(f).toHaveBeenCalledWith('https://beaconcha.in/api/v2/validator-dashboards/123/validators/bulk-deletions', expect.objectContaining({ method: 'POST', body: JSON.stringify({ validators: [1, '0xabc'] }) }))
 })
 it('creates a Beamer draft without a push unless explicitly requested', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"id":"1"}', { status: 201 })); vi.stubGlobal('fetch', f)
  await beamer.getAction('create_post')!.run({ auth, propsValue: { title: 'News', content: 'Text' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.getbeamer.com/v0/posts', expect.objectContaining({ headers: expect.objectContaining({ 'Beamer-Api-Key': 'test-key' }), body: JSON.stringify({ title: ['News'], content: ['Text'], publish: false, sendPushNotification: false }) }))
 })
})
