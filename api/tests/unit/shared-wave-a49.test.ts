import {afterEach,describe,expect,it,vi} from 'vitest'
import {simpleAnalytics} from '../../../packages/core/src/integrations/simple-analytics'
import {simplelocalize} from '../../../packages/core/src/integrations/simplelocalize'
import {sitespeakai} from '../../../packages/core/src/integrations/sitespeakai'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'secret'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:simpleAnalytics,action:'get_stats',propsValue:{hostname:'example.com'},url:'https://simpleanalytics.com/example.com.json?version=6&fields=pageviews%2Cvisitors',header:'Api-Key',value:'secret',response:'{}'},
 {piece:simplelocalize,action:'update_translation',propsValue:{key:'HELLO',language:'en',text:'Hello'},url:'https://api.simplelocalize.io/api/v2/translations',header:'X-SimpleLocalize-Token',value:'secret',response:'{"status":200,"data":{}}'},
 {piece:sitespeakai,action:'query_chatbot',propsValue:{chatbotId:'bot1',prompt:'Hello'},url:'https://api.sitespeak.ai/v1/bot1/query',header:'Authorization',value:'Bearer secret',response:'{"text":"Hi","urls":[]}'},
]
describe('shared wave A49',()=>{for(const x of cases){it(`${x.action} authenticates and uses fixed endpoint`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [u,o]=f.mock.calls[0];expect(u).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===simplelocalize)expect(JSON.parse(o.body)).toEqual({key:'HELLO',language:'en',text:'Hello'});if(x.piece===sitespeakai)expect(JSON.parse(o.body)).toEqual({prompt:'Hello',format:'markdown'})})
 it(`${x.action} rejects redirects before reading body`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 for(const x of cases.slice(1)){it(`${x.action} handles network ambiguity`,async()=>{globalThis.fetch=vi.fn().mockRejectedValue(new Error('network'));const v=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});expect(v.status).toBe('unknown');expect(v.message).toContain('before retrying')});it(`${x.action} handles unreadable success`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('bad'));const v=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});expect(v.status).toBe('unknown')})}
 it('marks an empty query response as unknown',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{}'));const v=await (sitespeakai as any)._actions.query_chatbot.run({auth,propsValue:{chatbotId:'bot1',prompt:'Hi'}});expect(v.status).toBe('unknown')})
 it('protects chatbot credentials from unexpected list fields',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('[{"id":"1","name":"a","api_key":"secret"}]'));const v=await (sitespeakai as any)._actions.list_chatbots.run({auth,propsValue:{}});expect(JSON.stringify(v)).not.toContain('secret')})
 it('rejects invalid hostname before request',async()=>{globalThis.fetch=vi.fn();await expect((simpleAnalytics as any)._actions.get_stats.run({auth,propsValue:{hostname:'../bad'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
})
