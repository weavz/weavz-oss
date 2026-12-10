import { afterEach,expect,it,vi } from 'vitest'
import { otterAi } from '../../../packages/core/src/integrations/otter-ai'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=(action:string,propsValue:object)=>otterAi.getAction(action)!.run({auth,propsValue} as never)
afterEach(()=>vi.unstubAllGlobals())
it('confirms success without returning input file URLs',async()=>{
 const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({status:'success',completed_at:'later',file:'https://example.com/secret'})));vi.stubGlobal('fetch',f)
 expect(await run('import_conversation',{file_url:'https://example.com/file'})).toEqual({status:'success',completed_at:'later'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('reports ambiguous imports and retains explicit failures',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response('private',{status:500})).mockResolvedValueOnce(new Response('private')).mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run('import_conversation',{file_url:'https://example.com/file'})).toMatchObject({status:'unknown'})
 await expect(run('import_conversation',{file_url:'https://example.com/file'})).rejects.toThrow('400');await expect(run('import_conversation',{file_url:'https://example.com/file'})).rejects.toThrow('302')
})
it('returns transcript content without extraneous provider fields or join URLs',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{id:'123',title:'Meeting',conf_join_url:'secret',relationships:{transcript:{content:'words',format:'txt',url:'secret'}}}}))))
 const result=await run('get_transcript',{conversation_id:'123'});expect(result).toMatchObject({conversation:{id:'123',title:'Meeting'},transcript:{content:'words',format:'txt'}})
 expect(JSON.stringify(result)).not.toContain('secret')
})
