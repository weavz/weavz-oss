import { afterEach, describe, expect, it, vi } from 'vitest'
import { htmlToImage } from '../../../packages/core/src/integrations/html-to-image'
import { htmlCssToImage } from '../../../packages/core/src/integrations/html-css-to-image'
import { hrPartner } from '../../../packages/core/src/integrations/hr-partner'
import { hotspotsystem } from '../../../packages/core/src/integrations/hotspotsystem'
const original = globalThis.fetch
const secret = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: htmlToImage, action: 'render_html', auth: secret, propsValue: { html: '<p>Hello</p>' } },
 { piece: htmlCssToImage, action: 'create_image', auth: { type: 'CUSTOM_AUTH', props: { userId: 'user', apiKey: 'test-key' } }, propsValue: { html: '<p>Hello</p>' } },
 { piece: hrPartner, action: 'get_employee', auth: secret, propsValue: { code: 'EMP1' } },
 { piece: hotspotsystem, action: 'list_locations', auth: secret, propsValue: {} },
]
describe('Shared wave A25', () => {
 for (const testCase of cases) it(`${testCase.action} rejects redirects before reading`, async () => { const response = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(response, 'json'); const text = vi.spyOn(response, 'text'); const f = vi.fn().mockResolvedValue(response); globalThis.fetch = f; await expect((testCase.piece as any)._actions[testCase.action].run({ auth: testCase.auth, propsValue: testCase.propsValue })).rejects.toThrow('302'); expect(f).toHaveBeenCalledTimes(1); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled(); expect(text).not.toHaveBeenCalled() })
 it('posts html2img markup with a stored key and exposes expiry', async () => { const f = vi.fn().mockResolvedValue(new Response('{"id":"1","url":"https://i.html2img.com/a.png","expires_at":"date","credits_remaining":4}')); globalThis.fetch = f; const result = await (htmlToImage as any)._actions.render_html.run({ auth: secret, propsValue: { html: '<p>Hello</p>' } }); expect(f.mock.calls[0][1].headers['X-API-Key']).toBe('test-key'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ html: '<p>Hello</p>' }); expect(result.expiresAt).toBe('date') })
 it('uses Basic auth for the separate HTML/CSS provider', async () => { const f = vi.fn().mockResolvedValue(new Response('{"id":"img","url":"https://hcti.io/v1/image/img"}')); globalThis.fetch = f; await (htmlCssToImage as any)._actions.create_image.run({ auth: { type: 'CUSTOM_AUTH', props: { userId: 'user', apiKey: 'test-key' } }, propsValue: { html: 'hello' } }); expect(f.mock.calls[0][0]).toBe('https://hcti.io/v1/image'); expect(f.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa('user:test-key')}`) })
 it('limits HR Partner response to employee summary fields', async () => { globalThis.fetch = vi.fn().mockResolvedValue(new Response('{"id":1,"code":"EMP1","first_names":"A","tax_number":"secret","custom_data":{"annual-salary":5}}')); const result = await (hrPartner as any)._actions.get_employee.run({ auth: secret, propsValue: { code: 'EMP1' } }); expect(result).toMatchObject({ id: 1, code: 'EMP1', first_names: 'A' }); expect(result).not.toHaveProperty('tax_number'); expect(result).not.toHaveProperty('custom_data') })
 it('returns bounded hotspot location fields with pagination metadata', async () => { const f = vi.fn().mockResolvedValue(new Response('{"metadata":{"total_count":1},"items":[{"id":"1","name":"Shop","password":"secret"}]}')); globalThis.fetch = f; const result = await (hotspotsystem as any)._actions.list_locations.run({ auth: secret, propsValue: { page: 2 } }); expect(f.mock.calls[0][0]).toContain('limit=100&offset=2'); expect(f.mock.calls[0][1].headers['sn-apikey']).toBe('test-key'); expect(result).toEqual({ totalCount: 1, items: [{ id: '1', name: 'Shop' }] }) })
})
