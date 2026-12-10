import {afterEach,expect,it,vi} from 'vitest'
import {stormboard} from '../../../packages/core/src/integrations/stormboard'
const auth={type:'SECRET_TEXT',secret_text:'secret-key'}
const run=(credential:unknown=auth)=>stormboard.getAction('delete_idea')!.run({auth:credential,propsValue:{idea_id:'3'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it.each(['network','server','bad json','empty'])('reports an unknown deletion for %s outcome',async kind=>{
 const f=vi.fn()
 if(kind==='network')f.mockRejectedValue(new Error('secret-key'))
 else if(kind==='server')f.mockResolvedValue(new Response('secret-key',{status:503}))
 else if(kind==='bad json')f.mockResolvedValue(new Response('secret-key'))
 else f.mockResolvedValue(new Response('{}'))
 vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({status:'unknown',message:'The idea may have been deleted. Check Stormboard before retrying.'})
})
it.each([302,400,401])('rejects explicit HTTP %i response',async status=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status})))
 await expect(run()).rejects.toThrow(`Stormboard request failed (${status})`)
})
it('rejects invalid credentials before contacting provider',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(run(null)).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
