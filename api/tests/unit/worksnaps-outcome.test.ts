import {afterEach,expect,it,vi} from 'vitest'
import {worksnaps} from '../../../packages/core/src/integrations/worksnaps'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>worksnaps.getAction('create_project')!.run({auth,propsValue:{name:'Project'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('reports uncertain create outcome without response or credentials',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response('bad',{status:201})).mockResolvedValueOnce(new Response(null,{status:200}));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run()).toEqual({status:'unknown',message:'Creation may have succeeded. Check Worksnaps before retrying.'})
 expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('preserves explicit failures and confirms documented creation',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302})).mockResolvedValueOnce(new Response('<reply><status>1</status><project><id>12</id></project></reply>',{status:201}));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302');expect(await run()).toEqual({id:'12'})
})
