import { afterEach, describe, expect, it, vi } from 'vitest'
import { l2s } from '../../../packages/core/src/integrations/l2s'
import { lessonspace } from '../../../packages/core/src/integrations/lessonspace'
import { lexoffice } from '../../../packages/core/src/integrations/lexoffice'
import { linguapop } from '../../../packages/core/src/integrations/linguapop'
const original = globalThis.fetch
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: l2s, action: 'shorten_url', propsValue: { url:'https://example.com/a', customKey:'example' } },
 { piece: lexoffice, action: 'create_customer', propsValue: { lastName:'Example', firstName:'Alex' } },
 { piece: linguapop, action: 'send_invitation', propsValue: { email:'alex@example.com', languageCode:'eng' } },
 { piece: lessonspace, action: 'list_spaces', propsValue: { page: 2 } },
]
describe('Shared wave A30', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirects before reading`, async () => { const r = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(r, 'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} uses stored auth and documented request`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"invitationId":3,"emailSent":true,"url":"https://example.com/token","secret":"private","count":1,"next":null,"results":[{"id":"id","slug":"slug","name":"name","secret":"private"}]}')); globalThis.fetch = f; const result = await (x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue }); const [url,o] = f.mock.calls[0]; expect(url).not.toContain('test-key'); if (x.action === 'send_invitation') { expect(JSON.parse(o.body)).toEqual({ apiKey:'test-key', email:'alex@example.com', languageCode:'eng', sendEmail:true }); expect(result).toEqual({ invitationId:3, emailSent:true }) } else if (x.action === 'list_spaces') { expect(o.headers.Authorization).toBe('Organisation test-key'); expect(result.results).toEqual([{ id:'id', slug:'slug', name:'name' }]) } else if (x.action === 'create_customer') { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ version:0, roles:{ customer:{} }, person:{ firstName:'Alex', lastName:'Example' } }) } else { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ url:'https://example.com/a', customKey:'example' }) } })
 }
})
