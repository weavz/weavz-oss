import { afterEach, expect, it, vi } from 'vitest'
import { voiceflow } from '../../../packages/core/src/integrations/voiceflow'
afterEach(()=>vi.unstubAllGlobals())
it('redacts the session key from nested trace values and property names', async()=>{
 const sessionKey='session-secret'
 const fetchMock=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({sessionKey}))).mockResolvedValueOnce(new Response(JSON.stringify({traces:[{[`prefix-${sessionKey}`]:{nested:[`secret=${sessionKey}`]}}]})))
 vi.stubGlobal('fetch',fetchMock)
 const result=await voiceflow.getAction('launch_session')!.run({auth:{type:'SECRET_TEXT',secret_text:'api-key'},propsValue:{project_id:'p',environment_id:'e',user_id:'u'}} as never)
 expect(JSON.stringify(result)).not.toContain(sessionKey)
 expect(result).toEqual({traces:[{'prefix-[redacted]':{nested:['secret=[redacted]']}}]})
})
