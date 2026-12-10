import { afterEach,describe,expect,it,vi } from 'vitest'
import { neutrino } from '../../../packages/core/src/integrations/neutrino'
import { nextdns } from '../../../packages/core/src/integrations/nextdns'
import { ngrok } from '../../../packages/core/src/integrations/ngrok'
const original=globalThis.fetch
const secret={type:'SECRET_TEXT',secret_text:'test-secret'}
const custom={type:'CUSTOM_AUTH',props:{userId:'user1',apiKey:'test-secret'}}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:neutrino,action:'validate_email',auth:custom,propsValue:{email:'person@example.org'},url:'https://neutrinoapi.net/email-validate',header:'API-Key',value:'user1:test-secret',body:{email:'person@example.org'}},
 {piece:nextdns,action:'add_denylist_domain',auth:secret,propsValue:{profileId:'abc123',domain:'bad.example'},url:'https://api.nextdns.io/profiles/abc123/denylist',header:'X-Api-Key',value:'test-secret',body:{id:'bad.example',active:true}},
 {piece:ngrok,action:'get_endpoint',auth:secret,propsValue:{endpointId:'ep_123'},url:'https://api.ngrok.com/endpoints/ep_123',header:'Authorization',value:'Bearer test-secret'},
]
describe('Shared wave A36',()=>{
 for(const x of cases){
  it(`${x.action} sends stored credentials and documented payload`,async()=>{const f=vi.fn().mockResolvedValue(new Response('{"data":{}}'));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.body)expect(JSON.parse(o.body)).toEqual(x.body);if(x.piece===ngrok)expect(o.headers['Ngrok-Version']).toBe('2')})
  it(`${x.action} rejects redirect before reading response`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 it('rejects NextDNS errors returned with HTTP 200',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"errors":[{"code":"invalid_domain"}]}'));await expect((nextdns as any)._actions.add_denylist_domain.run({auth:secret,propsValue:{profileId:'abc',domain:'bad.example'}})).rejects.toThrow('rejected')})
 it('rejects path traversal and invalid domains before request',async()=>{const f=vi.fn();globalThis.fetch=f;await expect((ngrok as any)._actions.get_endpoint.run({auth:secret,propsValue:{endpointId:'../x'}})).rejects.toThrow();await expect((nextdns as any)._actions.add_denylist_domain.run({auth:secret,propsValue:{profileId:'abc',domain:'bad.example/path'}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
 it('creates a cloud endpoint with explicit traffic policy',async()=>{const f=vi.fn().mockResolvedValue(new Response('{}'));globalThis.fetch=f;await (ngrok as any)._actions.create_cloud_endpoint.run({auth:secret,propsValue:{url:'https://example.ngrok.app',trafficPolicy:'on_http_request: []'}});expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({url:'https://example.ngrok.app',type:'cloud',traffic_policy:'on_http_request: []'})})
 it('handles a no-content ngrok cloud endpoint deletion',async()=>{const f=vi.fn().mockResolvedValue(new Response(null,{status:204}));globalThis.fetch=f;const result=await (ngrok as any)._actions.delete_cloud_endpoint.run({auth:secret,propsValue:{endpointId:'ep_1'}});expect(f.mock.calls[0][1].method).toBe('DELETE');expect(result).toEqual({deleted:true})})
})
