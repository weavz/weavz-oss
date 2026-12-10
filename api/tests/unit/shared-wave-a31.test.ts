import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkhut } from '../../../packages/core/src/integrations/linkhut'
import { linkly } from '../../../packages/core/src/integrations/linkly'
const original = globalThis.fetch
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: linkhut, action: 'add_bookmark', propsValue: { url:'https://example.com/a', description:'Example' } },
 { piece: linkly, action: 'create_link', propsValue: { workspaceId: 1, url:'https://example.com/a', name:'Campaign' } },
]
describe('Shared wave A31', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirects before reading`, async () => { const r = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(r, 'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} sends stored token in header with documented data`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"result_code":"done"}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue }); const [url,o] = f.mock.calls[0]; expect(url).not.toContain('test-key'); expect(o.headers.Authorization).toBe('Bearer test-key'); if (x.action === 'add_bookmark') { expect(new URL(url).searchParams.get('shared')).toBe('no'); expect(new URL(url).searchParams.get('replace')).toBe('no') } else expect(JSON.parse(o.body)).toEqual({ workspace_id:1, url:'https://example.com/a', name:'Campaign' }) })
 }
 it('does not treat a Linkhut application error as success', async () => { globalThis.fetch = vi.fn().mockResolvedValue(new Response('{"result_code":"failed"}')); await expect((linkhut as any)._actions.add_bookmark.run({ auth, propsValue: cases[0].propsValue })).rejects.toThrow('did not save') })
})
