import { afterEach, describe, expect, it, vi } from 'vitest'
import { emailListVerify } from '../../../packages/core/src/integrations/email-list-verify'
import { emailable } from '../../../packages/core/src/integrations/emailable'
import { emelia } from '../../../packages/core/src/integrations/emelia'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C13a', () => {
  it('uses EmailListVerify header credentials, handles plain errors and async jobs', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('error_credit')).mockResolvedValueOnce(new Response('{"id":"j1","email":"a@example.com","quality":"standard"}', { status: 201 })); vi.stubGlobal('fetch', f)
    await expect(emailListVerify.getAction('verify_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never)).rejects.toThrow('insufficient credits')
    await emailListVerify.getAction('create_verification_job')!.run({ auth, propsValue: { email: 'a@example.com' } } as never)
    expect(f).toHaveBeenLastCalledWith('https://api.emaillistverify.com/api/emailJobs', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-api-key': 'test-key' }), body: '{"email":"a@example.com","quality":"standard"}' }))
  })
  it('treats Emailable HTTP 249 as pending and hides batch download links', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('{"message":"pending"}', { status: 249 })).mockResolvedValueOnce(new Response('{"id":"b1","download_file":"https://example.test/?secret=abc","emails":[]}')); vi.stubGlobal('fetch', f)
    await expect(emailable.getAction('verify_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never)).resolves.toEqual({ pending: true })
    await expect(emailable.getAction('get_batch')!.run({ auth, propsValue: { batch_id: 'b1' } } as never)).resolves.toEqual({ id: 'b1', emails: [] })
    expect(f).toHaveBeenCalledWith('https://api.emailable.com/v1/verify?email=a%40example.com', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
  })
  it('adds an Emelia contact and rejects malformed IDs without fetch', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"success":true,"leadId":"lead"}')); vi.stubGlobal('fetch', f)
    await emelia.getAction('add_contact')!.run({ auth, propsValue: { list_id: '66f1c0ffee5a7d3b2c4e8a10', email: 'a@example.com', first_name: 'A' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.emelia.io/lists/list/66f1c0ffee5a7d3b2c4e8a10/contacts', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'test-key' }), body: '{"email":"a@example.com","firstName":"A"}' }))
    f.mockClear(); await expect(emelia.getAction('delete_list')!.run({ auth, propsValue: { list_id: '..' } } as never)).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  })
})
