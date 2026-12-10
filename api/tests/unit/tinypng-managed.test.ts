import { afterEach, expect, it, vi } from 'vitest'
import { tinypng } from '../../../packages/core/src/integrations/tinypng'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const run=(files: unknown)=>tinypng.getAction('compress_url')!.run({auth,propsValue:{url:'https://example.com/a.png'},files} as never)
const compressed=()=>new Response(JSON.stringify({output:{url:'https://api.tinify.com/output/abc',size:4,type:'image/png'}}),{status:201})
afterEach(()=>vi.unstubAllGlobals())
it('downloads through the fixed origin with authentication and saves a managed file',async()=>{
 const fetchMock=vi.fn().mockResolvedValueOnce(compressed()).mockResolvedValueOnce(new Response(new Uint8Array([1,2,3,4]),{headers:{'Content-Type':'image/png'}}));vi.stubGlobal('fetch',fetchMock)
 const write=vi.fn().mockResolvedValue({url:'managed'})
 expect(await run({write})).toMatchObject({file:{url:'managed'},sizeBytes:4,contentType:'image/png'})
 expect(fetchMock.mock.calls[1][0]).toBe('https://api.tinify.com/output/abc')
 expect(fetchMock.mock.calls[1][1]).toEqual({redirect:'manual',headers:{Authorization:`Basic ${btoa('api:key')}`}})
 expect(write).toHaveBeenCalledWith(expect.objectContaining({fileName:'compressed.png',contentType:'image/png',data:new Uint8Array([1,2,3,4])}))
})
it('does not follow a download redirect or suggest retrying a completed compression',async()=>{
 const fetchMock=vi.fn().mockResolvedValueOnce(compressed()).mockResolvedValueOnce(new Response(null,{status:302,headers:{Location:'https://evil.invalid/'}}));vi.stubGlobal('fetch',fetchMock)
 const write=vi.fn();const result=await run({write}) as any
 expect(result.warning).toMatch(/Compression succeeded.*check the existing result/i);expect(fetchMock).toHaveBeenCalledTimes(2);expect(write).not.toHaveBeenCalled()
})
it('rejects oversized streaming responses and reports the already-completed compression',async()=>{
 const fetchMock=vi.fn().mockResolvedValueOnce(compressed()).mockResolvedValueOnce(new Response(new Uint8Array(10*1024*1024+1),{headers:{'Content-Type':'image/png'}}));vi.stubGlobal('fetch',fetchMock)
 const write=vi.fn();expect(await run({write})).toMatchObject({warning:expect.stringMatching(/Compression succeeded/)});expect(write).not.toHaveBeenCalled()
})
it('never sends credentials to an attacker-controlled output URL',async()=>{
 const fetchMock=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({output:{url:'https://evil.invalid/output/abc'}})));vi.stubGlobal('fetch',fetchMock)
 await expect(run({write:vi.fn()})).rejects.toThrow('Unexpected output URL');expect(fetchMock).toHaveBeenCalledTimes(1)
})
