import { afterEach, expect, it, vi } from 'vitest'
import { workiom } from '../../../packages/core/src/integrations/workiom'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const run=()=>workiom.getAction('create_record')!.run({auth,propsValue:{id:'list-id',fields:{'1':'value'}}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('preserves a response without claiming an undocumented result schema',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{"result":{"id":"1"}}')))
 expect(await run()).toMatchObject({status:'provider_responded',data:{result:{id:'1'}}})
})
it('reports uncertain write outcomes without retry-inducing errors',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(new Response('',{status:500})).mockResolvedValueOnce(new Response('not json'))
 vi.stubGlobal('fetch',f)
 for(let i=0;i<3;i++)expect(await run()).toMatchObject({status:'unknown',message:expect.stringMatching(/check workiom records before retrying/i)})
})
it('keeps explicit errors and redirects as failures',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302')
})

it('rejects missing credentials without sending a request',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(workiom.getAction('create_record')!.run({auth:null,propsValue:{id:'list-id',fields:{'1':'value'}}} as never)).rejects.toThrow()
 expect(f).not.toHaveBeenCalled()
})
