import { afterEach, describe, expect, it, vi } from 'vitest'
import { icypeas } from '../../../packages/core/src/integrations/icypeas'
import { imagekit } from '../../../packages/core/src/integrations/imagekit'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C22', () => {
 it('starts an Icypeas search and retrieves its asynchronous result', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{"success":true,"item":{"_id":"x"}}')); vi.stubGlobal('fetch', f)
  await icypeas.getAction('find_email')!.run({ auth, propsValue: { firstname: 'Jane', domain: 'example.com' } } as never)
  expect(f).toHaveBeenCalledWith('https://app.icypeas.com/api/email-search', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ Authorization: 'test-key' }), body: '{"firstname":"Jane","lastname":"","domainOrCompany":"example.com"}' }))
  await icypeas.getAction('get_search_result')!.run({ auth, propsValue: { search_id: 'x' } } as never)
  expect(f.mock.calls[1][1].body).toBe('{"id":"x"}')
 })
 it('rejects Icypeas validation failures returned with HTTP 200', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"success":false,"validationErrors":[]}')))
  await expect(icypeas.getAction('verify_email')!.run({ auth, propsValue: { email: 'bad' } } as never)).rejects.toThrow('rejected')
 })
 it('updates ImageKit file metadata and suppresses delivery URLs', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{"fileId":"id","url":"https://example.test/private","name":"file"}')); vi.stubGlobal('fetch', f)
  const result = await imagekit.getAction('get_file')!.run({ auth, propsValue: { file_id: 'id' } } as never)
  expect(JSON.stringify(result)).not.toContain('private')
  await imagekit.getAction('update_file_description')!.run({ auth, propsValue: { file_id: 'id', description: 'New' } } as never)
  expect(f.mock.calls[1]).toEqual(['https://api.imagekit.io/v1/files/id/details', expect.objectContaining({ method: 'PATCH', redirect: 'manual', body: '{"description":"New"}', headers: expect.objectContaining({ Authorization: `Basic ${btoa('test-key:')}` }) })])
 })
 it('blocks redirects and invalid file IDs', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(imagekit.getAction('delete_file')!.run({ auth, propsValue: { file_id: '..' } } as never)).rejects.toThrow('Invalid file ID')
  expect(f).not.toHaveBeenCalled()
  await expect(imagekit.getAction('get_file')!.run({ auth, propsValue: { file_id: 'id' } } as never)).rejects.toThrow('(302)')
  await expect(icypeas.getAction('verify_email')!.run({ auth, propsValue: { email: 'test@example.com' } } as never)).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(2)
  for (const [, options] of f.mock.calls) expect(options.redirect).toBe('manual')
 })
})
