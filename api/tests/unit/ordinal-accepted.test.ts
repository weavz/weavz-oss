import { afterEach, expect, it, vi } from 'vitest'
import { ordinal } from '../../../packages/core/src/integrations/ordinal'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const context={auth,propsValue:{title:'Draft',publish_at:'2026-12-01T12:00:00Z',copy:'hello'}}
const run=()=>ordinal.getAction('create_linkedin_draft')!.run(context as never)
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
it('reports unknown outcome when successful creation has no usable ID',async()=>{
 for(const body of ['private text','','null','[]','{}','{"id":"invalid","token":"secret"}']){
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{status:200})))
  expect(await run()).toEqual({status:'unknown',responseDiagnostic:'Provider response unavailable; the draft may have been created.'})
 }
 const r=new Response(null,{status:200});vi.spyOn(r,'text').mockRejectedValue(new Error('private'));vi.stubGlobal('fetch',vi.fn().mockResolvedValue(r))
 expect(await run()).toEqual({status:'unknown',responseDiagnostic:'Provider response unavailable; the draft may have been created.'})
})
it('preserves draft metadata and rejects HTTP errors without leaking response content',async()=>{
 const id='123e4567-e89b-12d3-a456-426614174000';const f=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({id,status:'ToDo',url:'secret'}))).mockResolvedValueOnce(new Response('secret',{status:400}));vi.stubGlobal('fetch',f)
 const out=await run();expect(out).toMatchObject({id,status:'ToDo'});expect(JSON.stringify(out)).not.toContain('secret')
 expect(JSON.parse(f.mock.calls[0][1].body).status).toBe('ToDo');await expect(run()).rejects.toThrow('Ordinal request failed (400).')
})
