import {afterEach,describe,expect,it,vi} from 'vitest'
import {salesmate} from '../../../packages/core/src/integrations/salesmate'
import {saperly} from '../../../packages/core/src/integrations/saperly'
import {sauceLabs} from '../../../packages/core/src/integrations/sauce-labs'
const orig=globalThis.fetch,secret={type:'SECRET_TEXT',secret_text:'key'}, sales={type:'CUSTOM_AUTH',props:{linkName:'acme',accessToken:'token'}},sauce={type:'CUSTOM_AUTH',props:{username:'user',accessKey:'key',region:'us-west-1'}}
afterEach(()=>{globalThis.fetch=orig;vi.restoreAllMocks()})
const cases=[
 {piece:salesmate,action:'get_contact',auth:sales,propsValue:{contactId:'123'},url:'https://acme.salesmate.io/apis/contact/v4/123',header:'accesstoken',value:'token',response:'{}'},
 {piece:saperly,action:'create_connection',auth:secret,propsValue:{name:'Support',instructions:'Hello'},url:'https://api.saperly.com/connections',header:'Authorization',value:'Bearer key',response:'{"id":"conn1","manualSecret":"secret","mcpServers":[{"auth":{"token":"secret"}}]}'},
 {piece:sauceLabs,action:'update_job_status',auth:sauce,propsValue:{jobId:'job1',passed:true},url:'https://api.us-west-1.saucelabs.com/rest/v1/user/jobs/job1',header:'Authorization',value:'Basic dXNlcjprZXk=',response:'{}'},
]
describe('shared wave A45',()=>{for(const x of cases){it(`${x.action} sends documented authentication`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;const result=await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===saperly){expect(JSON.parse(o.body)).toEqual({name:'Support',mode:'hosted',instructions:'Hello'});expect(result.manualSecret).toBeUndefined();expect(result.mcpServers).toBeUndefined()}if(x.piece===sauceLabs)expect(JSON.parse(o.body)).toEqual({passed:true})})
 it(`${x.action} rejects redirect before reading body`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 for(const x of cases.slice(1))it(`${x.action} returns unknown on unreadable success`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('bad'));const r=await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});expect(r.status).toBe('unknown');expect(r.message).toContain('before retrying')})
 it('projects secrets from listed connections',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('[{"id":"a","manualSecret":"secret","mcpServers":[{"auth":{"token":"secret"}}]}]'));const v=await (saperly as any)._actions.list_connections.run({auth:secret,propsValue:{}});expect(JSON.stringify(v)).not.toContain('secret')})
 it('rejects untrusted Salesmate host before sending auth',async()=>{globalThis.fetch=vi.fn();await expect((salesmate as any)._actions.get_contact.run({auth:{type:'CUSTOM_AUTH',props:{linkName:'evil.com',accessToken:'secret'}},propsValue:{contactId:'1'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
})
