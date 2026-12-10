import {afterEach,describe,expect,it,vi} from 'vitest'
import {sevdesk} from '../../../packages/core/src/integrations/sevdesk'
import {shipengine} from '../../../packages/core/src/integrations/shipengine'
import {shortenRest} from '../../../packages/core/src/integrations/shorten-rest'
const original=globalThis.fetch,auth={type:'SECRET_TEXT',secret_text:'secret'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:sevdesk,action:'get_contact',propsValue:{contactId:'123'},url:'https://my.sevdesk.de/api/v1/Contact/123',header:'Authorization',response:'{"objects":{}}'},
 {piece:shipengine,action:'validate_address',propsValue:{line1:'1 Main',city:'Berlin',postalCode:'10115',countryCode:'DE'},url:'https://api.shipengine.com/v1/addresses/validate',header:'API-Key',response:'[]'},
 {piece:shortenRest,action:'get_alias',propsValue:{aliasName:'abc',domainName:'example.com'},url:'https://api.shorten.rest/aliases?aliasName=abc&domainName=example.com',header:'x-api-key',response:'{}'},
]
describe('shared wave A48',()=>{for(const x of cases){it(`${x.action} sends correct headers and fixed endpoint`,async()=>{const f=vi.fn().mockResolvedValue(new Response(x.response));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [u,o]=f.mock.calls[0];expect(u).toBe(x.url);expect(o.headers[x.header]).toBe('secret');expect(o.redirect).toBe('manual');if(x.piece===shipengine)expect(JSON.parse(o.body)).toEqual([{address_line1:'1 Main',city_locality:'Berlin',postal_code:'10115',country_code:'DE'}])})
 it(`${x.action} rejects redirects without body parsing`,async()=>{const r=new Response(null,{status:302}),j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})}
 it('limits and paginates contacts',async()=>{const f=vi.fn().mockResolvedValue(new Response('{}'));globalThis.fetch=f;await (sevdesk as any)._actions.list_contacts.run({auth,propsValue:{offset:100}});expect(f.mock.calls[0][0]).toBe('https://my.sevdesk.de/api/v1/Contact?limit=100&offset=100')})
 it('rejects invalid sevdesk ID before fetch',async()=>{globalThis.fetch=vi.fn();await expect((sevdesk as any)._actions.get_contact.run({auth,propsValue:{contactId:'../private'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
 it('rejects credentials embedded in alias domain',async()=>{globalThis.fetch=vi.fn();await expect((shortenRest as any)._actions.get_alias.run({auth,propsValue:{aliasName:'a',domainName:'u:p@example.com'}})).rejects.toThrow();expect(globalThis.fetch).not.toHaveBeenCalled()})
})
