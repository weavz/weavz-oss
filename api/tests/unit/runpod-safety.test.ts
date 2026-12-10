import { afterEach,expect,it,vi } from 'vitest'
import { runpod } from '../../../packages/core/src/integrations/runpod'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=(credential:unknown=auth)=>runpod.getAction('submit_job')!.run({auth:credential,propsValue:{endpoint_id:'endpoint',input:{prompt:'test'}}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('rejects missing credentials before making a request',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(run(null)).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
it('reports network, 5xx and malformed success as unknown without response contents',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response('secret',{status:200}));vi.stubGlobal('fetch',f)
 for(let i=0;i<3;i++)expect(await run()).toEqual({status:'unknown',message:'Job submission may have succeeded. Check jobs before retrying.'})
 expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('preserves explicit errors and confirmed jobs',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302})).mockResolvedValueOnce(new Response(JSON.stringify({id:'job',status:'IN_QUEUE'})));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302');expect(await run()).toEqual({id:'job',status:'IN_QUEUE'})
})
