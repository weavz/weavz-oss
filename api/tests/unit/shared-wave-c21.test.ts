import { afterEach, describe, expect, it, vi } from 'vitest'
import { honeybadger } from '../../../packages/core/src/integrations/honeybadger'
import { honeyhive } from '../../../packages/core/src/integrations/honeyhive'
import { hookdeck } from '../../../packages/core/src/integrations/hookdeck'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C21', () => {
 it('updates a Honeybadger fault with v2 personal token auth', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{}')); vi.stubGlobal('fetch', f)
  await honeybadger.getAction('update_fault')!.run({ auth, propsValue: { project_id: '1', fault_id: '2', resolved: true } } as never)
  expect(f).toHaveBeenCalledWith('https://app.honeybadger.io/v2/projects/1/faults/2', expect.objectContaining({ method: 'PUT', redirect: 'manual', headers: expect.objectContaining({ Authorization: `Basic ${btoa('test-key:')}` }), body: '{"fault":{"resolved":true}}' }))
 })
 it('creates and updates HoneyHive datasets with data plane bearer auth', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{}')); vi.stubGlobal('fetch', f)
  await honeyhive.getAction('create_dataset')!.run({ auth, propsValue: { project_id: 'p1', name: 'eval' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.dp1.us.honeyhive.ai/v1/projects/p1/datasets', expect.objectContaining({ method: 'POST', redirect: 'manual', body: '{"name":"eval"}', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
  await honeyhive.getAction('update_dataset')!.run({ auth, propsValue: { project_id: 'p1', dataset_id: 'd1', name: 'new' } } as never)
  expect(f.mock.calls[1][1]).toMatchObject({ method: 'PATCH', body: '{"name":"new"}' })
 })
 it('suppresses Hookdeck payloads and headers and describes replay side effects', async () => {
  const f = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ id: 'req_123', data: { headers: { authorization: 'secret' }, body: 'private' } }))); vi.stubGlobal('fetch', f)
  const result = await hookdeck.getAction('get_request')!.run({ auth, propsValue: { request_id: 'req_123' } } as never)
  expect(JSON.stringify(result)).not.toMatch(/secret|private/)
  await hookdeck.getAction('replay_request')!.run({ auth, propsValue: { request_id: 'req_123' } } as never)
  expect(f.mock.calls[1][1]).toMatchObject({ method: 'POST', redirect: 'manual', body: '{}' })
 })
 it('rejects redirects and invalid IDs without following requests', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(honeyhive.getAction('list_datasets')!.run({ auth, propsValue: { project_id: '..' } } as never)).rejects.toThrow('Invalid ID')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => honeybadger.getAction('list_projects')!.run({ auth, propsValue: {} } as never), () => honeyhive.getAction('list_datasets')!.run({ auth, propsValue: { project_id: 'p1' } } as never), () => hookdeck.getAction('list_requests')!.run({ auth, propsValue: {} } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3)
  for (const [, options] of f.mock.calls) expect(options.redirect).toBe('manual')
 })
})
