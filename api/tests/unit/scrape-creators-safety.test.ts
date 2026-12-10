import { afterEach, expect, it, vi } from 'vitest'
import { scrapeCreators } from '../../../packages/core/src/integrations/scrape-creators'
afterEach(()=>vi.unstubAllGlobals())
it('retains scalar profile metadata while excluding nested objects and echo of the API key',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({success:true,data:{user:{id:'123',username:'creator',biography:'key-secret',full_name:{token:'key-secret'},is_private:false,edge_followed_by:{count:{token:'key-secret'}},edge_follow:{count:3}}}}))))
 const result=await scrapeCreators.getAction('get_instagram_profile')!.run({auth:{type:'SECRET_TEXT',secret_text:'key-secret'},propsValue:{handle:'creator'}} as never)
 expect(result).toEqual({http_status:200,success:true,profile:{id:'123',username:'creator',biography:'[redacted]',is_private:false},followers:null,following:3})
 expect(JSON.stringify(result)).not.toContain('key-secret')
})
