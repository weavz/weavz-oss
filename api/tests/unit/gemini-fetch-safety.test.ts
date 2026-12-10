import {afterEach,expect,it,vi} from 'vitest'
import {googleGemini} from '../../../packages/core/src/integrations/google-gemini'
const auth={type:'SECRET_TEXT',secret_text:'test-secret'}
const run=(action:string,propsValue:object)=>googleGemini.getAction(action)!.run({auth,propsValue} as never)
afterEach(()=>vi.unstubAllGlobals())
it.each(['https://evil.example/video','http://generativelanguage.googleapis.com/video','https://generativelanguage.googleapis.com.evil.example/video','https://generativelanguage.googleapis.com:8443/video'])('never sends the key to %s',async videoUri=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(run('download_generated_video',{videoUri})).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
it('sends key only to the exact Google origin and rejects redirects',async()=>{
 const f=vi.fn().mockResolvedValue(new Response(null,{status:307,headers:{location:'https://evil.example'}}));vi.stubGlobal('fetch',f)
 await expect(run('download_generated_video',{videoUri:'https://generativelanguage.googleapis.com/v1beta/files/a:download'})).rejects.toThrow('307')
 expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][1]).toMatchObject({redirect:'manual',headers:{'x-goog-api-key':'test-secret'}})
})
it('rejects private media before fetch',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(run('generate_image',{model:'gemini',prompt:'hi',imageUrl:'https://127.0.0.1/x'})).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
it('rejects public media URLs without any fetch',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(run('generate_image',{model:'gemini',prompt:'hi',imageUrl:'https://example.com/x'})).rejects.toThrow('External URLs are unavailable');expect(f).not.toHaveBeenCalled()
})
it('accepts inline media without fetching its source',async()=>{
 const f=vi.fn().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',f)
 await run('generate_image',{model:'gemini',prompt:'hi',imageUrl:'data:image/png;base64,SGk='})
 expect(f).toHaveBeenCalledTimes(1);expect(JSON.parse(f.mock.calls[0][1].body).input[1]).toMatchObject({type:'image',mime_type:'image/png',data:'SGk='})
})
it('rejects external URLs nested in file input before fetch',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(run('upload_file',{file:{data:{url:'https://example.com/x'}}})).rejects.toThrow('External URLs are unavailable');expect(f).not.toHaveBeenCalled()
})
it('rejects private file URLs before starting an upload',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(run('upload_file',{file:{url:'http://localhost/private'}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
it('rejects upload session URLs outside Google before sending file content',async()=>{
 const f=vi.fn().mockResolvedValue(new Response('{}',{headers:{'x-goog-upload-url':'https://evil.example/upload'}}));vi.stubGlobal('fetch',f)
 await expect(run('upload_file',{file:{base64:'SGk=',filename:'x.txt'}})).rejects.toThrow('Gemini API origin');expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('supports normal Google video downloads with stored credentials',async()=>{
 const f=vi.fn().mockResolvedValue(new Response('hi',{headers:{'content-type':'video/mp4'}}));vi.stubGlobal('fetch',f)
 expect(await run('download_generated_video',{videoUri:'https://generativelanguage.googleapis.com/v1beta/files/a:download'})).toMatchObject({base64:'aGk=',mimeType:'video/mp4',sizeBytes:2})
})
it('uploads an inline managed file object through a Google session',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response('{}',{headers:{'x-goog-upload-url':'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=abc'}})).mockResolvedValueOnce(new Response('{"file":{"name":"files/abc"}}'));vi.stubGlobal('fetch',f)
 expect(await run('upload_file',{file:{data:new Uint8Array([104,105]),filename:'x.txt',mimeType:'text/plain'}})).toEqual({file:{name:'files/abc'}})
 expect(f).toHaveBeenCalledTimes(2);expect(f.mock.calls[1][1]).toMatchObject({redirect:'manual',body:new Uint8Array([104,105])})
})
it('passes a Gemini managed file URI without fetching it',async()=>{
 const f=vi.fn().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',f)
 await run('generate_video',{model:'veo',prompt:'hi',imageFileUri:'https://generativelanguage.googleapis.com/v1beta/files/abc',imageMimeType:'image/png'})
 expect(f).toHaveBeenCalledTimes(1);const payload=JSON.parse(f.mock.calls[0][1].body);expect(payload.instances[0].image.fileData.fileUri).toBe('https://generativelanguage.googleapis.com/v1beta/files/abc')
})
