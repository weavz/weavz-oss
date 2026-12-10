import {afterEach,describe,expect,it,vi} from 'vitest'
import {pilvio} from '../../../packages/core/src/integrations/pilvio'
import {placid} from '../../../packages/core/src/integrations/placid'
import {plain} from '../../../packages/core/src/integrations/plain'
import {planly} from '../../../packages/core/src/integrations/planly'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'secret-key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:pilvio,action:'list_virtual_machines',propsValue:{location:'cyc01'},url:'https://api.pilvio.com/v1/cyc01/user-resource/vm/list',header:'apikey',value:'secret-key',response:'[{"uuid":"vm1","name":"test","password":"secret"}]'},
 {piece:placid,action:'create_image',propsValue:{templateId:'template1',layers:{title:{text:'Hello'}}},url:'https://api.placid.app/api/rest/images',header:'Authorization',value:'Bearer secret-key',response:'{"id":1,"status":"queued"}'},
 {piece:plain,action:'create_customer_if_missing',propsValue:{email:'a@example.com',fullName:'Alex'},url:'https://core-api.uk.plain.com/graphql/v1',header:'Authorization',value:'Bearer secret-key',response:'{"data":{"upsertCustomer":{"result":"CREATED","error":null}}}'},
 {piece:planly,action:'create_draft',propsValue:{teamId:'team1',channelId:'chan1',content:'Hello'},url:'https://app.planly.com/api/v2/schedule-groups/create',header:'Authorization',value:'Bearer secret-key',response:'{"data":{},"error":null}'},
]
describe('Shared wave A41',()=>{
 for(const x of cases){
  it(`${x.action} sends the expected authenticated request`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;const result=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===pilvio)expect(result[0].password).toBeUndefined();if(x.piece===placid)expect(JSON.parse(o.body)).toEqual({template_uuid:'template1',layers:{title:{text:'Hello'}}});if(x.piece===plain)expect(JSON.parse(o.body).variables.input.onUpdate).toEqual({});if(x.piece===planly)expect(JSON.parse(o.body).scheduleGroups[0].status).toBe('draft')})
  it(`${x.action} rejects redirects before body processing`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 for(const x of cases.slice(1))it(`${x.action} reports ambiguous success without retry signal`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('not-json'));const r=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});expect(r.status).toBe('unknown');expect(r.message).toContain('before retrying')})
 it('rejects Plain GraphQL errors',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"errors":[{"message":"bad"}]}'));await expect((plain as any)._actions.get_customer_by_email.run({auth,propsValue:{email:'a@example.com'}})).rejects.toThrow('GraphQL')})
})
