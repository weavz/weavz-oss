import { afterEach, describe, expect, it, vi } from 'vitest'
import { kintone } from '../../../packages/core/src/integrations/kintone'
import { knack } from '../../../packages/core/src/integrations/knack'
import { kieAi } from '../../../packages/core/src/integrations/kie-ai'
const kintoneAuth = { type: 'CUSTOM_AUTH', props: { host: 'tenant.kintone.com', apiKey: 'private' } }
const knackAuth = { type: 'CUSTOM_AUTH', props: { appId: 'app1', apiKey: 'private' } }
const key = { type: 'SECRET_TEXT', secret_text: 'private' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C26', () => {
 it('creates a Kintone record with scoped token', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"id":"1"}')); vi.stubGlobal('fetch', f)
  await kintone.getAction('create_record')!.run({ auth: kintoneAuth, propsValue: { app: 4, fields: { Name: { value: 'A' } } } } as never)
  expect(f).toHaveBeenCalledWith('https://tenant.kintone.com/k/v1/record.json', expect.objectContaining({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ 'X-Cybozu-API-Token': 'private' }), body: '{"app":4,"record":{"Name":{"value":"A"}}}' }))
 })
 it('rejects forged tenant hosts before sending credentials', async () => {
  const f = vi.fn(); vi.stubGlobal('fetch', f)
  for (const host of ['tenant.kintone.com.evil.test', 'evil-kintone.com', 'tenant.kintone.com:443', 'a.b.kintone.com']) await expect(kintone.getAction('list_records')!.run({ auth: { props: { host, apiKey: 'private' } }, propsValue: { app: 1 } } as never)).rejects.toThrow('Invalid Kintone')
  expect(f).not.toHaveBeenCalled()
 })
 it('updates a Knack record with both authentication headers', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await knack.getAction('update_record')!.run({ auth: knackAuth, propsValue: { object: 'object_1', record_id: 'r1', fields: { field_1: 'Value' } } } as never)
  expect(f).toHaveBeenCalledWith('https://api.knack.com/v1/objects/object_1/records/r1', expect.objectContaining({ method: 'PUT', redirect: 'manual', headers: expect.objectContaining({ 'X-Knack-Application-Id': 'app1', 'X-Knack-REST-API-Key': 'private' }) }))
 })
 it('creates billable KIE.AI tasks and withholds result links', async () => {
  const f = vi.fn().mockResolvedValueOnce(new Response('{"code":200,"data":{"taskId":"task_1"}}')).mockResolvedValueOnce(new Response('{"code":200,"data":{"taskId":"task_1","state":"success","resultJson":"private-url"}}')); vi.stubGlobal('fetch', f)
  expect(await kieAi.getAction('create_image_task')!.run({ auth: key, propsValue: { prompt: 'A scene' } } as never)).toEqual({ taskId: 'task_1' })
  const result = await kieAi.getAction('get_task_status')!.run({ auth: key, propsValue: { task_id: 'task_1' } } as never); expect(JSON.stringify(result)).not.toContain('private-url')
 })
 it('checks KIE.AI application error codes and rejects redirects', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"code":402}')))
  await expect(kieAi.getAction('get_task_status')!.run({ auth: key, propsValue: { task_id: 'task_1' } } as never)).rejects.toThrow('rejected')
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  for (const run of [() => kintone.getAction('list_records')!.run({ auth: kintoneAuth, propsValue: { app: 1 } } as never), () => knack.getAction('get_record')!.run({ auth: knackAuth, propsValue: { object: 'object_1', record_id: '1' } } as never), () => kieAi.getAction('get_task_status')!.run({ auth: key, propsValue: { task_id: 'task_1' } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
