import { afterEach,expect,it,vi } from 'vitest'
import { recruitee } from '../../../packages/core/src/integrations/recruitee'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>recruitee.getAction('create_candidate')!.run({auth,propsValue:{company_id:'123',name:'A',email:'a@example.com'}} as never)
const unknown={status:'unknown',message:'Candidate creation may have succeeded. Check the account before retrying.'}
afterEach(()=>vi.unstubAllGlobals())
it('returns the confirmed ID with bearer auth and no extra candidate data',async()=>{
 const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({candidate:{id:12,email:'private'}}),{status:200}));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({id:12});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('preserves uncertain outcomes safely',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response('private',{status:500})).mockResolvedValueOnce(new Response('private',{status:200})).mockResolvedValueOnce(new Response('{}',{status:200}));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run()).toEqual(unknown)
})
it('retains explicit failures',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302')
})
