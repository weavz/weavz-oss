import { afterEach, describe, expect, it, vi } from 'vitest'
import { instatus } from '../../../packages/core/src/integrations/instatus'
import { intelliprint } from '../../../packages/core/src/integrations/intelliprint'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C23', () => {
 it('creates an unpublished incident without notifying unless explicitly requested', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await instatus.getAction('create_incident')!.run({ auth, propsValue: { page_id: 'page1', name: 'Incident', message: 'Investigating', status: 'INVESTIGATING' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.instatus.com/v1/page1/incidents', expect.objectContaining({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: '{"name":"Incident","message":"Investigating","status":"INVESTIGATING","shouldPublish":false,"notify":false}' }))
 })
 it('updates an incident and supports explicit notification', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await instatus.getAction('update_incident')!.run({ auth, propsValue: { page_id: 'page1', incident_id: 'i1', status: 'RESOLVED', notify: true } } as never)
  expect(f.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: '{"status":"RESOLVED","notify":true}' })
 })
 it('creates a test draft without confirming or sending mail', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"id":"print_1"}')); vi.stubGlobal('fetch', f)
  await intelliprint.getAction('create_draft')!.run({ auth, propsValue: { content: 'Hello', mailing_list: 'mal_1' } } as never)
  const [url, options] = f.mock.calls[0]; expect(url).toBe('https://api.intelliprint.net/v1/prints'); expect(options.redirect).toBe('manual'); expect(options.body.get('confirmed')).toBe('false'); expect(options.body.get('testmode')).toBe('true'); expect(options.body.get('mailing_list')).toBe('mal_1')
 })
 it('returns safe print metadata and sends a cancellation request', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{"id":"print_1","recipient":"private","file":"secret"}')); vi.stubGlobal('fetch', f)
  const result = await intelliprint.getAction('get_print_job')!.run({ auth, propsValue: { print_id: 'print_1' } } as never)
  expect(JSON.stringify(result)).not.toMatch(/private|secret/)
  await intelliprint.getAction('cancel_print_job')!.run({ auth, propsValue: { print_id: 'print_1' } } as never)
  expect(f.mock.calls[1]).toEqual(['https://api.intelliprint.net/v1/prints/print_1', expect.objectContaining({ method: 'DELETE', redirect: 'manual' })])
 })
 it('rejects unsafe IDs before fetch and redirects before reading', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(intelliprint.getAction('get_print_job')!.run({ auth, propsValue: { print_id: '..' } } as never)).rejects.toThrow('Invalid')
  expect(f).not.toHaveBeenCalled()
  await expect(instatus.getAction('get_incident')!.run({ auth, propsValue: { page_id: 'p', incident_id: 'i' } } as never)).rejects.toThrow('(302)')
  await expect(intelliprint.getAction('get_print_job')!.run({ auth, propsValue: { print_id: 'p' } } as never)).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(2)
  for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
