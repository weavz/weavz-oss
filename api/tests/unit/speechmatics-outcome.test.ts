import { afterEach, expect, it, vi } from 'vitest'
import { speechmatics } from '../../../packages/core/src/integrations/speechmatics'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const run=()=>speechmatics.getAction('create_transcription')!.run({auth,propsValue:{url:'https://example.com/audio.wav',language:'en'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('returns unknown for potentially accepted billable server errors',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:503})).mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(new Response('not json'));vi.stubGlobal('fetch',f)
 for(let i=0;i<3;i++)expect(await run()).toMatchObject({status:'unknown',message:expect.stringMatching(/check jobs before retrying/i)})
})
it('keeps explicit 4xx and redirect failures distinct',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302')
})
