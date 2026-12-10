import { afterEach, expect, it, vi } from 'vitest'
import { moreTrees } from '../../../packages/core/src/integrations/more-trees'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const action=moreTrees.getAction('plant_for_account')!
const run=(mode:'live'|'test')=>action.run({auth,propsValue:{accountCode:'account',quantity:1,mode}} as never)
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
it('reports unknown without leaking unreadable or incomplete responses in live and test mode',async()=>{
 for(const mode of ['live','test'] as const) for(const body of ['private body','','null','[]','{}','{"test":false,"private":"secret"}']){
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{status:201})))
  expect(await run(mode)).toEqual({status:'unknown',responseDiagnostic:'Provider response unavailable; the planting request may have been processed. Check the account before retrying.'})
 }
 const r=new Response(null,{status:201});vi.spyOn(r,'json').mockRejectedValue(new Error('private'));vi.stubGlobal('fetch',vi.fn().mockResolvedValue(r))
 expect((await run('live') as any).status).toBe('unknown')
})
it('returns documented credit details and does not conceal structured errors',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response('{"test":false,"plant_for_others":false,"credits_used":2,"credits_remaining":3,"project_id":1,"tree_id":2,"private":"secret"}',{status:201})).mockResolvedValueOnce(new Response('{"error":"private"}',{status:200})).mockResolvedValueOnce(new Response('private',{status:400}));vi.stubGlobal('fetch',f)
 expect(await run('live')).toEqual({test:false,plant_for_others:false,credits_used:2,credits_remaining:3,project_id:1,tree_id:2})
 expect(JSON.parse(f.mock.calls[0][1].body).test).toBe(false)
 expect(await run('test')).toEqual({status:'provider_error',responseDiagnostic:'The provider reported an error; check the account before retrying.'})
 expect(JSON.parse(f.mock.calls[1][1].body).test).toBe(true)
 await expect(run('live')).rejects.toThrow('More Trees request failed (400)')
})
