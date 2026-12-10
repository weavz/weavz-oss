import { afterEach, describe, expect, it, vi } from 'vitest'
import { leadboxer } from '../../../packages/core/src/integrations/leadboxer'
import { leadfeeder } from '../../../packages/core/src/integrations/leadfeeder'
import { leadmagic } from '../../../packages/core/src/integrations/leadmagic'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C28', () => {
 it('lists LeadBoxer leads with required dataset and time filter', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"data":[]}')); vi.stubGlobal('fetch', f)
  await leadboxer.getAction('list_leads')!.run({ auth, propsValue: { dataset_id: 'site1', time_filter: 'eventEsTimestamp|exactly|0', next_token: 'next' } } as never)
  const [url, opts] = f.mock.calls[0]; const q = new URL(url).searchParams; expect(q.get('site')).toBe('site1'); expect(q.get('criteriaTimeFilter')).toBe('eventEsTimestamp|exactly|0'); expect(q.get('nextToken')).toBe('next'); expect(opts.headers['x-api-key']).toBe('test-key')
 })
 it('creates a LeadBoxer exclusion and handles 204', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 })); vi.stubGlobal('fetch', f)
  await expect(leadboxer.getAction('hide_lead')!.run({ auth, propsValue: { dataset_id: 's', type: 'organizationDomain', value: 'example.com' } } as never)).resolves.toEqual({ success: true })
  expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"datasetId":"s","type":"organizationDomain","data":"example.com"}' })
 })
 it('uses the Leadfeeder account and header on a company request', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await leadfeeder.getAction('get_company')!.run({ auth, propsValue: { account_id: 'a1', company_id: 'c1' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.leadfeeder.com/v1/companies/c1?account_id=a1', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ 'X-Api-Key': 'test-key' }) }))
 })
 it('calls current LeadMagic work email endpoint with correct input', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await leadmagic.getAction('find_work_email')!.run({ auth, propsValue: { first_name: 'Jane', last_name: 'Doe', domain: 'example.com' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.leadmagic.io/v1/people/email-finder', expect.objectContaining({ method: 'POST', body: '{"first_name":"Jane","last_name":"Doe","domain":"example.com"}' }))
 })
 it('rejects unsafe path IDs and redirects', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(leadfeeder.getAction('get_company')!.run({ auth, propsValue: { account_id: 'a', company_id: '..' } } as never)).rejects.toThrow('Invalid ID')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => leadboxer.getAction('list_exclusions')!.run({ auth, propsValue: { dataset_id: 's' } } as never), () => leadfeeder.getAction('list_accounts')!.run({ auth, propsValue: {} } as never), () => leadmagic.getAction('validate_email')!.run({ auth, propsValue: { email: 'test@example.com' } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
