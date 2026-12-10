import {afterEach,describe,expect,it,vi} from 'vitest'
import {postiz} from '../../../packages/core/src/integrations/postiz'
import {predictleads} from '../../../packages/core/src/integrations/predictleads'
import {processStreet} from '../../../packages/core/src/integrations/process-street'
const original=globalThis.fetch, secret={type:'SECRET_TEXT',secret_text:'test-key'}, dual={type:'CUSTOM_AUTH',props:{apiKey:'test-key',apiToken:'test-token'}}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:postiz,action:'create_draft',auth:secret,propsValue:{integrationId:'channel1',platform:'bluesky',content:'hello'},url:'https://api.postiz.com/public/v1/posts',response:'[{"postId":"p1","integration":"channel1"}]'},
 {piece:predictleads,action:'get_company',auth:dual,propsValue:{company:'example.com'},url:'https://predictleads.com/api/v3/companies/example.com',response:'{"data":{}}'},
 {piece:processStreet,action:'create_workflow_run',auth:secret,propsValue:{workflowId:'i6Gr6gK4Ky4BodqXKuB-RQ',name:'Onboard'},url:'https://public-api.process.st/api/v1.1/workflow-runs',response:'{"id":"run1"}'},
]
describe('shared integration wave A42',()=>{
 for(const x of cases){
  it(`${x.action} sends documented credentials and request`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.redirect).toBe('manual');if(x.piece===postiz){expect(o.headers.Authorization).toBe('test-key');expect(JSON.parse(o.body).type).toBe('draft')}if(x.piece===predictleads){expect(o.headers['X-Api-Key']).toBe('test-key');expect(o.headers['X-Api-Token']).toBe('test-token')}if(x.piece===processStreet){expect(o.headers['X-API-KEY']).toBe('test-key');expect(JSON.parse(o.body)).toEqual({workflowId:x.propsValue.workflowId,name:'Onboard'})}})
  it(`${x.action} rejects redirects without reading body`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 for(const x of [cases[0],cases[2]])it(`${x.action} handles ambiguous success without inviting retry`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('bad-json'));const result=await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});expect(result.status).toBe('unknown');expect(result.message).toContain('before retrying')})
 it('does not expose Postiz channel credentials',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('[{"id":"1","name":"A","token":"private"}]'));const x=await (postiz as any)._actions.list_channels.run({auth:secret,propsValue:{}});expect(x[0].token).toBeUndefined()})
 it('rejects PredictLeads path injection before fetch',async()=>{globalThis.fetch=vi.fn();await expect((predictleads as any)._actions.get_company.run({auth:dual,propsValue:{company:'../private'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
})
