import { afterEach, describe, expect, it, vi } from 'vitest'
import { benchmarkEmail } from '../../../packages/core/src/integrations/benchmark-email'
import { betterProposals } from '../../../packages/core/src/integrations/better-proposals'
import { bidsketch } from '../../../packages/core/src/integrations/bidsketch'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('Shared wave C5', () => {
 it('uses scoped Benchmark region credentials and provider contact shape', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"_id":"c"}')); vi.stubGlobal('fetch', f)
  const custom = { type: 'CUSTOM_AUTH', props: { baseUrl: 'https://api-us-west-2-a.benchmarkemail.io', apiKey: 'private' } }
  await benchmarkEmail.getAction('create_contact')!.run({ auth: custom, propsValue: { email: 'user@example.com', structure_id: 's1' } } as never)
  expect(f).toHaveBeenCalledWith('https://api-us-west-2-a.benchmarkemail.io/api/contact', expect.objectContaining({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ 'X-API-Key': 'private' }), body: JSON.stringify({ key: 'user@example.com', contactStructureId: 's1' }) }))
 })
 it('rejects untrusted Benchmark hosts before sending credentials', async () => {
  const f = vi.fn(); vi.stubGlobal('fetch', f)
  for (const baseUrl of ['https://api-us-west-2-a.benchmarkemail.io.evil.test', 'http://api-us-west-2-a.benchmarkemail.io', 'https://user@api-us-west-2-a.benchmarkemail.io']) {
   await expect(benchmarkEmail.getAction('list_contact_structures')!.run({ auth: { props: { baseUrl, apiKey: 'private' } }, propsValue: {} } as never)).rejects.toThrow('Invalid Benchmark Email')
  }
  expect(f).not.toHaveBeenCalled()
 })
 it('uses the required Benchmark list structure path', async () => {
  const f = vi.fn().mockResolvedValue(new Response('[]')); vi.stubGlobal('fetch', f)
  await benchmarkEmail.getAction('list_lists')!.run({ auth: { props: { baseUrl: 'https://api-us-west-2-a.benchmarkemail.io', apiKey: 'private' } }, propsValue: { structure_id: 's1' } } as never)
  expect(f.mock.calls[0][0]).toBe('https://api-us-west-2-a.benchmarkemail.io/api/contact-structure/s1/lists/all')
 })
 it('posts Better Proposals form values with Bptoken', async () => {
  const f=vi.fn().mockResolvedValue(new Response('{"status":"success","data":{}}')); vi.stubGlobal('fetch', f)
  await betterProposals.getAction('create_proposal')!.run({ auth, propsValue: { Company: 'A+B', Currency: 'usd' } } as never)
  const [url, opts] = f.mock.calls[0]; expect(url).toBe('https://api.betterproposals.io/proposal/create/'); expect(opts.headers.Bptoken).toBe('test-key'); expect(new URLSearchParams(opts.body).get('Company')).toBe('A+B')
 })
 it('fails on Better Proposals error status even if HTTP 200', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"error"}')))
  await expect(betterProposals.getAction('list_proposals')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('returned an error')
 })
 it('uses the Bidsketch token header and deletes the specified client', async () => {
  const f=vi.fn().mockResolvedValue(new Response(null, { status: 204 })); vi.stubGlobal('fetch', f)
  await bidsketch.getAction('delete_client')!.run({ auth, propsValue: { id: '12' } } as never)
  expect(f).toHaveBeenCalledWith('https://bidsketch.com/api/v1/clients/12.json', expect.objectContaining({ method: 'DELETE', headers: expect.objectContaining({ Authorization: 'Token token="test-key"' }) }))
 })
})
