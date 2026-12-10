import { afterEach,expect,it,vi } from 'vitest'
import { postgrid } from '../../../packages/core/src/integrations/postgrid'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>postgrid.getAction('create_contact')!.run({auth,propsValue:{first_name:'A',last_name:'B',address:'Street'}} as never)
const unknown={status:'unknown',message:'Contact creation may have succeeded. Check contacts before retrying.'}
afterEach(()=>vi.unstubAllGlobals())
it('returns confirmed contact id and avoids disclosing extra response data',async()=>{
 const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({id:'contact_123',live:true,secret:'private'}),{status:200}));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({id:'contact_123',live:true,addressStatus:undefined});expect(f.mock.calls[0][1].headers['x-api-key']).toBe('secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('reports ambiguous writes safely without retry-inducing errors',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response('private',{status:500})).mockResolvedValueOnce(new Response('private',{status:200})).mockResolvedValueOnce(new Response('{}',{status:200}));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run()).toEqual(unknown)
})
it('retains explicit provider failures and redirects',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302')
})

it('rejects missing credentials before attempting the write',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(postgrid.getAction('create_contact')!.run({auth:null,propsValue:{first_name:'A',last_name:'B',address:'Street'}} as never)).rejects.toThrow()
 expect(f).not.toHaveBeenCalled()
})
