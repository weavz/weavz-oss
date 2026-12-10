import {afterEach,describe,expect,it,vi} from 'vitest'
import {seqera} from '../../../packages/core/src/integrations/seqera'
import {serphouse} from '../../../packages/core/src/integrations/serphouse'
import {serply} from '../../../packages/core/src/integrations/serply'
import {serveravatar} from '../../../packages/core/src/integrations/serveravatar'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'secret'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:seqera,action:'list_workflows',propsValue:{workspaceId:'123'},url:'https://api.cloud.seqera.io/workflow?max=50&workspaceId=123',header:'Authorization',value:'Bearer secret',response:'{"workflows":[{"workflow":{"id":"w1","commandLine":"secret"}}]}'},
 {piece:serphouse,action:'search_google',propsValue:{query:'hello'},url:'https://api.serphouse.com/google-web',header:'Authorization',value:'Bearer secret',response:'{"results":[]}'},
 {piece:serply,action:'search',propsValue:{query:'C# ?'},url:'https://api.serply.io/v1/search/?q=C%23+%3F',header:'X-Api-Key',value:'secret',response:'{"results":[]}'},
 {piece:serveravatar,action:'list_applications',propsValue:{organizationId:'42'},url:'https://api.serveravatar.com/organizations/42/applications',header:'Authorization',value:'secret',response:'{"applications":{"data":[{"id":1,"name":"app","password":"secret"}],"current_page":1}}'},
]
describe('shared wave A47',()=>{for(const x of cases){it(`${x.action} sends documented credentials and URL`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;const v=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [u,o]=f.mock.calls[0];expect(u).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===seqera||x.piece===serveravatar)expect(JSON.stringify(v)).not.toContain('secret');if(x.piece===serphouse)expect(JSON.parse(o.body)).toEqual({q:'hello',domain:'google.com',lang:'en',device:'desktop'})})
 it(`${x.action} rejects redirects without body parsing`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 it('detects SERPHouse error envelope on HTTP 200',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"status":"error"}'));await expect((serphouse as any)._actions.search_google.run({auth,propsValue:{query:'test'}})).rejects.toThrow('rejected')})
 it('rejects invalid ServerAvatar identifier before fetch',async()=>{globalThis.fetch=vi.fn();await expect((serveravatar as any)._actions.list_applications.run({auth,propsValue:{organizationId:'../1'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
})
