import { afterEach, expect, it, vi } from 'vitest'
import { pdfApiIo } from '../../../packages/core/src/integrations/pdf-api-io'
const auth={type:'SECRET_TEXT',secret_text:'test-key'}
const action=pdfApiIo.getAction('render_pdf')!
const write=vi.fn().mockResolvedValue('file-ref')
const run=()=>action.run({auth,files:{write},propsValue:{template_id:'template_1',data:{name:'Ada'}}} as never)
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks()})
it('stores actual PDF bytes and returns a file reference',async()=>{
 const bytes=new TextEncoder().encode('%PDF-1.4\nhello')
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(bytes,{headers:{'content-type':'application/pdf; charset=binary'}})))
 expect(await run()).toEqual({file:'file-ref',sizeBytes:bytes.length,contentType:'application/pdf'})
 expect(write).toHaveBeenCalledWith({fileName:'document.pdf',data:bytes,contentType:'application/pdf'})
})
it('rejects oversized declared and streamed content before writing',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('%PDF-a',{headers:{'content-type':'application/pdf','content-length':String(10*1024*1024+1)}})).mockResolvedValueOnce(new Response(new Uint8Array(10*1024*1024+1),{headers:{'content-type':'application/pdf'}})))
 await expect(run()).rejects.toThrow('exceeds the 10 MiB limit')
 await expect(run()).rejects.toThrow('exceeds the 10 MiB limit')
 expect(write).not.toHaveBeenCalled()
})
it('rejects invalid content type and non-PDF bodies before writing',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('{"status":200}',{headers:{'content-type':'application/json'}})).mockResolvedValueOnce(new Response('not a pdf',{headers:{'content-type':'application/pdf'}})))
 await expect(run()).rejects.toThrow('unexpected content type')
 await expect(run()).rejects.toThrow('did not return a PDF')
 expect(write).not.toHaveBeenCalled()
})
it('rejects redirects before reading body',async()=>{
 const response=new Response('secret',{status:302,headers:{location:'https://evil.invalid'}})
 const spy=vi.spyOn(response,'arrayBuffer');vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response))
 await expect(run()).rejects.toThrow('(302)');expect(spy).not.toHaveBeenCalled();expect(write).not.toHaveBeenCalled()
})
