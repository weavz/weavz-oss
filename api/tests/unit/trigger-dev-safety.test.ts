import { afterEach,expect,it,vi } from 'vitest'
import { triggerDev } from '../../../packages/core/src/integrations/trigger-dev'
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const run=()=>triggerDev.getAction('trigger_task')!.run({auth,propsValue:{task:'task-id',payload:{message:'hello'}}} as never)
afterEach(()=>vi.unstubAllGlobals())
it('returns the run ID while withholding access tokens and response data',async()=>{
 const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({id:'run_123',publicAccessToken:'sensitive',other:{token:'sensitive'}})));vi.stubGlobal('fetch',f)
 expect(await run()).toEqual({id:'run_123'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer secret');expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('does not claim success with an absent, malformed or echoed credential ID',async()=>{
 const f=vi.fn().mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response('{"id":""}')).mockResolvedValueOnce(new Response('{"id":"run_secret"}'));vi.stubGlobal('fetch',f)
 for(let i=0;i<3;i++)expect(await run()).toMatchObject({status:'unknown'})
})
