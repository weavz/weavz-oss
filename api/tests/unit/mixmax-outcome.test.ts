import { afterEach,expect,it,vi } from 'vitest'
import { mixmax } from '../../../packages/core/src/integrations/mixmax'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>mixmax.getAction('add_unsubscribe')!.run({auth,propsValue:{email:'a@example.com'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('confirms only documented 204 unsubscribe success',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:204})).mockResolvedValueOnce(new Response(null,{status:200}));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({success:true});expect(await run()).toMatchObject({status:'unknown'})
 expect(f.mock.calls[0][1].headers['X-API-Token']).toBe('secret')
})
it('reports uncertain network and server outcomes while retaining explicit failures',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(new Response(null,{status:500})).mockResolvedValueOnce(new Response(null,{status:403})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 expect(await run()).toMatchObject({status:'unknown'});expect(await run()).toMatchObject({status:'unknown'});await expect(run()).rejects.toThrow('403');await expect(run()).rejects.toThrow('302')
})

it('rejects missing credentials without sending a request',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f)
 await expect(mixmax.getAction('add_unsubscribe')!.run({auth:null,propsValue:{email:'a@example.com'}} as never)).rejects.toThrow()
 expect(f).not.toHaveBeenCalled()
})
