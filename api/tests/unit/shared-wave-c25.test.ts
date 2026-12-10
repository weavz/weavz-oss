import { afterEach, describe, expect, it, vi } from 'vitest'
import { kadoa } from '../../../packages/core/src/integrations/kadoa'
import { kaggle } from '../../../packages/core/src/integrations/kaggle'
import { keenIo } from '../../../packages/core/src/integrations/keen-io'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C25', () => {
 it('runs a preview workflow with Kadoa header auth', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await kadoa.getAction('run_workflow')!.run({ auth, propsValue: { workflow_id: 'w1' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.kadoa.com/v4/workflows/w1/run', expect.objectContaining({ method: 'PUT', redirect: 'manual', body: '{"preview":true}', headers: expect.objectContaining({ 'x-api-key': 'test-key' }) }))
 })
 it('suppresses unknown workflow metadata', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"id":"w1","name":"a","token":"private"}')))
  const result = await kadoa.getAction('get_workflow')!.run({ auth, propsValue: { workflow_id: 'w1' } } as never); expect(JSON.stringify(result)).not.toContain('private')
 })
 it('uses Kaggle Bearer and encoded search query', async () => {
  const f = vi.fn().mockResolvedValue(new Response('[]')); vi.stubGlobal('fetch', f)
  await kaggle.getAction('search_datasets')!.run({ auth, propsValue: { search: 'health data', page: 2 } } as never)
  expect(f.mock.calls[0][0]).toBe('https://www.kaggle.com/api/v1/datasets/list?search=health+data&page=2'); expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')
 })
 it('posts Keen events with write key in the header', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"created":true}')); vi.stubGlobal('fetch', f)
  await keenIo.getAction('record_event')!.run({ auth, propsValue: { project_id: 'p1', collection: 'events', event: { count: 1 } } } as never)
  expect(f.mock.calls[0]).toEqual(['https://api.keen.io/3.0/projects/p1/events/events', expect.objectContaining({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ Authorization: 'test-key' }), body: '{"count":1}' })])
 })
 it('rejects redirects and unsafe path segments', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(kadoa.getAction('get_workflow')!.run({ auth, propsValue: { workflow_id: '..' } } as never)).rejects.toThrow('Invalid')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => kadoa.getAction('get_workflow')!.run({ auth, propsValue: { workflow_id: 'w' } } as never), () => kaggle.getAction('search_datasets')!.run({ auth, propsValue: {} } as never), () => keenIo.getAction('count_events')!.run({ auth, propsValue: { project_id: 'p', collection: 'c', timeframe: 'this_7_days' } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
