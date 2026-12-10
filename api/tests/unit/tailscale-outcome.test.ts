import { afterEach,expect,it,vi } from 'vitest'
import { tailscale } from '../../../packages/core/src/integrations/tailscale'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>tailscale.getAction('remove_device')!.run({auth,propsValue:{device_id:'device-123'}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('returns confirmed removal only for documented successful statuses',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:200})).mockResolvedValueOnce(new Response(null,{status:204})).mockResolvedValueOnce(new Response(null,{status:202}));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({removed:true,device_id:'device-123'});expect(await run()).toEqual({removed:true,device_id:'device-123'});expect(await run()).toMatchObject({status:'unknown'})
 expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('returns uncertain network and server outcomes and rejects clear errors',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('private network data')).mockResolvedValueOnce(new Response('sensitive',{status:500})).mockResolvedValueOnce(new Response(null,{status:403})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({status:'unknown',message:'Removal may have succeeded. Check devices before retrying.'});expect(await run()).toEqual({status:'unknown',message:'Removal may have succeeded. Check devices before retrying.'});await expect(run()).rejects.toThrow('403');await expect(run()).rejects.toThrow('302')
})
