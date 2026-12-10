import { afterEach, describe, expect, it, vi } from 'vitest'
import { klazify } from '../../../packages/core/src/integrations/klazify'
import { klipfolio } from '../../../packages/core/src/integrations/klipfolio'
import { langbase } from '../../../packages/core/src/integrations/langbase'
import { laposta } from '../../../packages/core/src/integrations/laposta'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C27', () => {
 it('classifies a domain with bearer key', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"success":true}')); vi.stubGlobal('fetch', f)
  await klazify.getAction('classify_domain')!.run({ auth, propsValue: { url: 'example.com' } } as never)
  expect(f).toHaveBeenCalledWith('https://www.klazify.com/api/categorize', expect.objectContaining({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: '{"url":"example.com"}' }))
 })
 it('creates a Klipfolio dashboard', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"meta":{"success":true}}')); vi.stubGlobal('fetch', f)
  await klipfolio.getAction('create_dashboard')!.run({ auth, propsValue: { name: 'Test' } } as never)
  expect(f).toHaveBeenCalledWith('https://app.klipfolio.com/api/1.0/tabs', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'kf-api-key': 'test-key' }), body: '{"name":"Test"}' }))
 })
 it('runs a Langbase pipe without streaming', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"completion":"ok"}')); vi.stubGlobal('fetch', f)
  await langbase.getAction('run_pipe')!.run({ auth, propsValue: { message: 'Hello' } } as never)
  expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"messages":[{"role":"user","content":"Hello"}],"stream":false}' })
 })
 it('adds Laposta subscribers without bypassing double opt-in', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await laposta.getAction('add_member')!.run({ auth, propsValue: { list_id: 'list1', email: 'test@example.com', ip: '198.51.100.10' } } as never)
  const [url, options] = f.mock.calls[0]; expect(url).toBe('https://api.laposta.org/v2/member'); expect(options.headers.Authorization).toBe(`Basic ${btoa('test-key:')}`); const params = new URLSearchParams(options.body); expect(params.get('ip')).toBe('198.51.100.10'); expect(params.has('options[ignore_doubleoptin]')).toBe(false)
 })
 it('checks provider errors and blocks redirects and unsafe IDs', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"meta":{"success":false}}')))
  await expect(klipfolio.getAction('list_dashboards')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('rejected')
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(klipfolio.getAction('get_dashboard')!.run({ auth, propsValue: { dashboard_id: '..' } } as never)).rejects.toThrow('Invalid')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => klazify.getAction('classify_domain')!.run({ auth, propsValue: { url: 'example.com' } } as never), () => klipfolio.getAction('list_dashboards')!.run({ auth, propsValue: {} } as never), () => langbase.getAction('run_pipe')!.run({ auth, propsValue: { message: 'hi' } } as never), () => laposta.getAction('list_lists')!.run({ auth, propsValue: {} } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(4); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
