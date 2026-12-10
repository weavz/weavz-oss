import {afterEach,expect,it,vi} from 'vitest'
import {clipdrop} from '../../../packages/core/src/integrations/clipdrop'
import {leonardoAi} from '../../../packages/core/src/integrations/leonardo-ai'
import {dId} from '../../../packages/core/src/integrations/d-id'
const key={type:'SECRET_TEXT',secret_text:'private-key'}
afterEach(()=>vi.unstubAllGlobals())
it.each([
 ['Clipdrop',clipdrop,'remove_background',{image:{base64:'SGk='}},key],
 ['Leonardo',leonardoAi,'get_generation',{generationId:'123'},key],
 ['D-ID',dId,'get_credits',{}, {type:'CUSTOM_AUTH',props:{apiKey:'private-key'}}],
] as const)('%s refuses a redirect without reading its body',async(_name,piece,action,propsValue,auth)=>{
 const response=new Response('private-key',{status:307,headers:{location:'https://attacker.example'}}),read=vi.spyOn(response,'text'),binary=vi.spyOn(response,'arrayBuffer');const f=vi.fn().mockResolvedValue(response);vi.stubGlobal('fetch',f)
 await expect(piece.getAction(action)!.run({auth,propsValue} as never)).rejects.toThrow(/redirected \(307\)/)
 expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][1].redirect).toBe('manual');expect(read).not.toHaveBeenCalled();expect(binary).not.toHaveBeenCalled()
})
it.each(['https://127.0.0.1/private','https://example.com/image'])('Clipdrop rejects URL file %s before fetch',async url=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(clipdrop.getAction('remove_background')!.run({auth:key,propsValue:{image:{data:{url}}}} as never)).rejects.toThrow('External file URLs are unavailable');expect(f).not.toHaveBeenCalled()
})
it('disables untrusted result downloads before contacting provider',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(clipdrop.getAction('download_async_task_result')!.run({auth:key,propsValue:{taskId:'123'}} as never)).rejects.toThrow('Direct result downloads are unavailable');expect(f).not.toHaveBeenCalled()
})
