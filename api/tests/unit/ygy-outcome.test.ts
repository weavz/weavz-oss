import { afterEach,expect,it,vi } from 'vitest'
import { yGy } from '../../../packages/core/src/integrations/y-gy'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const run=(action:string)=>yGy.getAction(action)!.run({auth,propsValue:{id:'12',url:'https://example.com'}} as never)
afterEach(()=>vi.unstubAllGlobals())
for(const action of ['create_link','update_link']) {
 it(`${action} reports uncertain outcomes after network, 5xx, and malformed response`,async()=>{
  const f=vi.fn().mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(new Response('',{status:500})).mockResolvedValueOnce(new Response('not-json')).mockResolvedValueOnce(new Response('{}'));vi.stubGlobal('fetch',f)
  for(let i=0;i<4;i++)expect(await run(action)).toMatchObject({status:'unknown',message:expect.stringMatching(/check existing.*before retrying/i)})
 })
 it(`${action} keeps explicit errors and returns safe documented success fields`,async()=>{
  const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(JSON.stringify({id:12,url:'https://y.gy/a',zapier_key:'secret'})));vi.stubGlobal('fetch',f)
  await expect(run(action)).rejects.toThrow('400');expect(await run(action)).toEqual({id:12,url:'https://y.gy/a'})
 })
}

it('rejects missing credentials without sending a request',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(yGy.getAction('create_link')!.run({auth:null,propsValue:{url:'https://example.com'}} as never)).rejects.toThrow()
 expect(f).not.toHaveBeenCalled()
})
