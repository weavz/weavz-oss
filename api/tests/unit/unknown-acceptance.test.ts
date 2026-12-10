import {afterEach,expect,it,vi} from 'vitest'
import {simplelocalize} from '../../../packages/core/src/integrations/simplelocalize'
import {sitespeakai} from '../../../packages/core/src/integrations/sitespeakai'
afterEach(()=>vi.unstubAllGlobals())
it('does not assert provider acceptance after a lost request',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('network')))
 const auth={type:'SECRET_TEXT',secret_text:'key'}
 for(const run of [()=>simplelocalize.getAction('update_translation')!.run({auth,propsValue:{key:'hello',language:'en',text:'hi'}} as never),()=>sitespeakai.getAction('query_chatbot')!.run({auth,propsValue:{chatbotId:'bot',prompt:'hi'}} as never)]){const result=await run();expect(result).toMatchObject({status:'unknown'});expect(result).not.toHaveProperty('accepted')}
})
