import {afterEach,expect,it,vi} from 'vitest'
import {satismeter} from '../../../packages/core/src/integrations/satismeter'
const auth={type:'SECRET_TEXT',secret_text:'private-key'}
const run=(action:string)=>satismeter.getAction(action)!.run({auth,propsValue:{project:'project1'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('projects only documented project and survey metadata',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{id:'p',name:'Name',apiKey:'private-key'}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:[{id:'s',name:'Survey',type:'nps',state:'live',accessToken:'private-key'}]})));vi.stubGlobal('fetch',f)
 expect(await run('get_project')).toEqual({data:{id:'p',name:'Name'}});expect(await run('list_surveys')).toEqual({data:[{id:'s',name:'Survey',type:'nps',state:'live'}]});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer private-key')
})
it('keeps answers and pagination while withholding referrers and arbitrary traits',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({page:{nextPageCursor:'next',hasNextPage:true,size:20},data:[{id:'r',answers:[{id:'q',value:'private-key',secret:'private'}],user:{id:'u',email:'a@example.com',traits:{secret:'private'}},referrer:'https://example.com/?token=private',other:'private'}]}))))
 const value=await run('list_responses');expect(value).toEqual({page:{nextPageCursor:'next',hasNextPage:true,size:20},data:[{id:'r',answers:[{id:'q',value:'[redacted]'}],user:{id:'u',email:'a@example.com'}}]});expect(JSON.stringify(value)).not.toContain('private-key')
})
