import {afterEach,expect,it,vi} from 'vitest'
import {rentman} from '../../../packages/core/src/integrations/rentman'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=(action:string)=>rentman.getAction(action)!.run({auth,propsValue:{name:'Company',type:'company',contact_id:'123'}} as never)
afterEach(()=>vi.unstubAllGlobals())
for(const action of ['create_contact','delete_contact']){
 it(`${action} returns uncertain results safely`,async()=>{
  const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response(null,{status:202}));vi.stubGlobal('fetch',f)
  for(let i=0;i<3;i++)expect(await run(action)).toEqual({status:'unknown',message:'The contact change may have succeeded. Check Rentman before retrying.'})
  expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
 })
 it(`${action} preserves explicit provider errors`,async()=>{
  const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
  await expect(run(action)).rejects.toThrow('400');await expect(run(action)).rejects.toThrow('302')
 })
}
it('returns unknown when the successful create body is malformed',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('private')));expect(await run('create_contact')).toMatchObject({status:'unknown'})
})
