import { afterEach, describe, expect, it, vi } from 'vitest'
import { demio } from '../../../packages/core/src/integrations/demio'
import { dialmycalls } from '../../../packages/core/src/integrations/dialmycalls'
import { devin } from '../../../packages/core/src/integrations/devin'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const customAuth = { type: 'CUSTOM_AUTH', props: { apiKey: 'key', apiSecret: 'secret' } }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C11', () => {
  it('registers a Demio attendee while suppressing personal join credentials', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"hash":"private","join_link":"https://event.demio.com/join/private"}', { status: 201 })); vi.stubGlobal('fetch', f)
    const output = await demio.getAction('register_attendee')!.run({ auth: customAuth, propsValue: { event_id: '86', date_id: '12', name: 'A', email: 'a@example.com' } } as never)
    expect(output).toEqual({ registered: true })
    expect(f).toHaveBeenCalledWith('https://my.demio.com/api/v1/event/register', expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({ 'Api-Key': 'key', 'Api-Secret': 'secret' }), body: JSON.stringify({ id: 86, date_id: 12, name: 'A', email: 'a@example.com' }) }))
  })
  it('uses Basic auth in the header and sends a billable text broadcast', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"meta":{"result":"success"},"results":{"id":"1"}}')); vi.stubGlobal('fetch', f)
    await dialmycalls.getAction('send_text_broadcast')!.run({ auth, propsValue: { name: 'Notice', keyword_id: '11111111-1111-1111-1111-111111111111', message: 'Hello', phones: ['5555555555'] } } as never)
    expect(f).toHaveBeenCalledWith('https://api.dialmycalls.com/2.0/service/text', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Basic dGVzdC1rZXk6' }), body: JSON.stringify({ name: 'Notice', keyword_id: '11111111-1111-1111-1111-111111111111', messages: ['Hello'], contacts: [{ phone: '5555555555' }], send_immediately: true }) }))
  })
  it('uses Devin v3 organization paths for sessions and follow-ups', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('{"session_id":"devin-1"}')); vi.stubGlobal('fetch', f)
    await devin.getAction('create_session')!.run({ auth, propsValue: { organization_id: 'org-1', prompt: 'Fix test' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.devin.ai/v3/organizations/org-1/sessions', expect.objectContaining({ body: '{"prompt":"Fix test"}', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
    await devin.getAction('send_message')!.run({ auth, propsValue: { organization_id: 'org-1', session_id: 'devin-1', message: 'Continue' } } as never)
    expect(f).toHaveBeenLastCalledWith('https://api.devin.ai/v3/organizations/org-1/sessions/devin-1/messages', expect.objectContaining({ body: '{"message":"Continue"}' }))
  })
  it('rejects path traversal and provider failure without leaking error contents', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"meta":{"result":"failure"},"results":{"error":{"message":"test-key"}}}')); vi.stubGlobal('fetch', f)
    await expect(demio.getAction('get_event')!.run({ auth: customAuth, propsValue: { event_id: '..' } } as never)).rejects.toThrow()
    await expect(devin.getAction('get_session')!.run({ auth, propsValue: { organization_id: 'org-1', session_id: '..' } } as never)).rejects.toThrow()
    expect(f).not.toHaveBeenCalled()
    await expect(dialmycalls.getAction('list_contacts')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('DialMyCalls returned an error')
  })
})
