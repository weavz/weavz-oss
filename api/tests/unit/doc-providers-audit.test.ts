import { afterEach, expect, it, vi } from 'vitest'
import { docmosis } from '../../../packages/core/src/integrations/docmosis'
import { docparser } from '../../../packages/core/src/integrations/docparser'
import { docraptor } from '../../../packages/core/src/integrations/docraptor'
const auth={type:'SECRET_TEXT',secret_text:'key'}
afterEach(()=>vi.unstubAllGlobals())
it('rejects a base64 document whose decoded size exceeds 2 MiB',async()=>{const f=vi.fn();vi.stubGlobal('fetch',f);await expect(docparser.getAction('upload_document')!.run({auth,propsValue:{parserId:'abc',filename:'x',content:'AAAA'.repeat(699051)}} as never)).rejects.toThrow('2 MiB');expect(f).not.toHaveBeenCalled()})
it('cancels oversized PDF bodies before reading',async()=>{for(const [piece,propsValue] of [[docmosis,{region:'us',templateName:'x',data:{}}],[docraptor,{html:'x',test:true}]] as const){const cancel=vi.fn();vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(new ReadableStream({cancel}),{headers:{'content-length':String(3*1024*1024)}})));await expect(piece.getAction('render_pdf')!.run({auth,propsValue} as never)).rejects.toThrow('2 MiB');expect(cancel).toHaveBeenCalledOnce()}})
it('discloses DocRaptor external resource retrieval',()=>expect(docraptor.getAction('render_pdf')!.description).toContain('external resources'))
