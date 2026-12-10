import { afterEach, expect, it, vi } from 'vitest'
import { feathery } from '../../../packages/core/src/integrations/feathery'
const auth = { type:'CUSTOM_AUTH', props:{clientId:'client',clientSecret:'secret',region:'us'} }
const propsValue = { form_id:'f1',user_id:'u1',fields:{name:'A'},complete:true }
const run = () => feathery.getAction('upsert_submission')!.run({auth,propsValue} as never)
afterEach(()=>vi.unstubAllGlobals())
it.each(['network','server'])('reports unknown after %s submission outcome',async kind=>{
 const f=vi.fn().mockResolvedValueOnce(new Response('{"access_token":"token"}'))
 if(kind==='network') f.mockRejectedValueOnce(new Error('secret'))
 else f.mockResolvedValueOnce(new Response('secret',{status:503}))
 vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({status:'unknown',message:'The submission may have completed. Check Feathery before retrying.'})
})
it.each([302,400,401])('rejects explicit HTTP %i from submission',async status=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('{"access_token":"token"}')).mockResolvedValueOnce(new Response(null,{status})))
 await expect(run()).rejects.toThrow(`Feathery request failed (${status})`)
})
it('treats authentication failure as an error before sending a submission',async()=>{
 const f=vi.fn().mockRejectedValue(new Error('secret'));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('Feathery authentication failed');expect(f).toHaveBeenCalledTimes(1)
})
