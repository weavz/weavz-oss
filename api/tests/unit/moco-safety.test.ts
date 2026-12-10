import { afterEach,expect,it,vi } from 'vitest'
import { moco } from '../../../packages/core/src/integrations/moco'
const auth={type:'CUSTOM_AUTH',props:{subdomain:'mycompany',apiKey:'secret'}}
const run=(action:string,propsValue:object)=>moco.getAction(action)!.run({auth,propsValue} as never)
const project={id:12,name:'New name',active:true,customer_report_url:'https://example.com/bearer',custom_properties:{nested:'secret'},secret:'s'}
afterEach(()=>vi.unstubAllGlobals())
it('projects list and get never expose report links or arbitrary nested fields',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify([project]))).mockResolvedValueOnce(new Response(JSON.stringify(project)));vi.stubGlobal('fetch',f)
 expect(await run('list_projects',{})).toEqual([{id:12,name:'New name',active:true}]);expect(await run('get_project',{project_id:'12'})).toEqual({id:12,name:'New name',active:true})
 expect(f.mock.calls[0][1].headers.Authorization).toBe('Token token=secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('returns only confirmed safe renamed project',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(project))))
 expect(await run('rename_project',{project_id:'12',name:'New name'})).toEqual({id:12,name:'New name',active:true})
})
it('handles uncertain writes and explicit errors separately',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('secret')).mockResolvedValueOnce(new Response('secret',{status:500})).mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 for(let i=0;i<3;i++)expect(await run('rename_project',{project_id:'12',name:'New name'})).toMatchObject({status:'unknown'})
 await expect(run('rename_project',{project_id:'12',name:'New name'})).rejects.toThrow('400');await expect(run('rename_project',{project_id:'12',name:'New name'})).rejects.toThrow('302')
})
