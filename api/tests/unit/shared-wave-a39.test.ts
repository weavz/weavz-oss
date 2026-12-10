import {afterEach,describe,expect,it,vi} from 'vitest'
import {parseur} from '../../../packages/core/src/integrations/parseur'
import {passcreator} from '../../../packages/core/src/integrations/passcreator'
import {passslot} from '../../../packages/core/src/integrations/passslot'
import {payhip} from '../../../packages/core/src/integrations/payhip'
const original=globalThis.fetch, auth={type:'SECRET_TEXT',secret_text:'secret-key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:parseur,action:'submit_text',propsValue:{recipient:'mail@example.com',from:'from@example.com',subject:'Hi',text:'Hello'},url:'https://api.parseur.com/email',header:'Authorization',value:'secret-key',body:{recipient:'mail@example.com',from:'from@example.com',subject:'Hi',body_plain:'Hello'}},
 {piece:passcreator,action:'create_pass',propsValue:{templateId:'template-1',userProvidedId:'customer-1'},url:'https://app.passcreator.com/api/v3/pass',header:'Authorization',value:'secret-key',body:{data:{templateId:'template-1',userProvidedId:'customer-1'}}},
 {piece:passslot,action:'create_pass',propsValue:{templateId:'1',values:{firstName:'Alex'}},url:'https://api.passslot.com/v1/templates/1/pass',header:'Authorization',value:`Basic ${btoa('secret-key:')}`,body:{firstName:'Alex'}},
 {piece:payhip,action:'create_product_coupon',propsValue:{code:'SAVE',productKey:'abc',percentOff:10},url:'https://payhip.com/api/v2/coupons',header:'payhip-api-key',value:'secret-key'},
]
describe('Shared wave A39',()=>{
 for(const x of cases){
  it(`${x.action} sends documented payload and stored credential`,async()=>{const f=vi.fn().mockResolvedValue(new Response('{"success":true,"data":{"identifier":"pass-1"},"url":"https://sensitive"}'));globalThis.fetch=f;const result=await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.body)expect(JSON.parse(o.body)).toEqual(x.body);else expect(Object.fromEntries(new URLSearchParams(o.body))).toEqual({code:'SAVE',coupon_type:'single',product_key:'abc',percent_off:'10'});if(x.piece===passslot)expect(result.url).toBeUndefined()})
  it(`${x.action} rejects redirects before reading body`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 it('rejects invalid discount before sending',async()=>{const f=vi.fn();globalThis.fetch=f;await expect((payhip as any)._actions.create_product_coupon.run({auth,propsValue:{code:'SAVE',productKey:'abc',percentOff:101}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
 it('omits Parseur document download URLs',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"results":[{"id":1,"status":"PARSEDOK","original_document_url":"https://secret"}]}'));const r=await (parseur as any)._actions.list_documents.run({auth,propsValue:{mailboxId:1}});expect(r.results).toEqual([{id:1,name:undefined,status:'PARSEDOK',received:undefined,processed:undefined}])})
})
