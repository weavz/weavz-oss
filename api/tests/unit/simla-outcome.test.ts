import { afterEach,expect,it,vi } from 'vitest'
import { simla } from '../../../packages/core/src/integrations/simla'
const auth={type:'CUSTOM_AUTH',props:{subdomain:'tenant',apiKey:'secret'}}
const run=()=>simla.getAction('create_customer')!.run({auth,propsValue:{first_name:'Jane'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('returns unknown for network, 5xx and unreadable or incomplete successful responses',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response('secret')).mockResolvedValueOnce(new Response('{}'));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run()).toEqual({status:'unknown',message:'Customer change may have succeeded. Check customer state before retrying.'})
 expect(f.mock.calls[0][1].headers['X-API-KEY']).toBe('secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('keeps explicit HTTP and provider rejections and confirmed success',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302})).mockResolvedValueOnce(new Response('{"success":false}')).mockResolvedValueOnce(new Response('{"success":true,"id":12}'));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302');await expect(run()).rejects.toThrow('rejected');expect(await run()).toEqual({success:true,id:12})
})
