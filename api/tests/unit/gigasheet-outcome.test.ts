import { afterEach,expect,it,vi } from 'vitest'
import { gigasheet } from '../../../packages/core/src/integrations/gigasheet'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>gigasheet.getAction('create_export')!.run({auth,propsValue:{handle:'ab12',filter_model:{_cnf_:[]}}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('uses the documented no-notification option and confirms only an export handle',async()=>{
 const f=vi.fn().mockResolvedValue(new Response('{"handle":"abc_123","presignedUrl":"private"}'));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({handle:'abc_123'});expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({gridState:{filterModel:{_cnf_:[]}},skipNotification:true});expect(f.mock.calls[0][1].headers['X-GIGASHEET-TOKEN']).toBe('secret')
})
it('returns uncertain outcomes safely and keeps explicit failures',async()=>{
 const f=vi.fn().mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response('private',{status:500})).mockResolvedValueOnce(new Response('bad')).mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(null,{status:400})).mockResolvedValueOnce(new Response(null,{status:302}));vi.stubGlobal('fetch',f)
 for(let i=0;i<4;i++)expect(await run()).toMatchObject({status:'unknown'})
 await expect(run()).rejects.toThrow('400');await expect(run()).rejects.toThrow('302')
})
it('rejects missing credentials without fetch',async()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);await expect(gigasheet.getAction('create_export')!.run({auth:null,propsValue:{handle:'ab12',filter_model:{}}} as never)).rejects.toThrow();expect(f).not.toHaveBeenCalled()
})
