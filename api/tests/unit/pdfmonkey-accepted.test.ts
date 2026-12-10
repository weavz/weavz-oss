import { afterEach, expect, it, vi } from 'vitest'
import { pdfmonkey } from '../../../packages/core/src/integrations/pdfmonkey'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const context={auth,propsValue:{template_id:'123e4567-e89b-12d3-a456-426614174000',payload:{name:'Ada'}}}
const run=()=>pdfmonkey.getAction('generate_document')!.run(context as never)
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
it('returns an unknown outcome without provider content when accepted response is unusable',async()=>{
 for(const body of ['private response','', 'null','[]','{}','{"document":{"id":"invalid","token":"private"}}']){
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{status:201})))
  expect(await run()).toEqual({status:'unknown',responseDiagnostic:'Provider response unavailable; a document may have been queued.'})
 }
 const r=new Response(null,{status:201});vi.spyOn(r,'json').mockRejectedValue(new Error('private error'));vi.stubGlobal('fetch',vi.fn().mockResolvedValue(r))
 expect(await run()).toEqual({status:'unknown',responseDiagnostic:'Provider response unavailable; a document may have been queued.'})
})
it('preserves document ID and status while excluding signed links and payload',async()=>{
 const id='123e4567-e89b-12d3-a456-426614174001'
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({document:{id,status:'pending',download_url:'secret',payload:{token:'secret'}}}),{status:201})))
 const out=await run();expect(out).toMatchObject({id,status:'pending'});expect(JSON.stringify(out)).not.toContain('secret')
})
it('rejects HTTP errors without returning provider body',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('secret',{status:422})))
 await expect(run()).rejects.toThrow('PDFMonkey request failed (422).')
})
