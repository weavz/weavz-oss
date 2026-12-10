import { afterEach, describe, expect, it, vi } from 'vitest'
import { enigma } from '../../../packages/core/src/integrations/enigma'
import { eraser } from '../../../packages/core/src/integrations/eraser'
import { evenium } from '../../../packages/core/src/integrations/evenium'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=(x:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(x),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A17',()=>{
 it('passes Enigma key in header and uses GraphQL variables',async()=>{const f=mock({data:{search:[]}});await run(enigma,'search_brands',{name:'Example'});expect(f.mock.calls[0][0]).toBe('https://api.enigma.com/graphql');expect(f.mock.calls[0][1].headers['x-api-key']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body).variables.searchInput.name).toBe('Example');expect(f.mock.calls[0][1].redirect).toBe('manual')})
 it('renders Eraser DSL with documented diagram type',async()=>{const f=mock({imageUrl:'https://example.com/img'});await run(eraser,'render_diagram',{code:'A > B',diagramType:'flowchart-diagram'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(JSON.parse(f.mock.calls[0][1].body).elements[0]).toEqual({type:'diagram',diagramType:'flowchart-diagram',code:'A > B'});await expect(run(eraser,'render_diagram',{code:'A',diagramType:'bad'})).rejects.toThrow('Invalid')})
 it('creates an Evenium guest using header token and bounded numeric ID',async()=>{const f=mock({contactId:'123'});await expect(run(evenium,'create_guest',{eventId:'../x',firstName:'A',lastName:'B',email:'a@example.com'})).rejects.toThrow('numeric');await run(evenium,'create_guest',{eventId:'42',firstName:'A',lastName:'B',email:'a@example.com'});expect(f.mock.calls[0][0]).toBe('https://evenium.com/api/1/events/42/guests');expect(f.mock.calls[0][1].headers['X-Evenium-Token']).toBe('test-key');expect(f.mock.calls[0][1].redirect).toBe('manual')})
})
