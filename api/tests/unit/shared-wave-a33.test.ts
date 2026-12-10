import { afterEach, describe, expect, it, vi } from 'vitest'
import { mailersend } from '../../../packages/core/src/integrations/mailersend'
import { mailtrap } from '../../../packages/core/src/integrations/mailtrap'
import { mailsoftly } from '../../../packages/core/src/integrations/mailsoftly'
import { manus } from '../../../packages/core/src/integrations/manus'
const original = globalThis.fetch
const auth = { type:'SECRET_TEXT', secret_text:'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const msg = { from:'sender@example.com', to:'recipient@example.com', subject:'Hello', text:'Welcome' }
const cases = [
 { piece:mailersend, action:'send_email', propsValue:msg },
 { piece:mailtrap, action:'send_email', propsValue:msg },
 { piece:mailsoftly, action:'create_contact', propsValue:{ email:'alex@example.com', firstName:'Alex' } },
 { piece:manus, action:'create_task', propsValue:{ prompt:'Summarize this document.' } },
]
describe('Shared wave A33', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirect before reading`, async () => { const r = new Response(null,{ status:302, headers:{ Location:'https://untrusted.example' } }); const text = vi.spyOn(r,'text'); const json = vi.spyOn(r,'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth, propsValue:x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(text).not.toHaveBeenCalled(); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} uses stored auth and documented payload`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"ok":true,"task_id":"abc"}',{ status:202, headers:{ 'x-message-id':'message-1' } })); globalThis.fetch = f; const result = await (x.piece as any)._actions[x.action].run({ auth, propsValue:x.propsValue }); const [url,o] = f.mock.calls[0]; expect(url).not.toContain('test-key'); if (x.piece === manus) { expect(o.headers['x-manus-api-key']).toBe('test-key'); expect(JSON.parse(o.body)).toEqual({ message:{ content:'Summarize this document.' } }); expect(result.taskId).toBe('abc') } else if (x.piece === mailsoftly) { expect(o.headers.Authorization).toBe('test-key'); expect(JSON.parse(o.body)).toEqual({ email:'alex@example.com', first_name:'Alex' }) } else { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ from:{ email:msg.from }, to:[{ email:msg.to }], subject:msg.subject, text:msg.text }); if (x.piece === mailersend) expect(result.messageId).toBe('message-1') } })
 }
 it('preserves MailerSend suppressed-recipient warnings without inventing delivery', async () => { globalThis.fetch = vi.fn().mockResolvedValue(new Response('{"warnings":[{"type":"ALL_SUPPRESSED"}]}',{ status:202 })); const result = await (mailersend as any)._actions.send_email.run({ auth, propsValue:msg }); expect(result.messageId).toBeNull(); expect(result.details.warnings[0].type).toBe('ALL_SUPPRESSED') })
 it('retrieves a Manus task status with its task ID', async () => { const f = vi.fn().mockResolvedValue(new Response('{"ok":true,"task":{"status":"running"}}')); globalThis.fetch = f; const result = await (manus as any)._actions.get_task.run({ auth, propsValue:{ taskId:'task123' } }); expect(new URL(f.mock.calls[0][0]).searchParams.get('task_id')).toBe('task123'); expect(result.task.status).toBe('running') })
 it('handles an empty MailerSend 202 response', async () => { globalThis.fetch = vi.fn().mockResolvedValue(new Response(null,{ status:202, headers:{ 'x-message-id':'id' } })); const result = await (mailersend as any)._actions.send_email.run({ auth, propsValue:msg }); expect(result.messageId).toBe('id') })
})
