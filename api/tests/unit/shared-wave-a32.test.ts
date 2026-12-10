import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkup } from '../../../packages/core/src/integrations/linkup'
import { loyverse } from '../../../packages/core/src/integrations/loyverse'
import { lusha } from '../../../packages/core/src/integrations/lusha'
const original = globalThis.fetch
const auth = { type:'SECRET_TEXT', secret_text:'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece:linkup, action:'search', propsValue:{ query:'example', depth:'standard' } },
 { piece:loyverse, action:'create_customer', propsValue:{ name:'Alex', email:'alex@example.com' } },
 { piece:lusha, action:'search_and_enrich_contact', propsValue:{ email:'alex@example.com' } },
]
describe('Shared wave A32', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirect without reading`, async () => { const r = new Response(null, { status:302, headers:{ Location:'https://untrusted.example' } }); const json = vi.spyOn(r,'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth, propsValue:x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} uses stored credential and documented body`, async () => { const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({ auth, propsValue:x.propsValue }); const [url,o] = f.mock.calls[0]; expect(url).not.toContain('test-key'); if (x.action === 'search') { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ q:'example', depth:'standard', outputType:'searchResults' }) } else if (x.action === 'create_customer') { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ name:'Alex', email:'alex@example.com' }) } else { expect(o.headers.api_key).toBe('test-key'); expect(JSON.parse(o.body)).toEqual({ contacts:[{ email:'alex@example.com' }], reveal:['emails'] }) } })
 }
})
