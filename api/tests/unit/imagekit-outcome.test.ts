import {afterEach,expect,it,vi} from 'vitest'
import {imagekit} from '../../../packages/core/src/integrations/imagekit'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=(action:string)=>imagekit.getAction(action)!.run({auth,propsValue:{file_id:'file_123',description:'test'}} as never)
afterEach(()=>vi.unstubAllGlobals())
for(const action of ['update_file_description','delete_file']){
 it(`${action} preserves uncertain write outcomes`,async()=>{
  const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response('bad'));vi.stubGlobal('fetch',f)
  for(let i=0;i<3;i++)expect(await run(action)).toEqual({status:'unknown',message:'The file change may have succeeded. Check ImageKit before retrying.'})
  expect(f.mock.calls[0][1].redirect).toBe('manual')
 })
 it(`${action} keeps clear failures and empty confirmed response`,async()=>{
  const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302})).mockResolvedValueOnce(new Response(null,{status:204}));vi.stubGlobal('fetch',f)
  await expect(run(action)).rejects.toThrow('400');await expect(run(action)).rejects.toThrow('302');expect(await run(action)).toEqual({success:true})
 })
}
