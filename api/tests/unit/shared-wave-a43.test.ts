import {afterEach,describe,expect,it,vi} from 'vitest'
import {radar} from '../../../packages/core/src/integrations/radar'
import {ragie} from '../../../packages/core/src/integrations/ragie'
import {rebrandly} from '../../../packages/core/src/integrations/rebrandly'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'secret'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:radar,action:'reverse_geocode',propsValue:{latitude:40.7,longitude:-73.9},url:'https://api.radar.io/v1/geocode/reverse?coordinates=40.7%2C-73.9',header:'Authorization',value:'secret',response:'{"addresses":[]}'},
 {piece:ragie,action:'create_text_document',propsValue:{name:'Example',data:'hello',partition:'team-1'},url:'https://api.ragie.ai/documents/raw',header:'Authorization',value:'Bearer secret',response:'{"id":"doc1"}'},
 {piece:rebrandly,action:'create_link',propsValue:{workspaceId:'ws1',destination:'https://example.com/a',title:'Example'},url:'https://api.rebrandly.com/v1/links',header:'apikey',value:'secret',response:'{"id":"link1"}'},
]
describe('shared wave A43',()=>{
 for(const x of cases){it(`${x.action} authenticates and sends fixed request`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(String(url)).toBe(x.url);expect(o.redirect).toBe('manual');expect(o.headers[x.header]).toBe(x.value);if(x.piece===ragie)expect(JSON.parse(o.body)).toEqual({name:'Example',data:'hello',partition:'team-1'});if(x.piece===rebrandly){expect(o.headers.Workspace).toBe('ws1');expect(JSON.parse(o.body).destination).toBe('https://example.com/a')}})
 it(`${x.action} rejects redirect before reading body`,async()=>{const response=new Response(null,{status:302}),j=vi.spyOn(response,'json');globalThis.fetch=vi.fn().mockResolvedValue(response);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 for(const x of cases.slice(1))it(`${x.action} handles ambiguous write success`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('bad json'));const xresult=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});expect(xresult.status).toBe('unknown');expect(xresult.message).toContain('before retrying')})
 it('rejects invalid coordinates before making a request',async()=>{globalThis.fetch=vi.fn();await expect((radar as any)._actions.reverse_geocode.run({auth,propsValue:{latitude:91,longitude:0}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
 it('sets Ragie partition in retrieval body',async()=>{const f=vi.fn().mockResolvedValue(new Response('{}'));globalThis.fetch=f;await (ragie as any)._actions.retrieve.run({auth,propsValue:{query:'hello',partition:'team-1',topK:3}});expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({query:'hello',partition:'team-1',top_k:3})})
})
