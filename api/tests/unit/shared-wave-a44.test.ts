import {afterEach,describe,expect,it,vi} from 'vitest'
import {retable} from '../../../packages/core/src/integrations/retable'
import {retently} from '../../../packages/core/src/integrations/retently'
import {roboflow} from '../../../packages/core/src/integrations/roboflow'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'test-key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:retable,action:'insert_row',propsValue:{tableId:'table1',columns:[{column_id:'col1',cell_value:'hello'}]},url:'https://api.retable.io/v1/public/retable/table1/data',header:'ApiKey',value:'test-key',body:{data:[{columns:[{column_id:'col1',cell_value:'hello'}]}]}},
 {piece:retently,action:'upsert_customer',propsValue:{email:'a@example.com',firstName:'Alex'},url:'https://app.retently.com/api/v2/customers',header:'X-Api-Key',value:'test-key',body:{subscribers:[{email:'a@example.com',first_name:'Alex'}]}},
 {piece:roboflow,action:'query_vision_events',propsValue:{useCaseId:'quality',limit:25},url:'https://api.roboflow.com/vision-events/query',header:'Authorization',value:'Bearer test-key',body:{useCaseId:'quality',limit:25}},
]
describe('shared integration wave A44',()=>{
 for(const x of cases){it(`${x.action} authenticates with the documented payload`,async()=>{const f=vi.fn().mockResolvedValue(new Response('{"data":[]}'));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');expect(JSON.parse(o.body)).toEqual(x.body)})
 it(`${x.action} rejects redirects before reading body`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 for(const x of cases.slice(0,2))it(`${x.action} handles ambiguous successful writes`,async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('bad'));const r=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});expect(r.status).toBe('unknown');expect(r.message).toContain('before retrying')})
 it('rejects Retable path injection before fetch',async()=>{globalThis.fetch=vi.fn();await expect((retable as any)._actions.get_rows.run({auth,propsValue:{tableId:'../secret'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
 it('encodes selected Retable row IDs',async()=>{const f=vi.fn().mockResolvedValue(new Response('{}'));globalThis.fetch=f;await (retable as any)._actions.get_rows.run({auth,propsValue:{tableId:'t',rowIds:'1,2'}});expect(f.mock.calls[0][0]).toBe('https://api.retable.io/v1/public/retable/t/data?row_id=1%2C2')})
})
